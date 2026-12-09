#!/usr/bin/env bash
set -euo pipefail
side=$1
dir="$GITHUB_WORKSPACE/$side"
out="$SHOTS/$side"
mkdir -p "$out"
cd "$dir"
t0=$(date +%s)
npm ci --no-audit --no-fund
node node_modules/prisma/build/index.js generate
t1=$(date +%s)
SCREENS_CLOCK_ORIGIN=$(date +%s%3N)
export SCREENS_CLOCK_ORIGIN
if [ "$SCREENS_CLOCK_MODE" = none ]; then
  timeout 600 npm run app:verify -- launch | tee "$out/launch.txt"
else
  NODE_OPTIONS="--require $TOOLS/fake-clock.cjs" timeout 600 npm run app:verify -- launch | tee "$out/launch.txt"
fi
t2=$(date +%s)
node "$TOOLS/capture.mjs" "$dir" "$out/launch.txt" "$out"
t3=$(date +%s)
npm run app:verify -- cleanup
printf '{"install":%d,"launch":%d,"capture":%d}\n' $((t1 - t0)) $((t2 - t1)) $((t3 - t2)) > "$out/timing.json"
cat "$out/timing.json"
