# Build from the repository root, so the image gets web/src/core.js too:
#   docker build -f server/Dockerfile -t fairway-server .
FROM node:22-slim
WORKDIR /app
COPY web/src/core.js web/src/core.js
COPY server/package.json server/package.json
COPY server/src server/src
WORKDIR /app/server
ENV NODE_ENV=production PORT=8787 DB_FILE=/data/fairway.db
VOLUME /data
EXPOSE 8787
USER node
CMD ["node", "--disable-warning=ExperimentalWarning", "src/index.js"]
