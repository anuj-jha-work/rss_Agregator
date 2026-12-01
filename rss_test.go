package main

import (
	"net/netip"
	"testing"
)

func TestPublicFeedIP(t *testing.T) {
	tests := []struct {
		address string
		public  bool
	}{
		{"127.0.0.1", false},
		{"10.0.0.1", false},
		{"169.254.0.1", false},
		{"100.64.0.1", false},
		{"::ffff:127.0.0.1", false},
		{"fd00::1", false},
		{"8.8.8.8", true},
		{"2606:4700:4700::1111", true},
	}
	for _, test := range tests {
		t.Run(test.address, func(t *testing.T) {
			if got := publicFeedIP(netip.MustParseAddr(test.address)); got != test.public {
				t.Errorf("publicFeedIP() = %t, want %t", got, test.public)
			}
		})
	}
}

func TestParseFeedURL(t *testing.T) {
	for _, address := range []string{
		"file:///feed.xml",
		"https://user:password@example.com/feed",
		"http://localhost:8080/feed",
		"http://127.0.0.1/feed",
	} {
		if _, err := parseFeedURL(address); err == nil {
			t.Errorf("accepted unsupported feed URL %q", address)
		}
	}
	parsed, err := parseFeedURL(" https://example.com/feed?edition=india#latest ")
	if err != nil || parsed.String() != "https://example.com/feed?edition=india" {
		t.Fatalf("parseFeedURL() = %v, %v", parsed, err)
	}
}
