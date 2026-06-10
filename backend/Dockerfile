FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    openssl \
    wget \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package*.json ./
RUN npm install --omit=dev

COPY src ./src

RUN mkdir -p /app/data/logs /app/data/uploads /app/data/certs

ENV NODE_ENV=production
ENV DATA_DIR=/app/data
ENV NBKI_CURL_BIN=/opt/cprocsp/bin/curl
ENV NBKI_CSPTEST_BIN=/opt/cprocsp/bin/csptest

EXPOSE 3001

CMD ["node", "src/index.js"]
