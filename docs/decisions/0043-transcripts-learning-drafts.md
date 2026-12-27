# ADR-0043: Transcripts, chapters, notes and quizzes

- **Status:** Accepted
- **Date:** 2026-12-16
- **Phase:** 36 (36A.1, 36A.2, 36B)

> **Retired by [ADR-0101](0101-promo-shorts-only.md) (2026-12-27).** The feature is gone; its data is kept read-only and can be exported.

## Context

README §23.7, §24.6 and §28: after a lecture the teacher should get a transcript, chapters, notes and quiz drafts, each
reviewed before students or parents see anything, with claims that cite the transcript. The checkpoint asked a short
spike to decide how to get audio or captions, and what Hindi and Hinglish cost.

## Spike result (YouTube Data API documentation, read 2026-12-16)

- `captions.list` (50 units) and `captions.download` (200 units) need `youtube.force-ssl` (which publishing access
  already grants). The owner may download any track of their video, automatic ones (`trackKind: asr`) included;
  `tfmt=vtt` returns WebVTT. Track `status` is `serving`, `syncing` or `failed`; draft tracks are hidden.
- YouTube makes automatic captions for Hindi and English at no cost, some time after processing (for a live class,
  after it ends). So **the first source is YouTube's own captions: free, Hindi included, about 250 units a video**.
- CarryON never holds the video (ADR-0039), so a paid speech-to-text provider would first need the audio. That is not
  built; instead the teacher can **upload a caption file** (.vtt or .srt) made anywhere (YouTube Studio, a paid
  service, by hand). A provider adapter can be added later behind the same `uploaded` path.

## Decision

1. **Transcripts (`carryon_transcripts`, migration 0050).** Source `youtube_captions` (from the project's attached or
   uploaded video, or its finished live broadcast) or `uploaded`. One waiting or ready transcript per project. Waiting
   transcripts are retried by the cron (`POST /api/cron/carryon`) after 15, 30, 60, 120, 240, 480 and then 720 minutes,
   10 tries (about 2.5 days) before `failed: not_available`; each try leases the row for 5 minutes. Track choice: the
   project's language first, a teacher-made track before an automatic one, never a draft. Rolling automatic captions
   are de-duplicated and short lines joined into 10-20 second segments. A ready transcript's text never changes
   (drafts cite its segment numbers); a transcript is set aside ("discarded") rather than deleted.
2. **Teacher approves the transcript** before anything is generated from it (and Phase 37 uses only approved ones).
3. **Learning drafts (`carryon_learning_drafts`).** Kinds `chapters`, `notes`, `quiz`, versioned per project and kind,
   generated with `runAiText` (purposes `learning_chapters`, `learning_notes`, `learning_quiz`). The AI sees the
   numbered transcript (at most 120,000 characters; longer lectures use the first part and the draft says so) as data.
   **Every note point and quiz question must cite 1-5 existing segment numbers;** any item without valid sources is
   removed and counted (`dropped_claims`), and an answer with nothing left is refused. Chapters start at 00:00, ascend at
   least 10 seconds apart and need three or more (YouTube's rules); the screen shows them as description lines to copy.
   Quiz questions need four different options and an answer index. Content never changes; the teacher approves or
   rejects each version once.
4. **Visibility.** CarryON screens need `carryon.read` (owner only); there is no student or guardian path into CarryON.
5. **The learning library link (36B).** `src/modules/learning/carryon-link.ts` is on the ERP side and imports CarryON's
   service (the boundary forbids only the other direction). For an APPROVED notes or quiz draft, an owner who may give
   work to the chosen class or batch gets a PDF (Latin and Devanagari fonts; a quiz has its answer key on a separate
   page) added as an **unpublished** library resource through `createLearningItem`. Students and guardians see it only
   after a person publishes it with the library's own controls, which Phase 23 tests already cover. The draft records
   the library item id once; losing a race archives the extra item.

## Consequences

- No paid transcription is wired; if YouTube makes no captions (some languages, music-heavy videos) the teacher uploads
  a file.
- Long lectures (over roughly two hours of speech) are summarised from their first part only, and say so.
- Source numbers are checked to exist, not that the sentence is faithful to them; the teacher's review and the visible
  citations are the check for that.
