package main

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"

	database "github.com/anuj-jha-work/rss_Agregator/internal/database"
	"github.com/google/uuid"
)

func (apiCfg *apiConfig) handlerCreateUser(w http.ResponseWriter, r *http.Request) {
	type parameter struct {
		Name string `json:"name"`
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	params := parameter{}
	err := decoder.Decode(&params)
	if err != nil {
		respondWithError(w, 400, fmt.Sprintf("Error Parsing Json: %v", err))
		return
	}
	params.Name = strings.TrimSpace(params.Name)
	if params.Name == "" || len(params.Name) > 320 {
		respondWithError(w, http.StatusBadRequest, "Enter a name within the allowed length.")
		return
	}
	var key [32]byte
	rand.Read(key[:])

	user, err := apiCfg.DB.CreateUser(r.Context(), database.CreateUserParams{
		ID:        uuid.New(),
		CreatedAt: time.Now().UTC(),
		UpdatedAt: time.Now().UTC(),
		Name:      params.Name,
		ApiKey:    hex.EncodeToString(key[:]),
	})
	if err != nil {
		respondWithError(w, 400, fmt.Sprintf("Error Creating User %v", err))
		return
	}
	respondWithJSON(w, 201, databaseUserToUser(user))
}

// GetuserByApiKey
func (apiCfg *apiConfig) handlerGetUser(w http.ResponseWriter, r *http.Request, user database.User) {

	respondWithJSON(w, 200, databaseUserToUser(user))
}

func (apiCfg *apiConfig) handlerGetPostsForUser(w http.ResponseWriter, r *http.Request, user database.User) {
	query := r.URL.Query()
	params := database.GetPostsForUserParams{
		UserID:    user.ID,
		PageLimit: 10,
		Search:    strings.TrimSpace(query.Get("q")),
	}
	if query.Has("limit") {
		limit, err := strconv.ParseInt(query.Get("limit"), 10, 32)
		if err != nil || limit < 1 || limit > 100 {
			respondWithError(w, http.StatusBadRequest, "limit must be an integer between 1 and 100")
			return
		}
		params.PageLimit = int32(limit)
	}
	if query.Has("offset") {
		offset, err := strconv.ParseInt(query.Get("offset"), 10, 32)
		if err != nil || offset < 0 {
			respondWithError(w, http.StatusBadRequest, "offset must be a non-negative 32-bit integer")
			return
		}
		params.PageOffset = int32(offset)
	}
	if query.Has("feed_id") {
		feedID, err := uuid.Parse(query.Get("feed_id"))
		if err != nil {
			respondWithError(w, http.StatusBadRequest, "feed_id must be a UUID")
			return
		}
		params.FeedID = uuid.NullUUID{UUID: feedID, Valid: true}
	}

	posts, err := apiCfg.DB.GetPostsForUser(r.Context(), params)
	if err != nil {
		log.Printf("Error getting posts for user: %v", err)
		respondWithError(w, http.StatusInternalServerError, "Could not retrieve posts")
		return
	}
	respondWithJSON(w, http.StatusOK, databasePostsToPosts(posts))
}
