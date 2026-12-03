# Phase 01: GitHub repository and local development

**Branch:** `phase/01-project-foundation`  
**Status:** [ ] Not started  [x] In progress  [ ] Complete (pending push and green CI)  
**Depends on:** Phase 00 recommended, not required.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** Docs only. No application.

## Goal and user value
A private repository where a Next.js TypeScript app runs locally and CI passes, so every later phase starts from a working base.

## Included scope
- Private GitHub repository, branch protection for `main` where practical.
- Next.js (App Router) + TypeScript app, package scripts for dev, build, lint, format, typecheck, test.
- Formatting and linting, `.gitignore`, `.env.example`, `CONTRIBUTING.md`, pull request and issue templates.
- GitHub Actions: install, lint, type-check, test, build.
- `docs/implementation/STATUS.md` created from the template in this repo.
- ADR for repository layout (README §46 single project vs §32.3 `apps/` + `packages/`; recommendation: single project) and note the ORM and auth shortlist.

## Excluded scope
- Database, authentication, UI components, any feature code.
- Deployment to Hostinger.

## Specification references
README §32.1-32.3, §37, §38.1-38.2, §46-48, ADR-009

## Database changes
- None.

## Modules and files expected to change
- Root config files, `src/` skeleton (create folders only when used), `.github/workflows/ci.yml`, `docs/decisions/`

## Security and tenant isolation
- No secrets in the repo. `.env.example` has placeholders only.
- Pin the Node version. Enable dependency and secret scanning if available.

## Test plan
- CI passes on the empty starter app.
- One smoke test runs in CI.
- A fresh clone runs with documented commands.

## Acceptance criteria
- [ ] Repository is private and `.env` files are ignored.
- [ ] `npm run lint`, `typecheck`, `test`, `build` pass locally and in CI.
- [ ] Layout ADR recorded; README run instructions are correct.
- [ ] Common checks pass (README §38.4): lint, type-check, tests, build, clean-database migration, mobile and desktop check, no secrets or real data, docs and STATUS updated, diff reviewed, pushed.

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
None. GitHub and Actions free tiers are enough to start.

## Git
`chore: establish project foundation` on `phase/01-project-foundation`

## Questions and blockers
- Repository layout choice. ORM choice (Prisma baseline; Drizzle only after a spike).

## Handoff to the next phase
Record the layout decision. Phase 02 builds on the app shell.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
