#!/bin/sh
set -e

# Applies any migrations under migrations/app that the database hasn't run
# yet (connection from prisma.config.ts). --no-advance-ref: the "db" ref is
# a development-checkout pointer for planning the next migration; a
# deployed database never writes one.
npx prisma db migrate --no-advance-ref
node dist/main.js &
SERVER_PID=$!

# Seed only runs its inserts if the table is empty (see prisma/seed.ts),
# so it's safe to run on every boot.
npx tsx prisma/seed.ts || true

wait "$SERVER_PID"
