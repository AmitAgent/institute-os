#!/bin/sh
# Brings the demo app's own copy (~/institute-os-demo-app) up to the code in this folder. live.sh start runs it.
#   1. copies the files, never .git, secrets (.env*), node_modules or .next
#   2. npm ci, only when package-lock.json changed
#   3. next build, only when the source changed
#   4. migrates institute_os_demo, and refuses any other database (migrate-demo.ts)
# Everything stops at the first problem; the next run does the unfinished step again.
set -e
cd "$(dirname "$0")/../.."
SRC=$(pwd -P)
APP="$HOME/institute-os-demo-app"
stop() { echo "Refresh stopped: $1"; exit 1; }

TOP=$(git rev-parse --show-toplevel 2>/dev/null) && [ "$TOP" = "$SRC" ] || stop "run it from the project folder, not from the demo's copy."
if [ -e "$APP" ]; then
  APP=$(cd "$APP" && pwd -P)
  [ "$APP" != "$SRC" ] || stop "the demo's copy is this folder."
  # rsync removes files that are gone from the project, so be sure this is the copy and not someone's work.
  [ ! -e "$APP/.git" ] || stop "$APP is a git folder, not the demo's copy."
  [ -z "$(ls -A "$APP")" ] || cmp -s "$APP/.nvmrc" .nvmrc || stop "$APP does not look like the demo's copy."
fi
if [ -n "$(lsof -tiTCP:3100 -sTCP:LISTEN 2>/dev/null)" ]; then stop "the demo is running. Stop it first."; fi

# The commit, and what is changed on top of it.
SOURCE=$(git rev-parse HEAD)
if [ -n "$(git status --porcelain)" ]; then
  SOURCE="$SOURCE+$({ git diff HEAD --binary; git ls-files -o --exclude-standard -z | xargs -0 shasum; } | shasum | cut -d' ' -f1)"
fi
LOCK=$(shasum package-lock.json | cut -d' ' -f1)

echo "Copying the project to the demo's folder"
mkdir -p "$APP"
# --checksum: by size and time alone, a quick edit of the same length would be missed.
rsync -a --checksum --delete --include=/.env.example --exclude='.env*' --exclude=/.git --exclude=node_modules --exclude=/.next --exclude=.DS_Store --exclude='*.tsbuildinfo' "$SRC/" "$APP/"
cd "$APP"
for f in .env*; do case "$f" in .env.example|'.env*') ;; *) stop "$APP/$f must not be there: the demo never uses real settings.";; esac; done

# Only the demo's settings reach the commands below, nothing from this terminal.
clean() { env -i HOME="$HOME" PATH="$PATH" USER="$USER" TMPDIR="${TMPDIR:-/tmp}" LANG=en_US.UTF-8 "$@"; }
if [ "$(cat node_modules/.demo-lock 2>/dev/null)" != "$LOCK" ]; then
  echo "Installing packages"
  clean npm ci --no-audit --no-fund
  echo "$LOCK" > node_modules/.demo-lock
fi
if [ ! -f .next/BUILD_ID ] || [ "$(cat .next/DEMO_SOURCE 2>/dev/null)" != "$SOURCE" ]; then
  echo "Building (a few minutes)"
  rm -f .next/DEMO_SOURCE
  clean npx tsx scripts/demo/with-demo-env.ts next build
  echo "$SOURCE" > .next/DEMO_SOURCE
fi
echo "Migrating institute_os_demo"
clean npx tsx scripts/demo/with-demo-env.ts tsx scripts/demo/migrate-demo.ts
echo "The demo is up to date with $(echo "$SOURCE" | cut -c1-7)."
