# ADR-0030: Private file storage, homework and learning resources

**Status:** Accepted (Phase 23, 2026-12-12)
**Context:** Phase 23 brief; README §17, §30, §31. No storage account exists yet; files may be worksheets and notes
about children's classes, so nothing may ever be public.

## Decisions

### Storage (23A.1, migration 0032)

- **Interface** `src/integrations/storage` (`StorageAdapter`: put, signed download link, delete) with two adapters:
  - `S3Storage`: any S3-compatible PRIVATE bucket (Cloudflare R2 is the suggested free-tier choice; check current
    terms before creating it). Path-style requests over `fetch` with SigV4 **presigned** URLs.
  - `MockStorage`: in memory, for development and tests. Its signed links point at `/api/storage/mock` and carry an
    HMAC of key, expiry, name and type, so they expire and cannot be forged like real ones. Files vanish on restart.
- **No new dependency.** Presigning is the only S3 feature needed, so it is written on `node:crypto`
  (`sigv4.ts`, ~90 lines) and checked against the worked example in the AWS S3 documentation. The AWS SDK would add
  megabytes of dependencies for this. If multipart uploads or other S3 features are ever needed, revisit.
- **Configuration:** `STORAGE_DRIVER=mock|s3` and `S3_ENDPOINT`, `S3_REGION` (default `auto`), `S3_BUCKET`,
  `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`. Staging and production refuse the mock; `s3` needs every setting. Values
  are never printed.
- **Keys:** `tenants/<tenant_id>/<purpose>/<yyyy>/<mm>/<random uuid>.<ext>`. Never the original name. The database
  checks the prefix (`stored_files_key_in_tenant`) and the code checks it again before signing.
- **Validation:** the type is decided from the first bytes (PDF, PNG, JPEG, WebP; Word, Excel and PowerPoint are ZIP
  containers and also need their extension), at most 10 MB, and the download name is made safe (no folders, odd
  characters or quotes, at most 100 characters). **Virus scanning is not done** (recorded risk).
- **Signed links last 5 minutes** and are issued only by `signedFileLink`, which the CALLER uses after its own
  permission check; every link issued writes a `file.downloaded` audit row.
- `stored_files` (key, purpose, safe name, type, size, SHA-256, uploader) never changes and is never deleted.
- **Uploads pass through the server** (server action, body limit raised to 11 MB) so the bytes can be checked before
  storage. Direct browser-to-bucket uploads would skip that check.

### Homework and resources (23A.2, migration 0033)

- **One table, `learning_items`, with `kind` = homework or resource.** The brief lists `homework` and
  `learning_resources`; they differ only in that homework may have a due date and a resource must have a file
  (`learning_items_shape`), so one table halves the code and the tests. `resource_assignments` holds the audience:
  one section or one batch per row, all in the item's own branch-program (composite keys, plus a trigger for batches).
- **States:** draft → published → archived (or draft → archived), never back; never deleted. Publishing needs at
  least one assignment. A published item's content and audience are frozen (triggers); to change it, archive it and
  publish a new one.
- **Permissions:** `homework.read` opens the section; `homework.manage` (teacher) writes items for the classes and
  batches the person TEACHES today (`canTeachGroup`, class or subject teacher); `homework.review` (principal,
  coordinator) writes for and archives any item in their branches. Creator or reviewer publishes and archives. Staff
  read their own items, their groups' items, and (reviewers) their branches'. Existing institutes get the keys only
  on the owner role (add-only sync); add them to the others with `npm run access`.
- **Guardians** see PUBLISHED items assigned to a section or batch of a child reached through a verified, active link
  that allows **homework** (not notices), a visible active enrollment, a current placement or open batch assignment.
  This reuses the notice resolver (`guardianAudienceFacts`, now with an access area and an optional child), once per
  child so the portal can name the child.
- **Downloads** (staff and guardians) check the same rules first, then issue a five-minute signed link (audited).
- If storing the item fails after the file was put in storage, the object stays in the bucket unreferenced (a
  clean-up job is not built).

### Screens (23B.1, 23B.2)

- Staff: `/admin/homework` (list), `/admin/homework/new` (type, title, text, due date, subject, classes or batches as
  checkboxes, file, publish now), `/admin/homework/{id}` (publish, archive, open the file). Parents:
  `/parent/homework`, each item naming the child it is for. File links go through `/admin/homework/{id}/file` and
  `/parent/homework/{id}/file`, which check the rules and redirect (303) to the signed link; any other id is 404.

## Not decided (recorded gaps)

- A student portal: the brief's done-when names students, but no phase builds a student login. The service layer is
  ready for one (it works from section and batch membership).

- The storage account (until then: mock only, which loses files on restart).
- Virus scanning.
