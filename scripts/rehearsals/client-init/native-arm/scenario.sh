#!/bin/bash
set -euo pipefail
umask 077
phase=identity
trap 'printf "%s\n" "$phase" > "$HOME/failed-phase.txt"' ERR
scenario="$1"; other_home="$2"; pg_port="$3"; expected_uid="$4"
candidate="$5"; previous="$6"; template="$7"; run_id="$8"; branch="$9"
arm_runner="${10}"; arm_os_major="${11}"; arm_os_version="${12}"
case "$scenario" in new-user|update) ;; *) exit 2 ;; esac
[[ "$(uname -m)" == arm64 && "$(sw_vers -productVersion)" == "$arm_os_version" ]]
[[ "$(id -u)" == "$expected_uid" && "$(id -u)" != 0 ]]
[[ "$(node -p 'process.platform + "-" + process.arch')" == darwin-arm64 ]]
[[ "$(node -p 'process.versions.node.split(".")[0]')" == 22 ]]
[[ "$(node -p 'process.execPath')" == "$HOME/node/bin/node" ]]
[[ "$(node -p 'require("node:os").homedir()')" == "$HOME" ]]
node "$HOME/runner-policy.mjs" --assert "$arm_runner" "$arm_os_major" "$arm_os_version"
cd "$HOME"
[[ "$RUNNER_TEMP" == "$HOME/tmp" && "$TMPDIR" == "$HOME/tmp/" ]]
[[ -d "$HOME" && -d "$RUNNER_TEMP" && ! -r "$other_home/provisioned-marker" && ! -r "$other_home/isolation-marker" && ! -r "$other_home/.claude.json" ]]
[[ ! -e "$HOME/.claude" && ! -e "$HOME/.claude.json" && ! -e "$HOME/.local" && ! -e "$HOME/.npm" ]]
[[ ! -e "$HOME/.gitconfig" && ! -e "$HOME/.config" && ! -e "$HOME/Library/Keychains" ]]
[[ ! -e "$HOME/.stagekeeper" && ! -e "$HOME/.cache" && ! -e "$HOME/.codex" ]]
[[ ! -e "$RUNNER_TEMP/pg" && ! -e "$RUNNER_TEMP/pgdata" && ! -e "$HOME/source" ]]
[[ ! "$(id -Gn)" =~ (^|[[:space:]])(admin|wheel)($|[[:space:]]) ]]
if sudo -n -l >/dev/null 2>&1; then echo "unexpected sudo privilege" >&2; exit 3; fi
[[ -z "${ANTHROPIC_API_KEY:-}${CLAUDE_CODE_OAUTH_TOKEN:-}${GITHUB_TOKEN:-}${GH_TOKEN:-}${E2E_TEMPLATES_TOKEN:-}${DATABASE_URL:-}${HARNESS_TOKEN:-}" ]]
[[ "$(git -C "$HOME/templates" rev-parse HEAD)" == "$template" ]]
if git -C "$HOME/templates" config --local --get-regexp 'http\..*extraheader|credential\.' >/dev/null 2>&1; then
  echo "private checkout retained credential configuration" >&2; exit 3
fi
phase=keychain
mkdir -p "$HOME/Library/Keychains"
keychain="$HOME/Library/Keychains/stagekeeper-smoke.keychain-db"
keypass="$(openssl rand -hex 24)"
security create-keychain -p "$keypass" "$keychain"
security list-keychains -d user -s "$keychain"
security default-keychain -d user -s "$keychain"
security unlock-keychain -p "$keypass" "$keychain"
unset keypass
keypaths="$(security list-keychains -d user | sed -E 's/^[[:space:]]*"(.+)"[[:space:]]*$/\1/')"
[[ "$keypaths" == "$keychain" && -f "$keychain" ]]
printf '%s\n' "$scenario" > "$HOME/isolation-marker"
printf '%s\n' "$keychain" > "$HOME/keychain-evidence.txt"
pg_bin=""
port_closed() {
  "$HOME/node/bin/node" "$HOME/tcp-port.mjs" "$pg_port"
}
owned_postmaster() {
  local file="$RUNNER_TEMP/pgdata/postmaster.pid" pid data port actual_uid
  [[ -f "$file" && ! -L "$file" ]] || return 1
  pid="$(sed -n '1p' "$file")"; data="$(sed -n '2p' "$file")"; port="$(sed -n '4p' "$file")"
  [[ "$pid" =~ ^[1-9][0-9]*$ && "$data" == "$RUNNER_TEMP/pgdata" && "$port" == "$pg_port" ]] || return 1
  actual_uid="$(ps -o uid= -p "$pid" | tr -d '[:space:]')" || return 1
  [[ "$actual_uid" == "$expected_uid" && "$(stat -f %u "$RUNNER_TEMP/pgdata")" == "$expected_uid" ]] || return 1
  printf '%s\n' "$pid"
}
cleanup() {
  local original=$?
  trap - EXIT
  local clean=true pg_status
  if [[ -n "$pg_bin" && -f "$RUNNER_TEMP/pgdata/PG_VERSION" ]]; then
    if "$pg_bin/pg_ctl" -D "$RUNNER_TEMP/pgdata" status > "$RUNNER_TEMP/pg-status.log" 2>&1; then
      if owned_postmaster >/dev/null; then
        "$pg_bin/pg_ctl" -D "$RUNNER_TEMP/pgdata" -w -m fast stop > "$RUNNER_TEMP/pg-stop.log" 2>&1 || clean=false
      else
        clean=false
      fi
    else
      pg_status=$?
      [[ "$pg_status" == 3 ]] || clean=false
    fi
    if "$pg_bin/pg_ctl" -D "$RUNNER_TEMP/pgdata" status > "$RUNNER_TEMP/pg-final-status.log" 2>&1; then
      clean=false
    else
      pg_status=$?
      [[ "$pg_status" == 3 && ! -e "$RUNNER_TEMP/pgdata/postmaster.pid" ]] || clean=false
    fi
  fi
  port_closed || clean=false
  security lock-keychain "$keychain" >/dev/null 2>&1 || clean=false
  printf '%s\n' "$clean" > "$HOME/cleanup.txt"
  if [[ "$clean" != true ]]; then exit 3; fi
  exit "$original"
}
trap cleanup EXIT
phase=public-source
git init -q "$HOME/source"
git -C "$HOME/source" remote add origin https://github.com/Sangeok/stagekeeper.git
git -C "$HOME/source" fetch --no-tags --depth 1 origin "$candidate" > "$RUNNER_TEMP/fetch.log" 2>&1
git -C "$HOME/source" checkout -q --detach FETCH_HEAD
[[ "$(git -C "$HOME/source" rev-parse HEAD)" == "$candidate" ]]
git -C "$HOME/source" fetch --no-tags --depth 1 origin "$previous" >> "$RUNNER_TEMP/fetch.log" 2>&1
[[ "$(git -C "$HOME/source" rev-parse FETCH_HEAD)" == "$previous" ]]
cd "$HOME/source"
phase=dependencies
npm ci --no-audit --no-fund > "$RUNNER_TEMP/npm-ci.log" 2>&1
npm run db:generate > "$RUNNER_TEMP/db-generate.log" 2>&1
phase=database-install
npm install --prefix "$RUNNER_TEMP/pg" --no-save --no-audit --no-fund '@embedded-postgres/darwin-arm64@18.4.0-beta.17' > "$RUNNER_TEMP/pg-install.log" 2>&1
pg_bin="$RUNNER_TEMP/pg/node_modules/@embedded-postgres/darwin-arm64/native/bin"
[[ -x "$pg_bin/initdb" && -x "$pg_bin/pg_ctl" && -x "$pg_bin/postgres" ]]
port_closed
phase=database-init
pg_pass="$(openssl rand -hex 32)"
printf '%s\n' "$pg_pass" > "$RUNNER_TEMP/pg-password"
"$pg_bin/initdb" -D "$RUNNER_TEMP/pgdata" -U postgres --auth=scram-sha-256 --pwfile="$RUNNER_TEMP/pg-password" -E UTF8 --no-locale > "$RUNNER_TEMP/initdb.log" 2>&1
rm -f "$RUNNER_TEMP/pg-password"
mkdir "$RUNNER_TEMP/pgsocket"
PGPORT="$pg_port" "$pg_bin/pg_ctl" -D "$RUNNER_TEMP/pgdata" -l "$RUNNER_TEMP/pg.log" -o "-h 127.0.0.1 -k $RUNNER_TEMP/pgsocket -p $pg_port" -w start < /dev/null > "$RUNNER_TEMP/pgctl.out" 2>&1
"$pg_bin/pg_ctl" -D "$RUNNER_TEMP/pgdata" status > "$RUNNER_TEMP/pg-start-status.log" 2>&1
postmaster_pid="$(owned_postmaster)"
base_url="postgresql://postgres:$pg_pass@127.0.0.1:$pg_port"
unset pg_pass
BASE_DB_URL="$base_url/postgres" node --input-type=commonjs -e 'const {Client}=require("pg"); (async()=>{const c=new Client({connectionString:process.env.BASE_DB_URL}); await c.connect();try{await c.query("CREATE DATABASE stagekeeper_test_e2e")}finally{await c.end()}})().catch(()=>process.exitCode=1)' > "$RUNNER_TEMP/create-db.log" 2>&1
test_url="$base_url/stagekeeper_test_e2e"
unset base_url
phase=migrations
DATABASE_URL="$test_url" node node_modules/prisma/build/index.js migrate deploy > "$RUNNER_TEMP/migrate.log" 2>&1
phase=database-baseline
TEST_URL="$test_url" EXPECTED_PG_PORT="$pg_port" EXPECTED_PG_UID="$expected_uid" POSTMASTER_PID="$postmaster_pid" node --input-type=commonjs <<'NODE' > "$HOME/db-initial.json"
const {Client}=require("pg");
(async()=>{
 const c=new Client({connectionString:process.env.TEST_URL});
 await c.connect();
 try{
  const counts=(await c.query('SELECT (SELECT count(*)::int FROM "User") AS users,(SELECT count(*)::int FROM "Project") AS projects,(SELECT count(*)::int FROM "Template") AS templates,(SELECT count(*)::int FROM "TemplateRelease") AS releases,(SELECT count(*)::int FROM "TemplateDeployment") AS deployments')).rows[0];
  const channels=(await c.query('SELECT "id","activeReleaseId","revision","mode","legacyWritesBlocked" FROM "TemplateChannel" ORDER BY "id"')).rows;
  const systemId=(await c.query("SELECT system_identifier::text AS id FROM pg_control_system()")).rows[0].id;
  const dataDirectory=(await c.query("SHOW data_directory")).rows[0].data_directory;
  const endpoint=(await c.query("SELECT host(inet_server_addr()) AS host, inet_server_port() AS port, current_user AS dbuser, current_database() AS database, current_setting('server_version_num')::int AS version")).rows[0];
  const ownerUid=Number(process.env.EXPECTED_PG_UID),postmasterPid=Number(process.env.POSTMASTER_PID);
  if(Object.values(counts).some(v=>v!==0)||channels.length!==1||channels.some(c=>c.id!=="default"||c.activeReleaseId!==null||c.revision!==0||c.mode!=="legacy"||c.legacyWritesBlocked!==false)||dataDirectory!==process.env.RUNNER_TEMP+"/pgdata"||endpoint.host!=="127.0.0.1"||endpoint.port!==Number(process.env.EXPECTED_PG_PORT)||endpoint.dbuser!=="postgres"||endpoint.database!=="stagekeeper_test_e2e"||!(endpoint.version>=180000&&endpoint.version<190000)||!Number.isSafeInteger(ownerUid)||!Number.isSafeInteger(postmasterPid)||postmasterPid<1) process.exitCode=3;
  else console.log(JSON.stringify({counts,channels,systemId,dataDirectory,endpoint,ownerUid,postmasterPid}));
 }finally{await c.end()}
})().catch(()=>{process.exitCode=1})
NODE
phase=build
DATABASE_URL="$test_url" npm run build > "$RUNNER_TEMP/build.log" 2>&1
phase=client-install
curl -fsSL https://claude.ai/install.sh -o "$RUNNER_TEMP/install-claude.sh"
bash "$RUNNER_TEMP/install-claude.sh" > "$RUNNER_TEMP/install-claude.log" 2>&1
[[ "$(command -v claude)" == "$HOME/.local/bin/claude" ]]
claude --version > "$HOME/client-version.txt"
[[ ! -e "$HOME/.claude/plugins/marketplaces/stagekeeper-local" && ! -e "$HOME/.claude/plugins/cache/stagekeeper-local" ]]
printf '%s\n' "ready" > "$HOME/setup.txt"
args=(--import tsx scripts/rehearsals/rehearse-client-init-smoke.ts --client claude --scenario "$scenario" --templates "$HOME/templates" --template-commit "$template" --plugin-source github-branch --plugin-branch "$branch" --plugin-commit "$candidate")
if [[ "$scenario" == update ]]; then args+=(--previous-ref "$previous"); fi
phase=smoke
set +e
TEST_DATABASE_URL="$test_url" GITHUB_RUN_ID="$run_id" node "${args[@]}" > "$HOME/smoke-stdout.log" 2> "$HOME/smoke-stderr.log"
smoke_exit=$?
set -e
unset test_url
printf '%s\n' "$smoke_exit" > "$HOME/smoke-exit.txt"
exit "$smoke_exit"
