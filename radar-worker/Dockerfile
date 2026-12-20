# The testnet trading bot (src/bot.ts) as one always-on container.
# Build from the REPOSITORY ROOT (the bot imports one file from the web app,
# liquidity-radar-react/src/features/whales/whaleMath.ts, via src/tape.ts):
#   docker build -f radar-worker/Dockerfile -t radar-bot .
# Run (secrets and settings as environment variables, see docs/BOT-HOSTING.md):
#   docker run -d --restart unless-stopped --stop-timeout 75 --env-file bot.env radar-bot
# Leave BOT_RUN_MINUTES unset here: the bot then runs until it is stopped.
FROM node:24-slim

ENV NODE_ENV=production
WORKDIR /app/radar-worker

# Dependencies first, so a code change does not reinstall them.
COPY radar-worker/package.json radar-worker/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY radar-worker/ ./
# The only web-app file the bot's import graph reaches (no imports of its own).
COPY liquidity-radar-react/src/features/whales/whaleMath.ts /app/liquidity-radar-react/src/features/whales/whaleMath.ts

# Run as the image's unprivileged "node" user; the bot writes no files.
USER node

# Exec form: node is PID 1 and gets SIGTERM directly. The bot then finishes the
# tick in flight (up to BOT_SHUTDOWN_MS, default 60 s), so a fill is never left
# without its stop, and exits 0. Give it >= 75 s before a hard kill.
STOPSIGNAL SIGTERM
CMD ["node", "src/bot.ts"]
