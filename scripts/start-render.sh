#!/bin/sh
set -eu

: "${DATABASE_URL:?Set DATABASE_URL before starting Stillfeed}"
GOOSE_DRIVER=postgres GOOSE_DBSTRING="$DATABASE_URL" ./bin/goose -dir sql/schema up

exec ./stillfeed
