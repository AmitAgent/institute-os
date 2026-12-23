# ADR-0080: Digital certificates and student ID cards

- **Status:** Accepted
- **Date:** 2026-12-23
- **Builds on:** ADR-0003 (tenant from the host), ADR-0022 (PDFs with pdfkit), ADR-0026 (parent downloads)

## Decision

1. **Tables (migration 0084).** `certificates` (student, enrollment, kind bonafide / participation / achievement /
   course_completion, title ≤120, body ≤800, issued on, serial, verification code, who issued, revocation with reason
   and who), `student_id_cards` (student, active enrollment, card number, valid until, code, status active / replaced /
   revoked with the reason, who issued) and `document_serials` (institute, kind, year, last number).
2. **Gapless serials.** `CERT-<year>-<nnnn>` and `ID-<year>-<nnnn>` per institute, taken with
   `INSERT … ON CONFLICT DO UPDATE … RETURNING` inside the issuing transaction, so concurrent issues never share or skip
   a number; validation happens before the transaction, so a refused issue uses none.
3. **Never edited, never deleted.** Triggers allow a certificate only to be revoked once, and a card only to end once
   (replaced or revoked). Issuing a card marks the active one replaced (unique index: one active card per student).
4. **Wording.** A certificate says what the student did: the Phase 73 wording check refuses ranks, comparisons and
   labels; the starting text has "…" where the issuer must write, and an unfilled "…" is refused.
5. **Verification.** A 10-character code from a 32-symbol alphabet without look-alikes (about 50 bits). The public
   page `/verify` finds it only within the institute that owns the host and shows the institute, document kind,
   title, the student's initials, dates and whether it is valid (not revoked or replaced, and for a card, not
   expired). No name, admission number, class or contact.
6. **PDFs** are drawn on demand (certificate A4 landscape; card ID-1 size) with the serial or card number and the
   code, and "REVOKED" / "NOT VALID" across an ended one. Cards print the institute's contact phone, never a
   guardian's. Staff and family downloads are audited.
7. **Who.** `certificates.manage` (owner, principal, branch coordinator, admission assistant) for students with an
   enrollment in their branches. Guardians with a verified, active link download their own child's valid certificates
   and current card. Switch `students.certificates`, off by default.

## Release gate

- [x] Gapless serials; refused issues use none; forbidden roles and another branch; frozen documents; replaced card
      not valid; verification shows initials only and is per institute; families see only their own child's valid
      documents (`tests/integration/phase75.test.ts`).
- [ ] Printed card and certificate checked on paper at the institute; wording of the starting texts agreed.

## Rollback

`drizzle/down/0084_certificates.down.sql`.
