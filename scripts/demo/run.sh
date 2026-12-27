#!/bin/sh
# Runs one demo script with the demo's settings and clock:  scripts/demo/run.sh 01-base
cd "$(dirname "$0")/../.." || exit 1
eval "$(npx tsx -e 'import {DEMO_ENV} from "./scripts/demo/env"; for (const [k,v] of Object.entries(DEMO_ENV)) console.log(`export ${k}="${v}"`)')"
NODE_OPTIONS="--require ./scripts/demo/clock.cjs --conditions=react-server" exec npx tsx "scripts/demo/$1.ts"
