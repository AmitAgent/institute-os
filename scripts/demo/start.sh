#!/bin/sh
# Starts the demo:  scripts/demo/start.sh     Stop it with Ctrl+C.
# App http://localhost:3100, its own database (institute_os_demo) and a file store on this Mac only.
cd "$(dirname "$0")/../.." || exit 1
eval "$(npx tsx -e 'import {DEMO_ENV,DEMO_TODAY} from "./scripts/demo/env"; for (const [k,v] of Object.entries(DEMO_ENV)) console.log(`export ${k}="${v}"`); const now=new Date(); const ist=new Date(now.getTime()+19800000).toISOString().slice(11,19); console.log(`export DEMO_CLOCK_SHIFT_MS=${Date.parse(`${DEMO_TODAY}T${ist}+05:30`)-Math.floor(now.getTime()/1000)*1000}`)')"
# live.sh gives the public address and its own secrets here.
[ -n "$DEMO_LIVE_ENV" ] && . "$DEMO_LIVE_ENV"
docker exec institute-os-db-1 psql -q -U institute -d institute_os_demo -c "update demo_clock.state set shift = make_interval(secs => $DEMO_CLOCK_SHIFT_MS / 1000.0)" || exit 1
node scripts/demo/files-server.cjs "$HOME/institute-os-demo-files" 3199 &
FILES=$!
trap 'kill $FILES 2>/dev/null' EXIT INT TERM
# The app runs from its own copy, which has no .env.local, so the real keys cannot be loaded by the demo.
APP="$HOME/institute-os-demo-app"
cd "$APP" || exit 1
[ -f .next/BUILD_ID ] || npx next build || exit 1
NODE_OPTIONS="--require $APP/scripts/demo/clock.cjs" node node_modules/next/dist/bin/next start -p 3100 -H 127.0.0.1
