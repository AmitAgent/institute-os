# Shorts render worker (Phase 37, ADR-0044). Runs on its own host, never on the web app's host.
# Debian's ffmpeg includes libass, so captions and the channel name are burned in.
#   docker build -f worker/Dockerfile -t carryon-worker .
#   docker run --rm -e APP_URL=https://institute.example -e WORKER_TOKEN=... carryon-worker
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /worker
RUN npm init -y >/dev/null && npm install --no-audit --no-fund tsx@4
COPY worker/ffmpeg.ts worker/render.ts worker/main.ts ./worker/
COPY assets/fonts ./assets/fonts
USER node
CMD ["npx", "tsx", "worker/main.ts"]
