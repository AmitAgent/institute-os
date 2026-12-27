# Promo Short render worker (ADR-0044, ADR-0101). Runs on its own host, never on the web app's host.
# Debian's ffmpeg includes libass, which draws the text. See docs/operations/promo-shorts-worker.md.
#   docker build -f worker/Dockerfile -t promo-worker .
#   docker run -d --restart unless-stopped --memory 1500m -e APP_URL=https://institute.example -e WORKER_TOKEN=... promo-worker
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /worker
RUN npm init -y >/dev/null && npm install --no-audit --no-fund tsx@4
COPY worker/ffmpeg.ts worker/render.ts worker/main.ts ./worker/
COPY assets/fonts ./assets/fonts
COPY assets/music ./assets/music
USER node
CMD ["npx", "tsx", "worker/main.ts"]
