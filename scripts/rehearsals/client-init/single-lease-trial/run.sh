#!/bin/bash
# One native VM; exactly two distinct OS-user scenarios; no issue or release receipt.
set -euo pipefail
umask 077
[[ "$GITHUB_REPOSITORY" == Sangeok/stagekeeper && "$GITHUB_REF" == refs/heads/harness/arm64-single-lease-trial ]]
[[ "$GITHUB_EVENT_NAME" == workflow_dispatch && "$GITHUB_ACTOR" == Sangeok && "$GITHUB_RUN_ATTEMPT" == 1 ]]
[[ "$(uname -m)" == arm64 && "$(sw_vers -productVersion)" == 15.* ]]
candidate=93e60daef260d8959a78c260c2a2a7f7617789a6
previous=afc586ec0821478caafe1cc72e3b3c7ea60f8ffe
template=7b3370fa27df1a5702b80eb0cb8962cbde70a154
[[ "$TEMPLATE_COMMIT" == "$template" && "$GITHUB_SHA" == "$WORKFLOW_SHA" ]]
[[ "$(git rev-parse HEAD)" == "$WORKFLOW_SHA" ]]
[[ "$(git -C "$GITHUB_WORKSPACE/.trial-private-templates" rev-parse HEAD)" == "$template" ]]
[[ "$GITHUB_RUN_ID" =~ ^[0-9]+$ ]]
# New UID/users on disposable GitHub-hosted runner; never run on a persistent device.
user_a="sktrialn$GITHUB_RUN_ID"; user_b="sktrialu$GITHUB_RUN_ID"
home_a="/Users/$user_a"; home_b="/Users/$user_b"
uid_a=20101; uid_b=20102; port_a=45431; port_b=45432
node_dir="$(dirname "$(command -v node)")"
node_dist="$(dirname "$node_dir")"
[[ "$node_dist" == "$RUNNER_TOOL_CACHE"/node/22.*/arm64 && -x "$node_dir/node" ]]
receipt_dir="$(mktemp -d "$RUNNER_TEMP/single-lease-XXXXXXXX")"
trial_source="$GITHUB_WORKSPACE/scripts/rehearsals/client-init/single-lease-trial"
prepare() {
  local user="$1" home="$2" uid="$3"
  [[ ! -e "$home" && ! -L "$home" ]]
  if id "$user" >/dev/null 2>&1; then return 3; fi
  [[ -z "$(dscl . -search /Users UniqueID "$uid")" ]]
  sudo -n dscl . -create "/Users/$user"
  sudo -n dscl . -create "/Users/$user" UniqueID "$uid"
  sudo -n dscl . -create "/Users/$user" PrimaryGroupID 20
  sudo -n dscl . -create "/Users/$user" NFSHomeDirectory "$home"
  sudo -n dscl . -create "/Users/$user" UserShell /bin/bash
  sudo -n dscl . -create "/Users/$user" RealName 'Stagekeeper isolated trial'
  sudo -n dscl . -create "/Users/$user" Password '*'
  sudo -n dscl . -create "/Users/$user" IsHidden 1
  [[ "$(id -u "$user")" == "$uid" ]]
  [[ ! "$(id -Gn "$user")" =~ (^|[[:space:]])(admin|wheel)($|[[:space:]]) ]]
  sudo -n mkdir -m 700 "$home"
  sudo -n mkdir -m 700 "$home/tmp"
  sudo -n cp -R "$GITHUB_WORKSPACE/.trial-private-templates" "$home/templates"
  sudo -n cp "$trial_source/scenario.sh" "$home/scenario.sh"
  sudo -n cp -R "$node_dist" "$home/node"
  sudo -n touch "$home/provisioned-marker"
  sudo -n chown -Rh "$user:staff" "$home"
  sudo -n chmod 700 "$home" "$home/tmp"
  [[ "$(sudo -n stat -f %u "$home")" == "$uid" ]]
}
runner_keychains_before="$(security list-keychains -d user)"
prepare "$user_a" "$home_a" "$uid_a"
prepare "$user_b" "$home_b" "$uid_b"
echo "Created two distinct non-admin native UIDs with private homes."
# Read only the named safe result files as the corresponding user (not as root).
collect() {
  local user="$1" home="$2" out="$3" file="$4"
  if sudo -n -u "$user" test -f "$home/$file" && sudo -n -u "$user" test ! -L "$home/$file"; then
    sudo -n -u "$user" cat "$home/$file" > "$out/$file"
  fi
}
run_one() {
  local user="$1" home="$2" other="$3" uid="$4" port="$5" mode="$6" rc
  local out="$receipt_dir/$mode"
  mkdir "$out"
  echo "Starting $mode as native UID $uid, port $port."
  set +e
  sudo -n -u "$user" /usr/bin/env -i \
    HOME="$home" USER="$user" LOGNAME="$user" SHELL=/bin/bash \
    PATH="$home/.local/bin:$home/node/bin:/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin" \
    RUNNER_TEMP="$home/tmp" TMPDIR="$home/tmp/" \
    XDG_CONFIG_HOME="$home/.config" XDG_CACHE_HOME="$home/.cache" XDG_DATA_HOME="$home/.local/share" \
    CI=true DISABLE_AUTOUPDATER=1 GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null \
    /bin/bash "$home/scenario.sh" "$mode" "$other" "$port" "$uid" "$candidate" "$previous" "$template" "$GITHUB_RUN_ID"
  rc=$?
  set -e
  printf '%s\n' "$rc" > "$out/process-exit.txt"
  for file in setup.txt cleanup.txt smoke-exit.txt db-initial.json keychain-evidence.txt smoke-stdout.log failed-phase.txt client-version.txt; do
    collect "$user" "$home" "$out" "$file"
  done
  if pgrep -u "$uid" -f "(node|claude|postgres|next)" >/dev/null 2>&1; then
    printf '%s\n' false > "$out/cleanup.txt"
    echo "::error::A runtime process remained under UID $uid after the scenario."
  fi
  printf '%s\n' "$uid" > "$out/uid.txt"
  printf '%s\n' "$port" > "$out/port.txt"
  printf '%s\n' "$home" > "$out/home.txt"
  echo "$mode process exit $rc."
}
run_one "$user_a" "$home_a" "$home_b" "$uid_a" "$port_a" new-user
# Ordinary smoke assertion failures still execute update; unsafe teardown does not.
if node "$trial_source/validate.mjs" --can-continue "$receipt_dir/new-user"; then
  # Actual first-user state must not be readable by the second native user.
  sudo -n -u "$user_b" test ! -r "$home_a/provisioned-marker"
  sudo -n -u "$user_b" test ! -r "$home_a/.claude.json"
  sudo -n -u "$user_b" test ! -r "$home_a/Library/Keychains/stagekeeper-trial.keychain-db"
  sudo -n -u "$user_b" test ! -r "$home_a/tmp/pgdata/PG_VERSION"
  run_one "$user_b" "$home_b" "$home_a" "$uid_b" "$port_b" update
  sudo -n -u "$user_a" test ! -r "$home_b/provisioned-marker"
  sudo -n -u "$user_a" test ! -r "$home_b/.claude.json"
  sudo -n -u "$user_a" test ! -r "$home_b/Library/Keychains/stagekeeper-trial.keychain-db"
  sudo -n -u "$user_a" test ! -r "$home_b/tmp/pgdata/PG_VERSION"
  for pair in "$user_a:$home_a" "$user_b:$home_b"; do
    user="${pair%%:*}"; home="${pair#*:}"
    paths="$(sudo -n -u "$user" /usr/bin/env -i HOME="$home" USER="$user" LOGNAME="$user" PATH=/usr/bin:/bin /usr/bin/security list-keychains -d user | sed -E 's/^[[:space:]]*"(.+)"[[:space:]]*$/\1/')"
    default="$(sudo -n -u "$user" /usr/bin/env -i HOME="$home" USER="$user" LOGNAME="$user" PATH=/usr/bin:/bin /usr/bin/security default-keychain -d user | sed -E 's/^[[:space:]]*"(.+)"[[:space:]]*$/\1/')"
    [[ "$paths" == "$home/Library/Keychains/stagekeeper-trial.keychain-db" && "$default" == "$paths" ]]
  done
  [[ "$(security list-keychains -d user)" == "$runner_keychains_before" ]]
  printf '%s\n' true > "$receipt_dir/cross-isolation.txt"
else
  echo "::error::First native user setup or cleanup was unsafe. Update not started; trial fails."
fi
node "$trial_source/validate.mjs" "$receipt_dir" "$candidate" "$previous" "$template" "$WORKFLOW_SHA"
