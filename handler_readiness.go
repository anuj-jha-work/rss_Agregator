package main

import (
	"context"
	"database/sql"
	"net/http"
	"time"
)

func handlerReadiness(w http.ResponseWriter, r *http.Request) {
	respondWithJSON(w, 200, struct{}{})
}

func databaseReadiness(conn *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
		defer cancel()
		if err := conn.PingContext(ctx); err != nil {
			respondWithError(w, http.StatusServiceUnavailable, "PostgreSQL is unavailable")
			return
		}
		respondWithJSON(w, http.StatusOK, struct{}{})
	}
}
