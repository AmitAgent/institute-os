# Contributing

Institute OS is built one small phase at a time. The rules below keep `main` working.

## Setup

1. Install Node.js 22 (see `.nvmrc`).
2. `npm ci`
3. Copy `.env.example` to `.env.local` (Phase 01 needs no values).
4. `npm run dev` and open http://localhost:3000

## Checks before every commit

```bash
npm run format:check
npm run lint
npm run typecheck
npm test
npm run build
```

Use `npm run format` to fix formatting.

## Workflow

- One phase equals one branch: `phase/NN-short-name`. Use `fix/...` for bug fixes.
- Read the phase brief in `docs/phases/` first. Do not build later-phase features.
- Open a pull request, even when working alone. Fill in the checklist.
- Keep `main` deployable. Never push broken code to claim a phase is done.
- Commit messages: `type: short summary`, for example `feat: add branch settings`.
- At the end of each session, update `docs/implementation/STATUS.md` and follow `docs/implementation/EXECUTION_CHECKPOINTS.md` ("Ending a session").

## Security rules

- Never commit secrets, `.env` files (except `.env.example`) or real student, guardian or finance data.
- Use placeholders in `.env.example`.
- Record significant technical decisions as ADRs in `docs/decisions/`.
