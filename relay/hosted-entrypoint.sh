#!/bin/sh
set -eu

if [ "${AMS_RELAY_MODE:-}" != "hosted" ]; then
  echo "Hosted container refuses startup outside AMS_RELAY_MODE=hosted." >&2
  exit 1
fi

if [ "${AMS_RELAY_DATA_DIR:-}" != "/data" ] || [ "${RAILWAY_VOLUME_MOUNT_PATH:-}" != "/data" ]; then
  echo "Hosted container requires a persistent /data volume mount." >&2
  exit 1
fi

if [ ! -d /data ] || [ -L /data ]; then
  echo "Hosted relay persistent volume is unavailable." >&2
  exit 1
fi

# Railway volumes are mounted at runtime, overriding Docker build-time
# ownership. The short-lived root entrypoint fixes mount permissions;
# the actual WSS application immediately runs as an unprivileged user.
chown node:node /data
if [ -e /data/relay-store.json ]; then
  if [ -L /data/relay-store.json ] || [ ! -f /data/relay-store.json ]; then
    echo "Unsafe hosted relay state file." >&2
    exit 1
  fi
  chown node:node /data/relay-store.json
  chmod 600 /data/relay-store.json
fi
exec su-exec node node relay/src/server.js
