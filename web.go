package main

import (
	"context"
	"embed"
	"encoding/json"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
)

//go:embed web
var webFiles embed.FS

var previewClient = &http.Client{
	Transport: publisherTransport(),
	CheckRedirect: func(next *http.Request, prior []*http.Request) error {
		if len(prior) >= 3 || next.URL.Scheme != "https" || next.URL.Host != prior[0].URL.Host {
			return fmt.Errorf("publisher redirected outside its registered feed host")
		}
		return nil
	},
}

func publisherTransport() *http.Transport {
	protocols := new(http.Protocols)
	protocols.SetHTTP1(true)
	return &http.Transport{
		Proxy:           http.ProxyFromEnvironment,
		Protocols:       protocols,
		IdleConnTimeout: time.Minute,
	}
}

func newWebRouter(demo bool) *chi.Mux {
	content, err := fs.Sub(webFiles, "web")
	if err != nil {
		panic(err)
	}
	files := http.FileServer(http.FS(content))
	router := chi.NewRouter()
	router.Get("/", files.ServeHTTP)
	router.Get("/assets/*", files.ServeHTTP)
	router.Get("/healthz", handlerReadiness)
	router.Get("/app-config", func(w http.ResponseWriter, r *http.Request) {
		respondWithJSON(w, http.StatusOK, map[string]bool{"liveWorkspaces": !demo})
	})
	router.Get("/publisher-preview/{id}", publisherPreview(content))
	return router
}

func publisherPreview(content fs.FS) http.HandlerFunc {
	var directory []struct {
		ID  string
		URL string
	}
	data, err := fs.ReadFile(content, "assets/publishers.json")
	if err != nil {
		panic(err)
	}
	if err := json.Unmarshal(data, &directory); err != nil {
		panic(err)
	}
	feeds := make(map[string]string, len(directory))
	for _, publisher := range directory {
		if publisher.URL != "" {
			feeds[publisher.ID] = publisher.URL
		}
	}

	return func(w http.ResponseWriter, r *http.Request) {
		id := chi.URLParam(r, "id")
		url := feeds[id]
		if url == "" {
			respondWithError(w, http.StatusNotFound, "There is no direct feed preview for this publisher.")
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
		defer cancel()
		feed, err := fetchRSS(ctx, previewClient, url)
		if err != nil {
			log.Printf("Publisher preview for %s: %v", id, err)
			respondWithError(w, http.StatusBadGateway, "This publisher’s feed couldn’t be loaded right now. Try again later.")
			return
		}
		w.Header().Set("Cache-Control", "public, max-age=120")
		respondWithJSON(w, http.StatusOK, feed.Channel.Item[:min(len(feed.Channel.Item), 8)])
	}
}
