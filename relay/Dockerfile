FROM node:22.16.0-alpine

ENV NODE_ENV=production
WORKDIR /srv/ams
COPY relay/package.json relay/package-lock.json ./relay/
RUN npm ci --omit=dev --prefix relay && npm cache clean --force
COPY relay/src ./relay/src
COPY shared/gatewayProtocol.js ./shared/gatewayProtocol.js
RUN mkdir -p /data && chown -R node:node /srv/ams /data
USER node
CMD ["node", "relay/src/server.js"]
