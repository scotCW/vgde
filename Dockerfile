# syntax=docker/dockerfile:1
# The build stage runs on the builder's own platform, never emulated: its
# output (compiled JS, the generated Prisma client, the web bundle) is the
# same for every target, and `prisma generate` produced corrupt output under
# QEMU when building arm64 on an amd64 runner. Only the runtime stage, whose
# `npm ci` installs native modules like argon2, is built per target.
FROM --platform=$BUILDPLATFORM node:26-bookworm-slim AS build
WORKDIR /repo

# Prisma's schema engine (used by `prisma generate` and `migrate deploy`)
# needs libssl to be resolvable.
RUN apt-get update && apt-get install -y --no-install-recommends openssl \
 && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY apps/server/package.json apps/server/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci

COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/server apps/server
COPY apps/web apps/web

RUN npm run build --workspace=@voting-game/shared \
 && npm run build --workspace=@voting-game/server \
 && npm run build --workspace=@voting-game/web

FROM node:26-bookworm-slim AS runtime
WORKDIR /repo
ENV NODE_ENV=production

# `prisma migrate deploy` runs at container start, so the schema engine
# needs libssl here too. (Queries themselves go through node-postgres since
# Prisma 7, with no native engine.)
RUN apt-get update && apt-get install -y --no-install-recommends openssl \
 && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY apps/server/package.json apps/server/package.json
COPY apps/web/package.json apps/web/package.json
# Deliberately the same shape of install as the build stage (just
# --omit=dev), not a --workspace-filtered one: a filtered `npm ci` doesn't
# hoist identically to a full one, which silently produced duplicate nested
# copies of shared dependencies (e.g. two zod installs, breaking
# `instanceof` checks on errors it throws — see app.ts's error handler
# comment). The web workspace's runtime deps this pulls in unnecessarily
# (react et al., not used since only apps/web/dist is served) are a small
# price for a guaranteed-consistent tree.
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=build /repo/packages/shared/dist packages/shared/dist
COPY --from=build /repo/apps/server/dist apps/server/dist
COPY --from=build /repo/apps/server/prisma apps/server/prisma
COPY --from=build /repo/apps/server/prisma.config.ts apps/server/prisma.config.ts
COPY --from=build /repo/apps/server/docker-entrypoint.sh apps/server/docker-entrypoint.sh
COPY --from=build /repo/apps/web/dist apps/web/dist

# The generated client is compiled into dist/ with the app; the seed script
# (run with tsx at startup) imports the TypeScript source instead.
COPY --from=build /repo/apps/server/src/generated apps/server/src/generated

RUN chmod +x apps/server/docker-entrypoint.sh \
 && addgroup --system --gid 1001 voting-game \
 && adduser --system --uid 1001 --ingroup voting-game voting-game \
 && chown -R voting-game:voting-game /repo
USER voting-game

EXPOSE 3000
WORKDIR /repo/apps/server
ENTRYPOINT ["./docker-entrypoint.sh"]
