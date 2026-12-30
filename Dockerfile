# syntax=docker/dockerfile:1
FROM node:24-alpine AS dependencies
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

FROM dependencies AS test
COPY server.js ./
COPY src ./src
COPY test ./test
COPY led_strip_config.json ./
RUN npm test

FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production PORT=3000 LED_CONFIG_PATH=/app/data/led_strip_config.json
ARG VCS_REF=unknown
ENV APP_REVISION=${VCS_REF}
RUN apk add --no-cache iputils && mkdir -p /app/data && chown node:node /app/data
LABEL org.opencontainers.image.source="https://github.com/jul-fls/server-rack-led-manager"
COPY --from=dependencies --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package*.json server.js ./
COPY --chown=node:node led_strip_config.json ./data/led_strip_config.json
COPY --chown=node:node src ./src
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
