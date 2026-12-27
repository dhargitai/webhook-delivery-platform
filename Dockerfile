# syntax=docker/dockerfile:1

# One image for every service of the repository; Compose picks the service
# with `command`. Node runs everything, in every stage. Bun is only the package
# manager: it is installed in the build stage to run `bun install`, and it is
# not in the final image.

# ---- build -----------------------------------------------------------------
FROM node:24-slim AS build
WORKDIR /app

# The version in bun.lock's lockfile format; installing it through npm keeps
# the base image Node's.
RUN npm install --global bun@1.4.3

# Manifests first, so dependencies are reinstalled only when one changes.
COPY package.json bun.lock ./
COPY libs/domain/package.json libs/domain/
COPY libs/core/package.json libs/core/
COPY libs/messaging/package.json libs/messaging/
COPY libs/observability/package.json libs/observability/
COPY libs/common/package.json libs/common/
COPY libs/demo/package.json libs/demo/
COPY apps/api/package.json apps/api/
COPY apps/relay/package.json apps/relay/
COPY apps/dispatcher/package.json apps/dispatcher/
COPY apps/mock-receiver/package.json apps/mock-receiver/
COPY apps/ops/package.json apps/ops/
COPY apps/worker/package.json apps/worker/
COPY apps/gateway/package.json apps/gateway/
COPY apps/dashboard/package.json apps/dashboard/
COPY apps/visualizer/package.json apps/visualizer/
RUN bun install --frozen-lockfile

COPY tsconfig.base.json tsconfig.json ./
COPY libs libs
COPY apps apps
COPY migrations migrations
# Builds every workspace in dependency order into its dist/ (nest build or tsc,
# both run by Node).
RUN bun run build

# ---- dev -------------------------------------------------------------------
# Everything the build had, sources and dev dependencies included: the Compose
# dashboard runs the Vite dev server from it.
FROM build AS dev

# ---- prune -----------------------------------------------------------------
# Keep only what runs: drop the sources, then reinstall the dependencies
# without the dev ones.
FROM build AS prune
RUN rm -rf apps/*/src apps/*/test libs/*/src \
 && rm -rf node_modules apps/*/node_modules libs/*/node_modules \
 && bun install --frozen-lockfile --production

# ---- dashboard -------------------------------------------------------------
# The dashboard built for a deployment. Vite writes the API's and the gateway's
# public addresses into the bundle, so they are build arguments, and a build
# without them fails rather than shipping localhost:
#   docker build --target dashboard \
#     --build-arg VITE_API_URL=https://api.example.com \
#     --build-arg VITE_GATEWAY_URL=https://ws.example.com .
# Served from a folder of a domain rather than its root, both pages have to know
# it too: --build-arg BASE_PATH=/webhook-platform/, with a slash at both ends. The
# proxy in front takes it off again, so nginx serves the same files either way.
FROM build AS dashboard-build
ARG VITE_API_URL
ARG VITE_GATEWAY_URL
ARG BASE_PATH=/
RUN test -n "$VITE_API_URL" && test -n "$VITE_GATEWAY_URL" \
 && case "$BASE_PATH" in /|/*/) ;; *) echo "BASE_PATH needs a slash at both ends: $BASE_PATH" >&2; exit 1 ;; esac \
 && (cd apps/dashboard && bun run build) \
 && (cd apps/visualizer && bun run build)

# Served as static files: no Node in this image.
FROM nginx:1.27-alpine AS dashboard
COPY apps/dashboard/nginx.conf /etc/nginx/conf.d/default.conf
# Run by the image's entrypoint before nginx: the Clarity tag, when
# CLARITY_PROJECT_ID is set.
COPY --chmod=755 apps/dashboard/clarity.sh /docker-entrypoint.d/40-clarity.sh
COPY --from=dashboard-build /app/apps/dashboard/dist /usr/share/nginx/html
# The visualizer, a page of its own at /visualizer/. Built for the same folder.
COPY --from=dashboard-build /app/apps/visualizer/dist /usr/share/nginx/html/visualizer
# The diagram pages the About page links to, as committed.
COPY docs/architecture /usr/share/nginx/html/architecture

# ---- runtime ---------------------------------------------------------------
# The last stage, so a build without --target (as docker-compose.yml's) makes
# the services' image.
FROM node:24-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app

COPY --from=prune --chown=node:node /app/package.json ./
COPY --from=prune --chown=node:node /app/node_modules ./node_modules
COPY --from=prune --chown=node:node /app/libs ./libs
COPY --from=prune --chown=node:node /app/apps ./apps
COPY --from=prune --chown=node:node /app/migrations ./migrations

USER node
# Compose overrides this per service; the API is the default.
CMD ["node", "apps/api/dist/main.js"]
