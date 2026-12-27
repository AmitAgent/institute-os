# Promo Shorts worker: hosting and running

Promo Shorts (ADR-0101) are rendered by a separate small program, never by the web app: one render uses a whole
processor for about a minute. The worker holds no database, storage or YouTube keys. It only needs to reach the app over
HTTPS and the storage links the app gives it. Nothing needs to reach the worker, so it needs no open port or domain.

## What it needs

| Need      | Smallest                                       | Comfortable |
| --------- | ---------------------------------------------- | ----------- |
| Processor | 1 vCPU                                         | 2 vCPU      |
| Memory    | 2 GB (1.5 GB for the worker)                   | 4 GB        |
| Disk      | 10 GB (image about 1 GB)                       | 20 GB       |
| Network   | a few MB in, 5 MB out a video                  | any         |
| Software  | Docker, or Node 22 + Debian ffmpeg with libass | same        |

Measured on 27 December 2026 with `worker/Dockerfile` (30-second video, five scenes, three of them photos):

| Limit given | Time | Peak memory              | File   |
| ----------- | ---- | ------------------------ | ------ |
| 2 CPUs      | 21 s | 0.9 GB                   | 4.5 MB |
| 1 CPU       | 31 s | under 1.5 GB (its limit) | 4.4 MB |

That was a fast laptop processor. Allow two to four times as long on a small rented server: still about 700 videos a day
on one, far more than one institute (at most one a day) or many institutes together need. One worker serves every
institute on the app.

## Where to run it

1. **On the server that already runs Institute OS**, when that is a VPS with 2 GB of free memory. No extra cost. The
   limits below keep it from slowing the app. Not possible on shared or managed Node hosting.
2. **On its own small VPS** with 2 vCPU and 4 GB, when the app is on managed hosting or the server is busy.
3. **On an office computer** with Docker that is on during the day. Renders wait while it is off, and nothing is lost.

## Start it

```bash
openssl rand -base64 32    # once: the token. Put it in the app's environment as WORKER_TOKEN and restart the app.
docker build -f worker/Dockerfile -t promo-worker .
printf 'APP_URL=https://<institute domain>\nWORKER_TOKEN=<the token>\n' > /etc/institute-os/worker.env
chmod 600 /etc/institute-os/worker.env
docker run -d --name promo-worker --restart unless-stopped --cpus 1 --memory 1500m \
  --env-file /etc/institute-os/worker.env promo-worker
```

The app's cron entry for `/api/cron/carryon` must also be on: it writes the scheduled drafts and follows uploads.

## Check it

- `docker logs promo-worker` shows one line per job.
- `npm run ops:check` warns when renders wait and the worker has been silent for 30 minutes.
- After an app update that changes `worker/` or `assets/`, build and start it again.

## Music

`assets/music/promo.m4a` is made by `scripts/make-promo-music.ts` from calculated tones. No recording or sample of anyone
else is in it, so it needs no licence and no credit.
