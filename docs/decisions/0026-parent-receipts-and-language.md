# ADR-0026: Parent receipts, mobile layout and the language plan

**Status:** Accepted (Phase 19, checkpoint 19B). Builds on ADR-0022 (receipt PDF) and ADR-0025 (child access layer).
**Date:** 2026-12-11

## Context

Parents should be able to download their child's receipts. Most parents will use a phone, and many names and much
of the wording an institute wants are in Hindi. The app has one English `messages` object and no translation system.

## Decision

1. **Receipts through the access layer.** `listMyChildReceipts` lists payments on the child's _visible_ enrollments,
   only when the link allows "fees"; void receipts are listed and marked. The download (`downloadMyChildReceipt`,
   route `/parent/children/{studentId}/receipts/{paymentId}`) is allowed only for a payment in that list, and
   anything else gets the same 404. It then builds the same PDF as staff get and writes a `receipt.downloaded`
   audit row, with the guardian's account as actor and `portal: "parent"`, before the file is sent.
   - The finance loader with no check of its own (`loadReceiptAfterAccessCheck`) may be called only by the
     finance module and this download. A unit test enforces both the callers and the order: list first, then
     load.
2. **Staff control.** The student page shows whether parents see each enrollment and has a "Hide from parents" or
   "Show to parents" button (`enrollments.manage`, audited).
3. **Mobile-first parent pages.** Everything is in one column. Invoices and receipts are cards, not wide tables, and
   tap targets are at least 44 px. Long names wrap (`.text-wrap-name`).
4. **Hindi-ready now, Hindi wording later.**
   - The font stack names the Devanagari fonts phones and computers already have (Noto Sans Devanagari, Nirmala UI,
     Kohinoor Devanagari), so no web font is downloaded.
   - Hindi text gets a taller line height: `<html lang>` already follows the institute's default language.
   - The PDF already prints Hindi (ADR-0022).
   - **Hindi interface wording waits for Sir** (phase brief: "Language and wording with Sir"). When it comes, the
     pattern is a small message bundle for the parent portal only: `messages.parentPortal` becomes
     `{ en: {...}, hi: {...} }` with the same keys, chosen per request from the institute's `defaultLanguage` (and
     later a guardian's own preference). A unit test will check that both languages have the same keys. No
     translation library: the portal has about 40 strings.

## Consequences

- Parent pages are ready for Hindi names today. Switching the interface to Hindi is a wording task plus a small,
  contained code change.
- **A manual check on a real phone has not been done.** It is recorded as outstanding in STATUS and the phase brief.
