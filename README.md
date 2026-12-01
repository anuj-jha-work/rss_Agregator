# Stillfeed

**Less noise. More signal.**

[Open the hosted demo](https://stillfeed-rss.onrender.com) · [GitHub Actions](https://github.com/anuj-jha-work/rss_Agregator/actions)

Stillfeed is a full-stack RSS reader for people who want to choose their own reading list. It brings Indian and international publishers into one reader and makes the first step, finding a feed URL, easier.

![Stillfeed Today view with the reading list, library, and navigation](docs/stillfeed.jpg)

## Interview walkthrough

1. Open **Today**, search for “Go”, and open an article. Save one, then find it under **Saved articles**.
2. Open **Sources**. Filter India or World, or search by publisher, topic, or language. Try **Preview** on a supported source to load its latest headlines.
3. Open **Appearance** to change the theme or article density. **Maker’s Note** explains the product motivation in the creator’s own words.

The demo has six sample articles and 30 publisher entries. Direct previews fetch up to eight RSS headlines through Go. The live workspace adds PostgreSQL-backed accounts and subscriptions, background collection, and searchable article history. Bookmarks, read status, and appearance are kept in the browser.

## Architecture

~~~mermaid
flowchart LR
    Browser["Browser reader"] --> Go["Go HTTP server"]
    Go --> Assets["Embedded HTML, CSS, and JavaScript"]
    Go --> Preview["Curated publisher previews"]
    Preview --> Publishers["Publisher RSS feeds"]
    Go --> API["Chi REST API"]
    API --> DB[("PostgreSQL")]
    Go --> Worker["Background scraper"]
    Worker --> Publishers
    Worker --> DB
~~~

- One Go binary serves the UI and API from the same origin. It embeds the frontend assets, so local and hosted builds need no frontend build step.
- Chi routes HTTP requests. sqlc generates typed Go code from PostgreSQL queries. Goose applies versioned schema migrations.
- The scraper fetches up to ten feeds concurrently per cycle, oldest fetch first. PostgreSQL rejects duplicate article URLs.
- Users see posts from feeds they follow. The posts endpoint supports literal title or description search and deterministic pagination.
- Demo mode serves the reader and curated previews without a database. Live mode enables account and subscription endpoints and starts the scraper.

## Run locally

Requires the Go version in `go.mod`. Dependencies are vendored.

~~~sh
git clone https://github.com/anuj-jha-work/rss_Agregator.git
cd rss_Agregator
~~~

### Demo

PowerShell:

~~~powershell
$env:STILLFEED_DEMO = '1'
go run .
~~~

macOS or Linux:

~~~sh
STILLFEED_DEMO=1 go run .
~~~

Open [localhost:8080](http://localhost:8080). Browse sample articles, preview publisher headlines, and try the browser-local library.

### Live workspace

1. Create an empty PostgreSQL database and install [Goose](https://github.com/pressly/goose#install). For hosted PostgreSQL, use the direct connection URL for migrations.
2. Apply the schema from the repository root. In PowerShell 7, use the masked prompt below.

   ~~~powershell
   $env:GOOSE_DRIVER = 'postgres'
   $env:GOOSE_DBSTRING = Read-Host 'Direct PostgreSQL URL' -MaskInput
   try {
       goose -dir sql/schema up
       if ($LASTEXITCODE -ne 0) { throw 'Migration failed' }
   } finally {
       Remove-Item Env:GOOSE_DBSTRING, Env:GOOSE_DRIVER
   }
   ~~~

3. Copy `.env.example` to `.env` and configure `DATABASE_URL`. For a local database, use an address such as `postgresql://postgres:password@localhost:5432/stillfeed?sslmode=disable`. Keep credentials in `.env` or your host’s environment settings.
4. Unset `STILLFEED_DEMO` if you enabled it earlier, then run `go run .`. Check `/v1/readyz` and choose **Connect workspace** in the browser.

For Neon, use its direct URL for Goose. For the Go service, use the Neon host and credentials with `sslmode=verify-full&sslrootcert=system` in the runtime URL. The application also accepts the older `DB_URL` variable when `DATABASE_URL` is unset. See [Neon connection documentation](https://neon.com/docs/connect/connect-from-any-app).

When moving existing data, back up with `pg_dump --format=custom`, restore into an empty destination with `pg_restore --single-transaction --no-owner --no-privileges`, and compare row counts for users, feeds, follows, and posts before changing the connection URL. Keep the original database until the hosted copy is verified.

## API

Protected routes accept `Authorization: Apikey YOUR_API_KEY`. Get a key by creating an account through the app or with `POST /v1/users`. Keep it in a password manager.

| Method | Route | Purpose |
| --- | --- | --- |
| GET | `/healthz` | HTTP process health in either mode |
| GET | `/publisher-preview/{id}` | Latest headlines from a curated source |
| GET | `/v1/readyz` | PostgreSQL readiness in live mode |
| POST, GET | `/v1/users` | Create a user or retrieve the authenticated account |
| GET, POST | `/v1/feeds` | List public feeds or register a feed |
| GET, POST | `/v1/feed_follows` | List or create the authenticated user’s subscriptions |
| DELETE | `/v1/feed_follows/{id}` | Remove the authenticated user’s subscription |
| GET | `/v1/posts` | Articles from followed feeds |

Example posts query:

~~~sh
curl "$APP_URL/v1/posts?q=postgres&limit=20&offset=0" \
  -H "Authorization: Apikey $STILLFEED_API_KEY"
~~~

`feed_id` accepts a followed feed’s UUID. `limit` defaults to 10 and accepts 1–100. `offset` defaults to 0. `q` matches a literal substring in titles and descriptions.

## Deployment

[render.yaml](render.yaml) describes a free Go web service in demo mode. Render builds with `go build -mod=vendor -o stillfeed .` and runs `./stillfeed`. Render supplies `PORT`. The service can cold-start after idle time. [Render free-instance behavior](https://render.com/docs/free)

For a live workspace, provision PostgreSQL, run the migrations against it, set `DATABASE_URL` in the service environment, and remove `STILLFEED_DEMO`. Use `/v1/readyz` as the live service’s readiness endpoint. The scraper runs in the web process, so a sleeping instance pauses background collection.

[render.live.yaml](render.live.yaml) is a separate option for a fresh evaluation database. It wires the existing service to a private Render Postgres instance and applies Goose migrations at startup. Render’s free database expires 30 days after creation, so use it only for disposable interview or development data. [Render free Postgres limits](https://render.com/docs/free#free-postgres)

## Verify and explore the code

~~~sh
go test -mod=vendor ./...
go vet -mod=vendor ./...
~~~

| Path | Responsibility |
| --- | --- |
| [web/](web/) | Reader, Sources, guide, and Maker’s Note |
| [main.go](main.go), [web.go](web.go) | App startup, API routing, embedded UI, and live previews |
| [rss.go](rss.go), [scraper.go](scraper.go) | Feed fetching, parsing, and background ingestion |
| [sql/schema/](sql/schema/), [sql/queries/](sql/queries/) | Database migrations and sqlc source queries |
| [internal/database/](internal/database/) | Generated database access code |

Stillfeed reads RSS 2.0 feeds. Availability and preview content depend on each publisher. Article links take readers to the original publication.
