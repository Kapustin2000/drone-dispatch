# Single-container build: the Node server serves the API and the built React app.
# docker build -t drone-dispatch . && docker run -p 3001:3001 -v dd-data:/data drone-dispatch

FROM node:24-slim AS web
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM node:24-slim AS server-deps
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev

FROM node:24-slim
ENV NODE_ENV=production \
    PORT=3001 \
    DB_PATH=/data/app.db \
    ORDERS_CSV=/app/data/sample-orders.csv
WORKDIR /app
COPY --from=server-deps /app/server/node_modules server/node_modules
COPY server/package.json server/
COPY server/src server/src
COPY data data
COPY --from=web /app/web/dist web/dist
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://localhost:3001/api/meta').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "--disable-warning=ExperimentalWarning", "server/src/index.ts"]
