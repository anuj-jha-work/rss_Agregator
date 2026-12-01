package main

import (
	"context"
	"database/sql"
	"log"
	"net/http"
	"os"
	"time"

	database "github.com/anuj-jha-work/rss_Agregator/internal/database"
	"github.com/go-chi/chi/v5"
	"github.com/go-chi/cors"
	"github.com/joho/godotenv"
	"github.com/lib/pq"
)

type apiConfig struct {
	DB *database.Queries
}

func main() {
	_ = godotenv.Load(".env")

	portString := os.Getenv("PORT")
	if portString == "" {
		portString = "8080"
	}
	demo := os.Getenv("STILLFEED_DEMO") == "1"
	router := newWebRouter(demo)
	if demo {
		serve(portString, router)
		return
	}

	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		dbURL = os.Getenv("DB_URL")
	}
	if dbURL == "" {
		log.Fatal("Set DATABASE_URL or DB_URL to a PostgreSQL connection URL")
	}

	dbConfig, err := pq.NewConfig(dbURL)
	if err != nil {
		log.Fatal("Invalid PostgreSQL connection configuration")
	}
	if dbConfig.ConnectTimeout == 0 {
		dbConfig.ConnectTimeout = 10 * time.Second
	}
	connector, err := pq.NewConnectorConfig(dbConfig)
	if err != nil {
		log.Fatal("Invalid PostgreSQL connection configuration")
	}
	conn := sql.OpenDB(connector)
	defer conn.Close()
	conn.SetMaxOpenConns(10)
	conn.SetMaxIdleConns(2)
	conn.SetConnMaxIdleTime(5 * time.Minute)

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	err = conn.PingContext(ctx)
	cancel()
	if err != nil {
		log.Fatal("PostgreSQL connection failed. Check the host, credentials, TLS settings, and network access")
	}

	apiCfg := apiConfig{
		DB: database.New(conn),
	}
	go startScraping(apiCfg.DB, 10, time.Minute)
	v1Router := chi.NewRouter()
	v1Router.Use(cors.Handler(cors.Options{
		AllowedOrigins:   []string{"https://*", "http://*"},
		AllowedMethods:   []string{"GET", "POST", "PUT", "DELETE", "OPTIONS"},
		AllowedHeaders:   []string{"*"},
		ExposedHeaders:   []string{"Link"},
		AllowCredentials: false,
		MaxAge:           300, // Maximum value not ignored by any of major browsers
	}))

	v1Router.Post("/users", apiCfg.handlerCreateUser)
	v1Router.Get("/users", apiCfg.middlewareAuth(apiCfg.handlerGetUser))

	v1Router.Post("/feeds", apiCfg.middlewareAuth(apiCfg.handlerCreateFeed))
	v1Router.Get("/feeds", apiCfg.handlerGetFeeds)

	v1Router.Get("/posts", apiCfg.middlewareAuth(apiCfg.handlerGetPostsForUser))

	v1Router.Post("/feed_follows", apiCfg.middlewareAuth(apiCfg.handlerCreateFeedFollow))
	v1Router.Get("/feed_follows", apiCfg.middlewareAuth(apiCfg.handlerGetFeedFollows))
	v1Router.Delete("/feed_follows/{feedFollowID}", apiCfg.middlewareAuth(apiCfg.handlerDeleteFeedFollow))

	v1Router.Get("/healthz", handlerReadiness)
	v1Router.Get("/readyz", databaseReadiness(conn))
	v1Router.Get("/err", handlerError)

	router.Mount("/v1", v1Router)
	serve(portString, router)
}

func serve(portString string, handler http.Handler) {
	srv := &http.Server{
		Handler:           handler,
		Addr:              ":" + portString,
		ReadHeaderTimeout: 5 * time.Second,
	}

	log.Printf("Stillfeed is available at http://localhost:%s", portString)
	log.Fatal(srv.ListenAndServe())
}
