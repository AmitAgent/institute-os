# The demo institute

`scripts/demo/` makes a school full of invented people in its own database (`institute_os_demo`), and can show it on a
temporary public link. It runs on a Mac with the Docker database from `docker-compose.yml`. No real key, message or
payment is ever used: `scripts/demo/env.ts` sets every provider to its test version.

| Command                       | What it does                                                                                |
| ----------------------------- | ------------------------------------------------------------------------------------------- |
| `scripts/demo/build.sh`       | **Drops and remakes** the demo database, fills it and saves a copy. About 3 minutes.        |
| `scripts/demo/start.sh`       | Runs the demo on `http://localhost:3100`.                                                   |
| `scripts/demo/live.sh start`  | Refreshes the demo (below), then opens a public link for up to 5 days. Needs `cloudflared`. |
| `scripts/demo/live.sh status` | Shows the link and when it closes.                                                          |
| `scripts/demo/live.sh stop`   | Closes the link.                                                                            |
| `scripts/demo/refresh.sh`     | Only the refresh. The demo must be stopped.                                                 |

## The refresh

The demo runs from its own copy of the project, `~/institute-os-demo-app`, which has no `.env.local`, so real keys cannot
be loaded by it. `live.sh start` brings that copy up to date before anything is public:

1. Copies the project, without `.git`, `.env*`, `node_modules` and `.next`. Files removed from the project are removed
   from the copy too. It copies the folder as it is now, also work that is not committed.
2. Runs `npm ci` if `package-lock.json` changed.
3. Builds if the source commit (or uncommitted work) changed.
4. Applies new migrations to `institute_os_demo`. Any other database is refused (`only-demo.ts`, `migrate-demo.ts`).
   The demo's data stays as it is; only `build.sh` makes it again.

If a step fails, the demo is not started and the next run does that step again.

## Keep in mind

- The live password and secrets are made on this Mac in `~/institute-os-demo-live/`. They are never in git.
- `Demo@12345` in `env.ts` is only for the demo on your own Mac. `live.sh` replaces it with a random password.
- The seeds (`01-base.ts` to `07-office.ts`) use the app's own services, so `npm run typecheck` tells you when a service
  they need has changed.
- Promo Shorts made by the seeds wait for a video: the demo starts no video worker.
