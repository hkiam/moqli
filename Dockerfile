# Moqli – ein Container: API, MCP-Endpunkt (OAuth 2.1) und Web-App; tägliche Sicherung nach /data/backups.
# Bau:    docker build -t moqli .
# Start:  docker run --rm -p 127.0.0.1:4800:4800 -v moqli-data:/data moqli

FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY . .
RUN npm ci --no-audit --no-fund && npm run build -w @moqli/web

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4800 \
    MOQLI_DATA_DIR=/data \
    MOQLI_WEB_DIST=/app/apps/web/dist
# Server läuft direkt aus den TypeScript-Quellen (tsx); ein eigener Bündelschritt folgt mit Iteration 3.
COPY --from=build /app /app
# Betriebsbefehl: docker compose exec moqli moqli backup | restore | export | import
RUN printf '#!/bin/sh\ncd /app && exec node --import tsx apps/server/src/cli.ts "$@"\n' > /usr/local/bin/moqli && chmod +x /usr/local/bin/moqli \
 && mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 4800
HEALTHCHECK --interval=15s --timeout=3s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:4800/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--import", "tsx", "apps/server/src/main.ts"]
