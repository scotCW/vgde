#!/bin/sh
set -e

# Schema and migrations paths come from prisma.config.ts.
npx prisma migrate deploy
node dist/main.js &
SERVER_PID=$!

# Seed only runs its inserts if the table is empty (see prisma/seed.ts),
# so it's safe to run on every boot.
npx tsx prisma/seed.ts || true

wait "$SERVER_PID"
