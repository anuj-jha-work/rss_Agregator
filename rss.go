package main

import (
	"context"
	"encoding/xml"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"time"
)

type RSSFeed struct {
	XMLName xml.Name `xml:"rss"`
	Channel struct {
		Title       string    `xml:"title"`
		Link        string    `xml:"link"`
		Description string    `xml:"description"`
		Language    string    `xml:"language"`
		Item        []RSSItem `xml:"item"`
	} `xml:"channel"`
}

type RSSItem struct {
	Title       string `xml:"title"`
	Link        string `xml:"link"`
	Description string `xml:"description"`
	PubDate     string `xml:"pubDate"`
}

var feedHTTPClient = &http.Client{
	Timeout: 30 * time.Second,
	Transport: &http.Transport{
		DialContext:     dialPublicFeed,
		IdleConnTimeout: time.Minute,
	},
	CheckRedirect: func(next *http.Request, previous []*http.Request) error {
		if len(previous) >= 5 {
			return fmt.Errorf("too many feed redirects")
		}
		_, err := parseFeedURL(next.URL.String())
		return err
	},
}

var nonPublicV4 = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"), netip.MustParsePrefix("100.64.0.0/10"),
	netip.MustParsePrefix("192.0.0.0/24"), netip.MustParsePrefix("192.0.2.0/24"),
	netip.MustParsePrefix("198.18.0.0/15"), netip.MustParsePrefix("198.51.100.0/24"),
	netip.MustParsePrefix("203.0.113.0/24"), netip.MustParsePrefix("240.0.0.0/4"),
}
var publicV6 = netip.MustParsePrefix("2000::/3")

func publicFeedIP(address netip.Addr) bool {
	address = address.Unmap()
	if !address.IsGlobalUnicast() || address.IsPrivate() || address.Zone() != "" {
		return false
	}
	if address.Is6() {
		return publicV6.Contains(address)
	}
	for _, prefix := range nonPublicV4 {
		if prefix.Contains(address) {
			return false
		}
	}
	return true
}

func parseFeedURL(value string) (*url.URL, error) {
	parsed, err := url.Parse(strings.TrimSpace(value))
	if err != nil || parsed.Hostname() == "" || parsed.User != nil ||
		(parsed.Scheme != "https" && parsed.Scheme != "http") {
		return nil, fmt.Errorf("enter a public HTTP or HTTPS feed URL")
	}
	if port := parsed.Port(); port != "" &&
		!((parsed.Scheme == "https" && port == "443") || (parsed.Scheme == "http" && port == "80")) {
		return nil, fmt.Errorf("feed URLs must use standard HTTP or HTTPS ports")
	}
	if address, err := netip.ParseAddr(parsed.Hostname()); err == nil && !publicFeedIP(address) {
		return nil, fmt.Errorf("feed URLs must point to a public address")
	}
	parsed.Fragment = ""
	return parsed, nil
}

func dialPublicFeed(ctx context.Context, network, endpoint string) (net.Conn, error) {
	host, port, err := net.SplitHostPort(endpoint)
	if err != nil {
		return nil, err
	}
	addresses, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
	if err != nil {
		return nil, err
	}
	dialer := net.Dialer{Timeout: 6 * time.Second}
	lastError := fmt.Errorf("publisher has no public address")
	for _, address := range addresses {
		if !publicFeedIP(address) {
			continue
		}
		// Dial the checked address directly so a DNS change cannot select another address.
		conn, err := dialer.DialContext(ctx, network, net.JoinHostPort(address.String(), port))
		if err == nil {
			return conn, nil
		}
		lastError = err
	}
	return nil, lastError
}

func urlToFeed(value string) (RSSFeed, error) {
	parsed, err := parseFeedURL(value)
	if err != nil {
		return RSSFeed{}, err
	}
	return fetchRSS(context.Background(), feedHTTPClient, parsed.String())
}

func fetchRSS(ctx context.Context, client *http.Client, url string) (RSSFeed, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return RSSFeed{}, err
	}
	request.Header.Set("User-Agent", "Stillfeed/1.0 RSS reader")
	request.Header.Set("Accept", "application/rss+xml, application/xml, text/xml, */*")
	resp, err := client.Do(request)
	if err != nil {
		return RSSFeed{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return RSSFeed{}, fmt.Errorf("RSS request returned HTTP %d", resp.StatusCode)
	}
	const maxFeedBytes = 8 << 20
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxFeedBytes+1))
	if err != nil {
		return RSSFeed{}, err
	}
	if len(data) > maxFeedBytes {
		return RSSFeed{}, fmt.Errorf("RSS feed exceeds %d bytes", maxFeedBytes)
	}
	rssFeed := RSSFeed{}
	err = xml.Unmarshal(data, &rssFeed)
	if err != nil {
		return RSSFeed{}, err
	}
	return rssFeed, nil

}
