import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { it } from "node:test";
import { readPending, readStoredConnection, removePending, storeConnection, writePending } from "./device-store.mjs";

const TOKEN = "hu_" + "a".repeat(43);
const NEWER = "hu_" + "n".repeat(43);
const SERVER = "https://stagekeeper.example";
const LINE = '[ -f "$HOME/.stagekeeper/env" ] && . "$HOME/.stagekeeper/env"';
const POSIX = { skip: process.platform === "win32" ? "the POSIX store keeps file modes" : false };

function temporaryHome(t) {
  const home = mkdtempSync(path.join(realpathSync.native(tmpdir()), "device-store-test-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  return home;
}
const mode = file => statSync(file).mode & 0o777;
const read = file => readFileSync(file, "utf8");
const store = (home, options = {}) => storeConnection({ token: TOKEN, server: SERVER }, { platform: "linux", home, shell: "/bin/zsh", ...options });

it("writes the connection to a private ~/.stagekeeper/env, sources it from the zsh profile and reads it back", POSIX, t => {
  const home = temporaryHome(t), env = path.join(home, ".stagekeeper", "env");

  const result = store(home);

  assert.equal(read(env), `export HARNESS_TOKEN='${TOKEN}'\nexport HARNESS_SERVER='${SERVER}'\n`) ;
  assert.equal(mode(path.dirname(env)), 0o700);
  assert.equal(mode(env), 0o600);
  assert.deepEqual(readdirSync(path.dirname(env)), ["env"]);
  assert.deepEqual(result, { stored: "file", profile: { path: path.join(home, ".zshrc"), added: true }, manualLine: null, plaintextLines: [] });
  assert.equal(read(path.join(home, ".zshrc")), LINE + "\n");
  assert.deepEqual(readStoredConnection({ platform: "linux", home }), { token: TOKEN, server: SERVER });
});

it("replaces an earlier connection and tightens a pre-existing ~/.stagekeeper and env file", POSIX, t => {
  const home = temporaryHome(t), directory = path.join(home, ".stagekeeper"), env = path.join(directory, "env");
  mkdirSync(directory); chmodSync(directory, 0o755);
  writeFileSync(env, "export HARNESS_TOKEN='old'\n"); chmodSync(env, 0o644);

  storeConnection({ token: NEWER, server: SERVER }, { platform: "linux", home, shell: "/bin/zsh" });

  assert.equal(mode(directory), 0o700) ;
  assert.equal(mode(env), 0o600);
  assert.deepEqual(readStoredConnection({ platform: "linux", home }), { token: NEWER, server: SERVER });
});

it("adds the source line once, again only after a later plaintext token line, and reports plaintext lines without changing them", POSIX, t => {
  const home = temporaryHome(t), zshrc = path.join(home, ".zshrc"), profile = path.join(home, ".profile");
  const original = "alias ll='ls -l'\nexport HARNESS_TOKEN=hu_old\n# HARNESS_TOKEN=commented\nexport HARNESS_TOKEN_NOTE=x";
  writeFileSync(zshrc, original);
  writeFileSync(profile, "PATH=$PATH:/opt\n\n  HARNESS_TOKEN=\"hu_older\"\n");

  const first = store(home);
  const second = store(home);

  assert.deepEqual(first.plaintextLines, [{ path: zshrc, line: 2 }, { path: profile, line: 3 }]);
  assert.deepEqual([first.profile, second.profile], [{ path: zshrc, added: true }, { path: zshrc, added: false }]);
  assert.equal(read(zshrc), `${original}\n${LINE}\n`);
  assert.equal(read(profile), "PATH=$PATH:/opt\n\n  HARNESS_TOKEN=\"hu_older\"\n");

  writeFileSync(zshrc, `${original}\n${LINE}\nexport HARNESS_TOKEN=hu_later\n`);
  const later = store(home);

  assert.equal(later.profile.added, true);
  assert.equal(read(zshrc), `${original}\n${LINE}\nexport HARNESS_TOKEN=hu_later\n${LINE}\n`);
  assert.deepEqual(later.plaintextLines, [{ path: zshrc, line: 2 }, { path: zshrc, line: 6 }, { path: profile, line: 3 }]);
});

it("edits the profile each supported shell reads and only returns the line for other shells", POSIX, t => {
  for (const [shell, platform, name] of [["/bin/bash", "darwin", ".bash_profile"], ["/usr/bin/bash", "linux", ".bashrc"], ["/bin/zsh", "darwin", ".zshrc"]]) {
    const home = temporaryHome(t);
    const result = store(home, { shell, platform });
    assert.deepEqual([result.profile, result.manualLine], [{ path: path.join(home, name), added: true }, null], shell);
    assert.equal(read(path.join(home, name)), LINE + "\n");
  }
  for (const shell of ["/usr/local/bin/fish", "/bin/sh", ""]) {
    const home = temporaryHome(t);
    const result = store(home, { shell });
    assert.deepEqual([result.stored, result.profile, result.manualLine], ["file", null, LINE], shell);
    assert.deepEqual(readdirSync(home), [".stagekeeper"]);
  }
});

it("does not create a macOS ~/.bash_profile that would stop bash reading an existing login profile", POSIX, t => {
  for (const name of [".profile", ".bash_login"]) {
    const home = temporaryHome(t);
    writeFileSync(path.join(home, name), "export A=1\n");
    const result = store(home, { shell: "/bin/bash", platform: "darwin" });
    assert.deepEqual([result.profile, result.manualLine], [null, LINE]);
    assert.equal(existsSync(path.join(home, ".bash_profile")), false);
    assert.equal(read(path.join(home, name)), "export A=1\n");
    assert.deepEqual(readStoredConnection({ platform: "linux", home }), { token: TOKEN, server: SERVER });
  }
});

it("refuses a malformed token or server, or a ~/.stagekeeper that is not a directory, before writing", POSIX, t => {
  for (const value of [{ token: "hs_" + "a".repeat(43), server: SERVER }, { token: TOKEN + "x", server: SERVER }, { token: undefined, server: SERVER },
    { token: TOKEN, server: "ftp://h.example" }, { token: TOKEN, server: "https://u:p@h.example" }, { token: TOKEN, server: "https://h.example?x=1" },
    { token: TOKEN, server: "https://h.example/#x" }, { token: TOKEN, server: "https://h.example/it's" }, { token: TOKEN, server: 'https://h.example/"x"' },
    { token: TOKEN, server: "not a url" }, { token: TOKEN, server: undefined }]) {
    const home = temporaryHome(t);
    assert.throws(() => storeConnection(value, { platform: "linux", home, shell: "/bin/zsh" }), error => !error.message.includes(TOKEN));
    assert.deepEqual(readdirSync(home), []);
  }
  const home = temporaryHome(t), elsewhere = temporaryHome(t);
  symlinkSync(elsewhere, path.join(home, ".stagekeeper"));
  assert.throws(() => store(home));
  assert.deepEqual(readdirSync(elsewhere), []);
  assert.equal(existsSync(path.join(home, ".zshrc")), false);
});

it("reads only a well-formed stored token and server", t => {
  const home = temporaryHome(t), env = path.join(home, ".stagekeeper", "env");
  assert.deepEqual(readStoredConnection({ platform: "linux", home }), { token: null, server: null });
  mkdirSync(path.dirname(env));
  writeFileSync(env, `export HARNESS_TOKEN='hs_${"a".repeat(43)}'\nexport HARNESS_SERVER='https://u:p@h.example'\n`);
  assert.deepEqual(readStoredConnection({ platform: "linux", home }), { token: null, server: null });
  writeFileSync(env, `export HARNESS_TOKEN='${TOKEN}'\n`);
  assert.deepEqual(readStoredConnection({ platform: "linux", home }), { token: TOKEN, server: null });

  const registry = { HARNESS_TOKEN: TOKEN, HARNESS_SERVER: SERVER };
  assert.deepEqual(readStoredConnection({ platform: "win32", home, readRegistry: name => registry[name] ?? null }), { token: TOKEN, server: SERVER });
  assert.deepEqual(readStoredConnection({ platform: "win32", home, readRegistry: () => "hu_short" }), { token: null, server: null });
});

it("saves to the Windows user environment with both values on PowerShell's standard input, never in its arguments", t => {
  const home = temporaryHome(t), calls = [];

  const result = storeConnection({ token: TOKEN, server: SERVER }, { platform: "win32", home, runPowerShell: (args, input) => { calls.push({ args, input }); } });

  assert.deepEqual(result, { stored: "registry", profile: null, manualLine: null, plaintextLines: [] });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].args.slice(0, 3), ["-NoProfile", "-NonInteractive", "-Command"]);
  assert.equal(calls[0].input, `${TOKEN}\n${SERVER}\n`);
  assert.equal(calls[0].args.some(arg => arg.includes(TOKEN) || arg.includes(SERVER)), false);
  assert.match(calls[0].args.at(-1), /SetEnvironmentVariable\('HARNESS_TOKEN', \$\w+, 'User'\)/);
  assert.match(calls[0].args.at(-1), /SetEnvironmentVariable\('HARNESS_SERVER', \$\w+, 'User'\)/);
  assert.deepEqual(readdirSync(home), []);
  assert.throws(() => storeConnection({ token: TOKEN, server: SERVER }, { platform: "win32", home, runPowerShell: () => { throw new Error(`stderr ${TOKEN}`); } }),
    error => !error.message.includes(TOKEN));
});

it("round-trips a uniquely named pair through the real Windows user environment", { skip: process.platform !== "win32" }, t => {
  const suffix = randomUUID().replaceAll("-", "").toUpperCase();
  const names = { token: `STAGEKEEPER_TEST_TOKEN_${suffix}`, server: `STAGEKEEPER_TEST_SERVER_${suffix}` };
  t.after(() => execFileSync(path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), ["-NoProfile", "-NonInteractive", "-Command",
    `[Environment]::SetEnvironmentVariable('${names.token}', $null, 'User'); [Environment]::SetEnvironmentVariable('${names.server}', $null, 'User')`], { windowsHide: true }));

  assert.equal(storeConnection({ token: TOKEN, server: SERVER }, { names }).stored, "registry");

  assert.deepEqual(readStoredConnection({ names }), { token: TOKEN, server: SERVER });
});

it("keeps the pending connect request in a private file until it is removed", POSIX, t => {
  const home = temporaryHome(t), file = path.join(home, ".stagekeeper", "pending.json");
  const pending = { server: SERVER, secret: "s".repeat(43), code: "KXRT-4821", expiresAt: "2026-12-06T10:10:00.000Z", interval: 2 };
  assert.equal(readPending({ home }), null);

  writePending(pending, { home });

  assert.equal(mode(file), 0o600);
  assert.equal(mode(path.dirname(file)), 0o700);
  assert.deepEqual(readPending({ home }), pending);
  removePending({ home });
  removePending({ home });
  assert.equal(existsSync(file), false);
  for (const body of ["{", JSON.stringify({ ...pending, interval: 0 }), JSON.stringify({ ...pending, secret: "" })]) {
    writeFileSync(file, body);
    assert.equal(readPending({ home }), null);
  }
  assert.throws(() => writePending({ ...pending, code: 7 }, { home }));
});
