#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../../.." && pwd)"
parent="${TMPDIR:-/tmp}"
parent="${parent%/}"
prefix="stagekeeper-a-env."

refuse() { printf 'A 환경을 켜지 않았습니다: %s\n' "$1" >&2; exit 1; }

[ -t 0 ] && [ -t 1 ] || refuse "사용자가 터미널 창에서 직접 실행해야 합니다."
[ -z "${CLAUDECODE:-}${CODEX_SANDBOX:-}${CODEX_THREAD_ID:-}" ] || refuse "에이전트 세션 안에서는 켜지 않습니다."
[ -z "${HERDR_PANE_ID:-}${HERDR_SOCKET_PATH:-}" ] || refuse "herdr 밖의 터미널 창을 새로 열어 실행하세요."
real_gh="$(command -v gh)" || refuse "gh가 없습니다."
command -v codex >/dev/null || refuse "codex가 없습니다."

for old in "$parent/$prefix"*; do
  [ -d "$old" ] || continue
  pid="$(cat "$old/pid" 2>/dev/null || true)"
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then continue; fi
  rm -rf "$old"
  printf '지난번에 남은 A 환경을 지웠습니다: %s\n' "$old"
done

base="$(mktemp -d "$parent/${prefix}XXXXXX")"
echo "$$" > "$base/pid"
mkdir -p "$base/codex" "$base/gh" "$base/claude" "$base/bin" "$base/zsh" "$base/work" "$base/playwright"

home_auth="$HOME/.codex/auth.json"
auth_hash=""
if [ -f "$home_auth" ]; then
  cp "$home_auth" "$base/codex/auth.json"
  auth_hash="$(shasum -a 256 "$home_auth" | cut -d' ' -f1)"
fi

finish() {
  status=$?
  if [ -n "$auth_hash" ] && [ -f "$base/codex/auth.json" ] && [ -f "$home_auth" ] \
    && [ "$(shasum -a 256 "$home_auth" | cut -d' ' -f1)" = "$auth_hash" ] \
    && ! cmp -s "$base/codex/auth.json" "$home_auth"; then
    cp "$base/codex/auth.json" "$home_auth"
  fi
  rm -rf "$base"
  printf '\033[3J\033[H\033[2J'
  printf 'A 환경을 지웠습니다. 이 터미널 창을 닫으세요(⌘W).\n'
  exit "$status"
}
trap finish EXIT
trap 'exit 130' INT TERM HUP

sed "s#__REPO__#$repo#g" "$here/guide.md" > "$base/codex/AGENTS.md"

cat > "$base/codex/config.toml" <<EOF
approval_policy = "on-request"
sandbox_mode = "workspace-write"

[sandbox_workspace_write]
network_access = true
writable_roots = ["$base"]

[mcp_servers.playwright]
command = "npx"
args = ["-y", "@playwright/mcp@latest", "--isolated", "--output-dir", "$base/playwright"]
EOF

cat > "$base/bin/gh" <<EOF
#!/bin/sh
if [ "\$1" = auth ] && [ "\$2" = login ]; then exec "$real_gh" "\$@" --insecure-storage; fi
exec "$real_gh" "\$@"
EOF
chmod +x "$base/bin/gh"

cat > "$base/gitconfig" <<EOF
[credential]
	helper =
	helper = !"$base/bin/gh" auth git-credential
EOF

cat > "$base/zsh/.zshrc" <<EOF
HISTFILE="$base/zsh/history"
PROMPT='%F{yellow}[A 환경]%f %~ %# '
cd "$base/work"
print "A 환경입니다. codex 로 시작하고, 끝나면 exit 로 나가세요. 안내: $repo/scripts/hidden-eval/README.md"
EOF

export CODEX_HOME="$base/codex"
export GH_CONFIG_DIR="$base/gh"
export CLAUDE_CONFIG_DIR="$base/claude"
export GIT_CONFIG_GLOBAL="$base/gitconfig"
export GIT_CONFIG_NOSYSTEM=1
export PATH="$base/bin:$PATH"
export ZDOTDIR="$base/zsh"
export A_ENV="$base"

zsh -i || true
