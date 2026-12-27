# ADR-0044: Shorts candidates and the separate render worker

- **Status:** Accepted (worker hosting to be chosen by the owner; see Consequences)
- **Date:** 2026-12-16
- **Phase:** 37 (37A.1, 37A.2, 37B.1, 37B.2)

> **Amended by [ADR-0101](0101-promo-shorts-only.md) (2026-12-27).** Lecture recordings, candidates and clipping are retired. The separate worker, its
> token, leases and signed links stay, and now render promo storyboards. Text must be burned in: a worker without libass
> does not start. Hosting: [promo-shorts-worker.md](../operations/promo-shorts-worker.md).

## Context

README §25 and §35: the teacher picks Short segments from a lecture, previews the rendered clip and approves it before
upload. Rendering (FFmpeg) must not run on the Hostinger web app. YouTube Help (read 2026-12-16, "Understand
three-minute YouTube Shorts"): Shorts are square or vertical videos of up to three minutes (for uploads after
15 October 2024).

## Decision

1. **Candidates only from an approved transcript (ADR-0043).** AI suggestions (`runAiText`, purpose
   `short_candidates`) name the first and last transcript line of each clip; CarryON keeps only clips of 5 s to 180 s
   that do not overlap. The teacher can also mark a clip by line numbers. Picking a candidate creates its own content
   project of type `short` (metadata reviewed and approved as in Phase 31); dismissing is final.
2. **The recording** (MP4, MOV, WebM, MKV, at most 4 GB) goes from the browser straight to private storage through a
   signed PUT link (6 hours) for a tenant-prefixed key the app chose (`tenants/<id>/recording/...`); the app then
   checks the stored size. It is used only for rendering. For R2/S3 the bucket needs a CORS rule allowing PUT from the
   institute's host.
3. **Render jobs (`carryon_render_jobs`, migration 0051).** One live job per candidate (queued, running, or done and
   not rejected; a partial unique index), so asking twice returns the same job. The captions (SRT built from the
   transcript, shifted to the clip) and the brand text (the saved branding profile's display name) are fixed in the
   job. Output key `tenants/<id>/short/...mp4` is chosen by the app.
4. **The worker (`worker/`, `npm run worker:render`, `worker/Dockerfile`)** is a separate Node process on its own host
   with ffmpeg. It has no database or storage credentials: only `APP_URL` and `WORKER_TOKEN`. It calls
   `POST /api/worker/claim` (bearer `WORKER_TOKEN`, constant-time), which takes the oldest due job with
   `FOR UPDATE SKIP LOCKED` and returns a random **lease** (stored only as SHA-256, 30 minutes), a signed read link for
   the recording and a signed write link for the output (2 hours each). It renders with
   `scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920`, H.264/AAC, 30 fps, and burns in captions
   (lower third) and the channel name (top) through an ASS file when its ffmpeg has the `subtitles` filter (libass;
   Debian's ffmpeg has it; Homebrew's default build does not). It reports `complete` or `fail` with the lease; a wrong
   job or lease is answered 404. The app accepts a clip only if storage has the file and the worker reports 1080 x 1920
   and a length within 1.5 s of the candidate; whether captions were burned in is recorded and shown. Failures are
   retried by any worker up to 3 attempts; a worker that disappears loses its lease after 30 minutes.
5. **Preview and approval.** The teacher watches the clip (signed link, 5 minutes) and approves or rejects it. Upload
   is refused unless the clip was approved by a person **and** the Short project's metadata is approved. The upload
   goes through the Phase 32 record (`carryon_uploads`, new source `rendered`, one active per project): a resumable
   session with the approved metadata, then the bytes from the server (clips are small; lecture videos never take this
   path). Processing status is then followed as in Phase 32.

## Consequences

- A worker host is needed (a small VPS with 2 vCPU is enough for a few clips a day; cost to be confirmed by the owner).
  Until one runs, render jobs wait in the queue and the screen says so.
- No speaker tracking: a centre crop. Lectures with the board at one side may need the teacher to reject and re-cut.
- Recordings and clips stay in storage until removed by hand; a retention rule can come with real usage numbers.
- Local development: ffmpeg from Homebrew renders clips without burned-in captions; the test
  `tests/integration/phase37-render.test.ts` renders a generated fixture with whatever ffmpeg is installed and is
  skipped when there is none.
