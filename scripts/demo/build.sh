#!/bin/sh
# Rebuilds the whole demo (about 3 minutes):  scripts/demo/build.sh     Then start it with scripts/demo/start.sh
# Drops and remakes only institute_os_demo and its saved copy. Stop the demo app first.
cd "$(dirname "$0")/../.." || exit 1
LOG=$(mktemp -d); echo "logs in $LOG"
node scripts/demo/files-server.cjs "$HOME/institute-os-demo-files" 3199 >/dev/null 2>&1 & FILES=$!
trap 'kill $FILES 2>/dev/null' EXIT INT TERM
stage() { scripts/demo/run.sh "$1" > "$LOG/$1.log" 2>&1 || { echo "PROBLEM in $1:"; grep -v "^ok" "$LOG/$1.log" | tail -20; touch "$LOG/failed"; }; }
npx tsx scripts/demo/reset.ts > "$LOG/reset.log" 2>&1 || { cat "$LOG/reset.log"; exit 1; }
stage 01-base; [ -f "$LOG/failed" ] && exit 1
stage 02-timetable-attendance & A=$!; stage 03-fees & B=$!; wait $A $B
stage 04-homework & A=$!; stage 05-exams & B=$!; wait $A $B
stage 06-learning & A=$!; stage 07-office & B=$!; wait $A $B
docker exec institute-os-db-1 psql -q -U institute -d institute_os_demo -c analyze
scripts/demo/save-snapshot.sh
[ -f "$LOG/failed" ] && { echo "Built with problems, see above."; exit 1; }
echo "Demo ready."
