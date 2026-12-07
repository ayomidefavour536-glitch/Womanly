FROM node:20-alpine

WORKDIR /app

COPY package*.json ./

# git is required because Baileys pulls a dependency from GitHub
RUN apk add --no-cache --virtual .build-deps git \
    && npm install --omit=dev \
    && npm cache clean --force \
    && apk del .build-deps

COPY . .

ENV NODE_ENV=production \
    PORT=3000

# WhatsApp session is saved in /app/data/auth_info (default in config.js).
# Mount a persistent volume on /app/data
VOLUME ["/app/data"]

EXPOSE 3000

HEALTHCHECK --interval=60s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/healthz || exit 1

CMD ["node", "src/index.js"]
