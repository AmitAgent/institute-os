# ADR-0101: AI CarryON makes institute promo Shorts, and nothing else

- **Status:** Accepted
- **Date:** 2026-12-27
- **Phase:** 92
- **Amends:** ADR-0036 (boundary, visibility), ADR-0037 (scopes), ADR-0038 and ADR-0039 (projects and uploads are now
  internal records of a promo Short), ADR-0044 (what the worker renders), ADR-0045 (what is made on a schedule)
- **Retires:** ADR-0040 (thumbnails), ADR-0041 (live classes), ADR-0042 and ADR-0046 (live chat), ADR-0043 (transcripts,
  notes, quizzes)

## Context

CarryON grew into a YouTube studio: live classes, chat replies, long videos, transcripts, lecture clips. The owner wants
one thing from it: short promotional videos of the institute, made regularly, approved by a person.

## Decision

### 1. What goes

1. Live classes, live chat, long-video upload, content project screens, thumbnails, transcripts and learning drafts,
   lecture recordings and clips, and the topic-based weekly AutoPilot are removed: screens, server actions, services,
   YouTube API calls and cron work.
2. AutoPilot goes as a whole, not only its long-form option. Its Shorts were scripts for a teacher to record and upload
   through screens that no longer exist. Its ideas stay: a schedule, a lease per run, an acting owner, approval first.
3. **Tables stay** (migrations are append-only) and become **read-only in the database** (trigger). Work still in
   progress is closed by the migration: AutoPilot is switched off, chat sessions stopped, unfinished uploads and renders
   cancelled. Live classes already scheduled on YouTube are **not** touched: the owner manages them in YouTube Studio.
4. **One thing keeps running:** chat messages were promised to be deleted after 7 days (ADR-0042). The cron keeps that
   sweep, so removing the feature does not turn it into permanent storage of viewers' names and words.
5. "Earlier CarryON work" (`/admin/carryon/archive`) lists what is kept, links to the stored files, and downloads all of
   it as a ZIP of CSV files. `institute:export` still has everything; it now also takes rendered clips, which it missed.
6. Publishing access asks Google only for `youtube.upload`. `youtube.force-ssl` was needed for live and captions.

### 2. Promo Shorts

7. **One switch**, `carryon.promo_shorts` on the Features page (ADR-0063), off by default, also shown on the Promo Shorts
   page. Off: nothing is made and every change is refused; what was made stays.
8. **Schedule:** daily, or weekly on one day, at a time in the institute's time zone; language Hindi, English or Hinglish
   (Hindi in Latin letters). At that time a draft is made, for the owner to look at. One per date (unique index). A slot
   that passed before the settings were saved is not made late. Nothing new is made while 3 drafts wait for a decision.
9. **Sources, and who may read them.** CarryON still cannot read an ERP table. A new ERP-side module,
   `src/modules/promo-sources`, hands it plain facts:
   - branding: name, logo, colours, and phone and city when the institute approved them for the website;
   - programs listed on the public website;
   - admission openings the owner adds: a listed program at a listed branch, optionally a batch, with dates;
   - fee highlights the owner writes **and** marks public. Fee tables are never read;
   - the owner's photos (JPEG, camera data removed on the server);
   - toppers the owner adds: a student and one line about the result.
10. **Children.** A new flag on the student–guardian link, "agrees to the child's name, photo and result in promotional
    videos", off by default and separate from the messages flag. A student counts as agreed only while a **verified, not
    revoked** link has it.
    - A topper is used only while agreed.
    - Each photo is declared at upload: no recognisable child in it, or the children in it are named. A photo with
      children is used only while **every** one of them is agreed.
    - Any text naming another student is refused (the rule of ADR-0053).
    - It is checked when a draft is made, when the worker takes the job, and again at approval, upload and download.
      Withdrawing blocks an approved Short, and the page tells the owner when one is already on YouTube: CarryON cannot
      delete it there.
11. **The AI never sees a student.** It gets public facts only. The topper scene and the closing card are made by the
    server. The call goes through `runAiText`, so the institute's budget is the hard limit. An answer is refused if it
    has a number that is not in the facts, or a claim like "100% guarantee" or "No. 1".
12. **Video:** 15 to 30 seconds, 1080 x 1920: photos with slow zoom, large on-screen text, captions with the script, logo,
    brand colours and music. **No spoken voice.** Photos missing: brand-colour cards.
13. **Music** is one track made by `scripts/make-promo-music.ts` from calculated tones. No recording, sample or tune of
    anyone else is in it, so there is no licence to keep.
14. **Worker:** the same process, lease and token as ADR-0044; it now renders storyboards only. It refuses to finish
    without text burned in, so its ffmpeg must have libass.
15. **Approval first.** Every text edit makes a new version and a new render. The owner approves exactly the version whose
    video they saw. Only an approved Short can be downloaded (MP4, for WhatsApp and Instagram) or uploaded.
16. **Visibility:** private, unlisted or **public**, chosen by the owner for each upload. Public needs a second tick and
    is allowed by the database only for rendered Shorts. The scheduler never uploads. (Google stopped locking uploads
    from unaudited API projects to private on 2 November 2026.)

## Consequences

- An institute that uses live classes or lecture notes loses them on this release. Tell them first.
- The institute answers for the consent it records and for who is in a photo. Software cannot see faces it was not told
  about.
- A worker host is needed (`docs/operations/promo-shorts-worker.md`). Without one, drafts wait and the page says so.
- Bringing back anything retired needs a new ADR and a migration that lifts the read-only trigger.
