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
ENV NBKI_CPROCSP_BIN_DIR=/opt/cprocsp/bin/amd64
ENV NBKI_CERTS_DIR=/app/cert

EXPOSE 3001

CMD ["node", "src/index.js"]
