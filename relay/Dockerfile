FROM node:22-alpine

ENV NODE_ENV=production
WORKDIR /srv/ams
RUN apk add --no-cache su-exec
COPY relay/package.json relay/package-lock.json ./relay/
RUN npm ci --omit=dev --prefix relay && npm cache clean --force
COPY relay/src ./relay/src
COPY relay/hosted-entrypoint.sh ./relay/hosted-entrypoint.sh
COPY shared/gatewayProtocol.js ./shared/gatewayProtocol.js
RUN mkdir -p /data && chown -R node:node /srv/ams && chmod 755 /data
# Entrypoint temporarily runs as root to prepare Railway's runtime-mounted
# volume, then execs the Node process as uid "node".
CMD ["sh", "relay/hosted-entrypoint.sh"]
