# ADR-0039: Direct YouTube upload, publishing access and the attach fallback

- **Status:** Accepted (direct path needs the manual test below before it is relied on)
- **Date:** 2026-12-16
- **Phase:** 32 (32A.1 spike, 32A.2, 32B.1, 32B.2)

> **Amended by [ADR-0101](0101-promo-shorts-only.md) (2026-12-27).** Upload from the browser and attaching a YouTube Studio video are retired. The upload
> record, status check and cancel rules stay, for the small rendered file the server sends. A Short may be uploaded as
> public after the owner's second confirmation.

## Context

README §24.2-24.5 wants the creator's device to send video bytes straight to YouTube (never through the app server),
with resume after interruption, retry without duplicate videos, processing status, and a fallback for videos uploaded
in YouTube Studio. 32A.1 is a spike to decide whether the browser can do this.

## What the spike found (from the official documentation, 2026-12-16)

No Google Cloud project or test channel exists yet (STATUS.md), so the spike was a documentation check, not a live run.

- **Session:** `POST https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status`
  with `X-Upload-Content-Length`/`-Type` and the video resource as JSON; the `Location` header is the session address.
  The address alone authorises sending bytes: it is a credential.
- **Bytes and resume:** `PUT` chunks to the address with `Content-Range: bytes first-last/total`; chunks are multiples
  of 256 KiB except the last. `308` + `Range: bytes=0-N` means N+1 bytes arrived; an empty `PUT` with
  `Content-Range: bytes */total` asks the same question after an interruption. `200`/`201` returns the video. An
  expired or unknown address answers `404` (start a new session).
- **Cross-origin (CORS):** the YouTube guide does not mention browser uploads, CORS or an `Origin` header. Google's
  resumable uploads elsewhere (Cloud Storage) accept browser `PUT`s when the session was opened with the page's
  `Origin`; we send it, but this is **unconfirmed for YouTube**. Whether the browser can read the `Range` header is
  also unconfirmed, so the uploader never depends on it (below).
- **Quota:** `videos.insert` costs 1 unit but has its own bucket of 100 per day per project (and 100 per minute);
  `videos.list` 1, `thumbnails.set` 50. Default 10,000 units per day for everything else.
- **Scopes:** `videos.insert` and `thumbnails.set` need `youtube.upload`; live broadcasts and posting to live chat
  need `youtube.force-ssl` (Phases 34-35).

## Decision

1. **Build the direct path, keep attach as the equal fallback.** If the manual test shows YouTube refuses browser
   `PUT`s, the attach path ("uploaded in YouTube Studio, paste the link") is the main path and the uploader is hidden;
   nothing else changes.
2. **Publishing access is asked separately** ("Add publishing access" on the YouTube page): incremental consent for
   `youtube.upload` + `youtube.force-ssl` on top of read-only. A connected channel may be connected again only for this
   upgrade, only to the same channel; a refused upgrade never revokes the working grant. Reconnecting a channel that had
   publishing access asks for it again.
3. **`carryon_uploads`** (migration 0046): one row per upload, keyed `(tenant_id, ...)` with a composite key to its
   project; `source` direct/attached; `state` uploading → processing → ready, or failed/cancelled (final). The session
   address is stored **encrypted** with the token key (bound to institute and upload) and cleared once the upload ends.
   Only the approved metadata version is sent, with the channel's starting visibility (private/unlisted, never public).
   A partial unique index allows **one active upload per project**, and one project per video.
4. **YouTube decides, never the browser.** "Finished" is recorded only after the server asks YouTube (`checkUpload`).
   Retry order: a known video id wins; else ask YouTube about the existing session (resume from what it has); only when
   YouTube no longer knows the session (so no video came from it) open a new session on the same row. Cancel asks first
   and records the video if the last byte already arrived. Together with the unique index, a double click, second tab or
   retry cannot make a second video.
5. **Browser uploader** (`VideoUploader`): 8 MiB chunks; reads `Range` when it can, otherwise asks the server; backs
   off on network errors (up to 6 tries, 30 s cap); after a reload the creator picks the same file (name and size must
   match) and it carries on. Progress reported to the server is for the screen only.
6. **Processing status:** `refreshProcessingUploads` (cron, `POST /api/cron/carryon` with `CRON_SECRET`) and a "Check
   YouTube now" button map `status.uploadStatus` (processed → ready; failed/rejected/deleted → failed).
7. **Development:** with `YOUTUBE_DRIVER=mock` the session address points at `/api/carryon/mock-upload/<id>`, which
   answers like YouTube so the whole flow works locally. With any other driver that route is 404.
8. **Reopening** an approved project is refused once an upload is active or done (`project_in_use`).

## Manual test (required before the direct path is relied on)

With a real Google project in testing mode and a test channel: connect, add publishing access, approve a project,
upload a 300 MB file from Chrome on a laptop and from a phone; switch Wi-Fi off mid-way and on again; reload the page
and continue with the same file; confirm one private video in YouTube Studio and the state "Ready on YouTube". Record
the browser's console for CORS errors. If CORS fails, do step 1's switch.

## Consequences

- The app server never stores or proxies video bytes; a slow connection is still slow.
- 100 uploads per day per Google project across all institutes on one deployment; ask Google for more before scale.
- A session address leak would let someone add bytes to that one pending upload until it completes; it is encrypted at
  rest and only sent to the institute's owner's browser.
