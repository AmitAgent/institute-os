# ADR-0022: PDF receipts, made on demand

**Status:** Accepted (Phase 18, checkpoint 18A.2). Builds on ADR-0021 (receipt records).
**Date:** 2026-12-11

## Context

Staff need to hand a family a receipt they can print or forward (README §10.6). Names may be in Hindi. The app runs on
Hostinger managed Node.js (README §36.2): a 120-second request limit, no workers, no Docker, and modest memory. There
is no object storage yet. The receipt design and the Hindi font are still to be agreed (README §40.2, discovery 00B).

## Decision

1. **Library: `pdfkit` 0.21.0** (MIT, pinned exactly), the only new runtime dependency. It is pure JavaScript (no
   browser, no native code) and shapes Devanagari correctly through its maintained `fontkit` 3. Spike results on
   2026-12-11, Node 26:
   - `pdf-lib` 1.17.1 with `@pdf-lib/fontkit` was **rejected**: it crashes on Devanagari text
     (`regeneratorRuntime is not defined`), and it was last released in 2021.
   - `pdfkit` rendered conjuncts and vowel signs correctly (क्ष, द्वि, त्रि, श्री, कृ, र्ष, ज्ञ), checked by eye on a
     rendered page.
   - A full receipt takes about 80 ms including the first font load, is about 13–16 KB, and is byte-for-byte the same
     for the same inputs.
   - Headless Chrome and React-PDF were not tried: both are much heavier for a one-page receipt.
2. **Fonts: Noto Sans (Latin, regular and bold) and Noto Sans Devanagari (regular and bold)**, SIL Open Font License,
   committed as WOFF files in `assets/fonts/` with `OFL.txt` (about 170 KB in all), copied from the `@fontsource`
   packages 5.3.x. Text is split into runs: Devanagari, its joiners and the ₹ sign use the Devanagari font (the Latin
   subset has no ₹); everything else uses Noto Sans. Single lines are placed run by run on a shared baseline; long
   text wraps.
3. **On demand, nothing stored.** `GET /admin/fees/payments/{paymentId}/receipt` builds the PDF from the stored receipt
   (`getReceipt`) and the institute's stored name and address, then streams it back with `Cache-Control: private,
no-store` as an attachment. No file is written and nothing is cached. When object storage arrives, nothing needs
   to change: the stored rows remain the source of truth.
4. **Access and audit.** The route needs `fees.read` (`requireApiPermission`), and the receipt must be in the
   person's branches and institute; otherwise 404. Every successful download writes an audit row
   (`receipt.downloaded`, with the receipt number and issued or void status) **before** the bytes are sent; if the
   audit write fails, nothing is sent. A refused request writes no row.
5. **Look (default until 00B).** A5 portrait, in English: institute name and address, then receipt number, dates,
   student, branch and program, method, reference, collector, one row per invoice paid (reversed rows marked), and
   totals received, applied and not yet applied. A void receipt carries a red "VOID: this payment was reversed"
   notice. No logo yet.
6. `pdfkit` is listed in `serverExternalPackages`: it reads its own font metrics from `node_modules` at run time.
   `receipt-pdf.ts` is server-only. It is imported directly by the route, never through the finance index; a unit test
   checks this.

## Consequences

- One more dependency to keep patched. `npm audit` showed nothing new from it.
- The receipt says when it was printed. Reprints after a later allocation show the newer lines.
- A Hindi-language template, a logo and a guardian download (Phase 19) can reuse `receiptDocument` and
  `renderReceiptPdf`.
