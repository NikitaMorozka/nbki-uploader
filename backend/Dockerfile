FROM node:20-alpine

RUN apk add --no-cache openssl

WORKDIR /app

COPY package*.json ./
RUN npm install --omit=dev

COPY src ./src

RUN mkdir -p /app/data/logs /app/data/uploads

ENV NODE_ENV=production
ENV DATA_DIR=/app/data

EXPOSE 3001

CMD ["node", "src/index.js"]
