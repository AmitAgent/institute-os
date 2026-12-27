#!/bin/sh
# Puts the demo on a temporary public link for up to 5 days:  scripts/demo/live.sh start | stop | status
# Everything runs on this Mac, which must stay on and online. Only the demo is reachable, through public-gate.cjs.
cd "$(dirname "$0")/../.." || exit 1
D="$HOME/institute-os-demo-live"; umask 077; mkdir -p "$D"
tree() { for c in $(pgrep -P "$1"); do tree "$c"; done; echo "$1"; }
stop() { for f in "$D"/*.pid; do [ -f "$f" ] || continue; P=$(cat "$f"); case "$(ps -o command= -p "$P" 2>/dev/null)" in *public-gate*|*cloudflared*|*start.sh*|*caffeinate*|*"live.sh watch"*) [ "$P" = "$$" ] || kill $(tree "$P") 2>/dev/null;; esac; rm -f "$f"; done; rm -f "$D/url"; }
case "$1" in
stop) stop; echo "The public link is closed.";;
status) [ -f "$D/url" ] && { cat "$D/url"; curl -s -o /dev/null -m 20 -w "answers %{http_code}\n" "$(cat "$D/url")/sign-in"; echo "closes by itself: $(date -r "$(cat "$D/until")")"; } || echo "Not live.";;
watch) while [ "$(date +%s)" -lt "$(cat "$D/until")" ]; do sleep 60; done; rm -f "$D/watch.pid"; stop;;
start)
  lsof -nP -iTCP:3100 -iTCP:3101 -iTCP:3199 -sTCP:LISTEN >/dev/null && { echo "The demo is already running. Stop it first."; exit 1; }
  # Brings the app's copy and the demo database up to this folder's code. Nothing is public yet if it fails.
  scripts/demo/refresh.sh || { echo "The demo was not started."; exit 1; }
  [ -f "$D/secrets" ] || node -e 'const c=require("node:crypto");const a="abcdefghjkmnpqrstuvwxyz23456789";const g=()=>Array.from({length:4},()=>a[c.randomInt(a.length)]).join("");const k=(n)=>c.randomBytes(n).toString("base64url");console.log(`export LIVE_PASSWORD="Demo-${g()}-${g()}-${g()}"\nexport AUTH_SECRET="${k(36)}"\nexport CRON_SECRET="${k(36)}"`)' > "$D/secrets"
  . "$D/secrets"
  nohup node scripts/demo/public-gate.cjs > "$D/gate.log" 2>&1 & echo $! > "$D/gate.pid"
  nohup cloudflared tunnel --config /dev/null --no-autoupdate --protocol http2 --url http://127.0.0.1:3101 > "$D/tunnel.log" 2>&1 & echo $! > "$D/tunnel.pid"
  for i in $(seq 40); do URL=$(grep -aoE 'https://[a-z0-9-]+\.trycloudflare\.com' "$D/tunnel.log" | grep -v '//api\.' | head -1); [ -n "$URL" ] && break; sleep 1; done
  [ -n "$URL" ] || { tail -5 "$D/tunnel.log"; stop; exit 1; }
  LIVE_HOST="${URL#https://}" npx tsx scripts/demo/live-setup.ts || { stop; exit 1; }
  { cat "$D/secrets"; echo "export AUTH_BASE_URL=\"$URL\""; } > "$D/app.env"
  nohup env -i HOME="$HOME" PATH="$PATH" USER="$USER" LANG=en_US.UTF-8 DEMO_LIVE_ENV="$D/app.env" caffeinate -i scripts/demo/start.sh > "$D/app.log" 2>&1 & echo $! > "$D/app.pid"
  echo $(($(date +%s) + 432000)) > "$D/until"; echo "$URL" > "$D/url"
  nohup "$0" watch >/dev/null 2>&1 & echo $! > "$D/watch.pid"
  for i in $(seq 40); do curl -s -o /dev/null http://127.0.0.1:3100/sign-in && break; sleep 1; done
  echo "Live: $URL"; echo "Password for every demo login: $LIVE_PASSWORD";;
*) echo "Use: scripts/demo/live.sh start | stop | status";;
esac
