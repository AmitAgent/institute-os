# Incident response

Decision: ADR-0063 (with ADR-0061 for backups). Short on purpose: in an incident, people read the first lines only.

## Who is called

| Role                                          | Who                   | How                        |
| --------------------------------------------- | --------------------- | -------------------------- |
| Incident lead (technical)                     | Institute OS provider | phone first, then WhatsApp |
| Institute decision maker                      | Institute owner (Sir) | phone                      |
| Hosting, database, WhatsApp, payment provider | provider calls them   | provider's accounts        |

Fill the names and numbers in the institute's printed copy of this page, not in Git.

## Recording an incident

Open an entry in `docs/operations/incidents/YYYY-MM-DD-short-name.md` (private repository only, or the provider's
private notes) with: when it started and was noticed, what people saw, what was done and when, who was told, what
data was involved (kinds and counts, never the data itself), when it ended, and what changes so it does not happen
again. Keep it factual; no blame.

## Telling families

- Only the owner decides what families are told, and when; the provider drafts the text.
- Say what happened, what information was involved, what the institute is doing, and what families should do (if
  anything). Plain Hindi and English. No technical words.
- A personal data breach is reported as the law requires (DPDP Act 2023: to the Data Protection Board and the
  affected people). The owner takes legal advice; the provider supplies the facts.

## First hour: data leak (or suspected leak)

1. Provider: stop the leak first — revoke the leaked key or session, block the route or switch the feature off
   (Features page), rotate secrets (`docs/operations/backup-and-restore.md`, rotation steps).
2. Keep evidence: copy the relevant server and audit logs before anything rotates them.
3. Work out the scope from the audit log: which institute, which records, which period, by whom.
4. Call the owner with the facts known so far. Do not guess numbers.
5. Record the incident (above). Decide with the owner on telling families and the authorities.

## First hour: lost or unreachable database

1. Check whether the database is down or only unreachable (`/api/health` with the bearer says `database_unreachable`).
2. If the server or disk is lost: put up a short notice (the app shows a generic error by itself), then restore the
   newest good backup into a new database with `scripts/restore-drill.sh` steps, but keep the restored copy.
3. Point the app at it, run `npm run ops:check`, and check the newest audit entries and fee receipts against paper.
4. Tell the owner what period may be missing (between the backup and the loss) so the office can re-enter receipts.

## First hour: provider outage (WhatsApp, email, payment gateway, AI)

1. Nothing is lost: messages wait in the queue and retry (ADR-0032); AI features stop and manual work continues.
2. Tell the office to give receipts on paper or by hand if WhatsApp is down for long; online payments show as
   pending until the gateway confirms.
3. Watch `ops:check`; when the provider is back, the queue drains by itself. Failed messages can be resent from
   Messages → history.

## After any incident

Within a week: write what changes (a test, an alert, a runbook line) and do it.
