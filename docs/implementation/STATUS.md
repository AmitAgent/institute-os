# Implementation status

Update this file at the end of every working session.

```text
Current phase: 18 - Receipts and finance reports: IN PROGRESS (18A.1, 18A.2 done). Phases 16 and 17 DONE (PRs #38, #39 open).
Current branch: phase/18a2-receipt-pdf, stacked on phase/18a-receipts (#40) -> phase/17-payments (#39) ->
  phase/16b-invoice-screens (#38). Merge #38, #39, #40, then this one (retarget each to main if GitHub does not).
Roadmap: docs/implementation/EXECUTION_CHECKPOINTS.md has the checkpoint plan for ALL remaining phases and the session start and
  end procedure. Follow its "Ending a session" steps every time.
Completed in 18A.1 (ADR-0021): receipts (one per payment, RCPT-000001 per institute) and receipt_lines (one per
  allocation), frozen, enforced by deferred triggers, backfilled; issued inside the payment and allocation transactions.
Completed in 18A.2 (ADR-0022, docs/development/finance.md): pdfkit 0.21.0 (pdf-lib rejected: crashes on Devanagari) with
  Noto Sans + Noto Sans Devanagari committed in assets/fonts (OFL); src/modules/finance/receipt-pdf.ts (server-only:
  receiptDocument pure, renderReceiptPdf, downloadReceipt audits every download before returning bytes); route
  GET /admin/fees/payments/{id}/receipt (fees.read, branch-scoped, private no-store attachment, 404 otherwise);
  receipt section with number, void notice and download link on the payment page. Nothing stored.
Commands/tests run and results (this session, Node 26.12 locally (engines say 22), PostgreSQL 16 in docker): format:check
  clean; lint clean (0 warnings); typecheck clean; npm test 536 passed; npm run test:db 500 passed (19 files);
  drizzle-kit check fine; npm run build compiled. Smoke on a scratch database with next start: signed out 307 to sign-in,
  owner download 200 (application/pdf, attachment RCPT-000001.pdf, private no-store, nosniff, %PDF-), unknown and
  malformed ids 404, payment page shows number and download link, exactly one receipt.downloaded audit row. Rendered
  receipts (Hindi student and program names, void notice, reversed line) checked by eye.
Known bugs or incomplete work: receipt look, number format, one-or-two receipts across programs and Hindi template still
  to confirm with the institute (00B); no logo on the PDF. Manual mobile check of Phase 16-18 screens outstanding.
Database migration status: 0000 to 0023 (18A.2 adds none).
Security/tenant-isolation checks: receipt download needs fees.read in the person's branches and institute; refused and
  unknown requests write no audit row; PDF built only from stored rows; no amounts logged (audit log only).
Next smallest task: 18B (finance reports: daily and monthly collections, outstanding by branch and program, method
  breakdown; Phase 18 close-out).
Do not do yet: approvals (Phase 27), WhatsApp delivery (Phase 25), parent download (Phase 19).
```

## Phase log

| Phase | Status             | Commit           | Date       | Notes                                                                               |
| ----- | ------------------ | ---------------- | ---------- | ----------------------------------------------------------------------------------- |
| 00    | Not started        |                  |            |                                                                                     |
| 01    | Complete           | PR #2, #3        | 2026-12-03 | Single project layout (ADR-0001), npm, Node 22. CI green, merged to main            |
| 02    | Complete (merged)  | PR #4            | 2026-12-03 | Dev role switch is temporary until Phase 06. Manual UI checks outstanding           |
| 03    | Complete           | PR #5            | 2026-12-03 | Drizzle chosen over Prisma (ADR-0002). Baseline migration only                      |
| 04    | Complete (merged)  | PR #7            | 2026-12-03 | Host-based tenancy (ADR-0003), pilot tenant seeded, branded shell                   |
| 05    | Complete (merged)  | PR #8            | 2026-12-03 | Better Auth + Drizzle (ADR-0004), no self sign-up, global users                     |
| 06    | Complete (merged)  | PR #9            | 2026-12-03 | Memberships, roles, permissions, audit log (ADR-0005). Dev role switch removed      |
| 07    | Complete (merged)  | PR #10           | 2026-12-04 | Branches, programs, branch scope (ADR-0006). Pilot arrangement is seed data only    |
| 08    | Complete (merged)  | PR #11           | 2026-12-04 | Configurable public website, everything closed by default (ADR-0007)                |
| 09    | Complete (merged)  | PR #12           | 2026-12-05 | Public enquiry and staff list, rate limits without Redis (ADR-0008)                 |
| 10    | Complete (merged)  | PR #14           | 2026-12-05 | Students, guardians, verified links (ADR-0009). Access = verified and not revoked   |
| 11    | Complete (merged)  | PR #15           | 2026-12-06 | Applications, duplicate review, admission numbers, enrollments (ADR-0010)           |
| 12    | Complete (merged)  | PR #17           | 2026-12-06 | Structure and seed (ADR-0011); screens, placement, copy sections (ADR-0012)         |
| 13    | Complete (merged)  | PR #18 to #27    | 2026-12-10 | Coaching courses, batches (ADR-0013); batch assignments, seats, screens (ADR-0014)  |
| 14    | Complete (merged)  | PR #28, #30, #31 | 2026-12-10 | Staff records (ADR-0015); assignments, canTeachGroup (ADR-0016); assignment screens |
| 15    | Complete (merged)  | PR #34           | 2026-12-10 | Money, fee heads and structures, fee accounts (ADR-0017). Demo amounts until 00B    |
| 16    | Complete (PR open) | PR #37, #38      | 2026-12-11 | Invoices, balance (ADR-0018); cancellation by reversal, revisions, screens (0019)   |
| 17    | Complete (PR open) | next PR          | 2026-12-11 | Payments, allocations, reversals, screens (ADR-0020). Split across accounts default |
