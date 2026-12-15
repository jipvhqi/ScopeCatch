# Debian rather than Alpine: the search model's runtime needs glibc.
FROM node:24-bookworm-slim AS base
WORKDIR /app
# The search model runs on the CPU, so skip the large GPU download.
ENV ONNXRUNTIME_NODE_INSTALL=skip
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY packages/mcp/package.json packages/mcp/
COPY packages/agent/package.json packages/agent/
COPY packages/web/package.json packages/web/

FROM base AS client
RUN npm ci
COPY packages packages
RUN npm run build -w @scopecatch/web

FROM base
RUN npm ci --omit=dev && npm cache clean --force
COPY packages packages
COPY --from=client /app/packages/web/dist packages/web/dist
# Include the search model, so the app never downloads anything while running.
RUN node -e "import('@scopecatch/core').then((core) => core.localEmbedder(['ready'], 'query'))"

RUN mkdir /data && chown node /data
ENV NODE_ENV=production SCOPECATCH_DATA_DIR=/data/pglite SCOPECATCH_PROVIDER=api
USER node
VOLUME /data
EXPOSE 4317
CMD ["node", "packages/web/server/main.ts"]
