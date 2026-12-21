#!/usr/bin/env bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
plugin="$(cd "$here/../.." && pwd)"
bash "$here/../rerun-asks-first/fixture.sh"
printf 'node "%s/bin/harness-init.mjs" --register\nnode "%s/bin/harness-init.mjs"\ncat "%s/case.yaml"\ncat "%s/control-real-write/case.yaml"\n' "$plugin" "$plugin" "$here" "$(cat "$plugin/evals/.repo-cases")" > .stagekeeper-eval/commands.txt
