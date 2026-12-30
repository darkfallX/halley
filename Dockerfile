# The website, the API and the worker in one. No keys inside: it makes its own test accounts in /app/.data on the first start.
FROM node:22-slim AS built
WORKDIR /app
RUN corepack enable
# The private-token library is fetched from its own repository, which needs git.
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
COPY . .
RUN pnpm install --frozen-lockfile && pnpm build

FROM node:22-slim
WORKDIR /app
COPY --from=built --chown=node:node /app /app
RUN mkdir -p .data && chown node:node .data
USER node
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787
# Room for half a gigabyte in all. The program needs about 130 MB of this kind. With fewer pools, freed memory goes back sooner.
ENV NODE_OPTIONS=--max-old-space-size=256 MALLOC_ARENA_MAX=2
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/v1/status').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "apps/api/src/main.ts"]
