# syntax=docker/dockerfile:1
# Contexto de build: web-app/  (docker build -f web-app/Dockerfile web-app)

# ---- 1) Build do cliente (React + Vite) ----
FROM node:24-alpine AS client-build
WORKDIR /build/client
COPY client/package*.json ./
RUN npm install --no-audit --no-fund
COPY client/ ./
RUN npm run build

# ---- 2) Build do servidor (TypeScript) ----
FROM node:24-alpine AS server-build
WORKDIR /build/server
COPY server/package*.json ./
RUN npm install --no-audit --no-fund
COPY server/tsconfig.json ./
COPY server/src ./src
RUN npm run build
RUN npm prune --omit=dev

# ---- 3) Runtime ----
FROM node:24-alpine AS runtime
RUN apk add --no-cache ffmpeg tini
ENV NODE_ENV=production \
    PORT=3000 \
    DB_PATH=/app/data/training.sqlite \
    DVR_DIR=/app/data/dvr
WORKDIR /app
# Layout: /app/server/dist/index.js procura ../../client/dist => /app/client/dist
COPY --from=server-build /build/server/package.json ./server/package.json
COPY --from=server-build /build/server/node_modules ./server/node_modules
COPY --from=server-build /build/server/dist ./server/dist
COPY --from=client-build /build/client/dist ./client/dist
RUN mkdir -p /app/data/dvr && chown -R node:node /app/data
USER node
VOLUME ["/app/data"]
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "server/dist/index.js"]
