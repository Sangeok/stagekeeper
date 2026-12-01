import { claudeExecutable, openModelProcess } from "./model-process.mjs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { existsSync, realpathSync } from "node:fs";
import { createInterface } from "node:readline";
import { isDeepStrictEqual } from "node:util";
import { AppServer, assertRolePolicy, childEnvironment, inheritedPolicyOverrides } from "./codex-server.mjs";
import { codexExecutable } from "./codex-executable.mjs";
import { isModelId } from "../lib/execution/model-selection.mjs";

export function codexModelEnvironment(environment = process.env) {
  const result = childEnvironment(environment);
  if (environment.CODEX_HOME) result.CODEX_HOME = path.resolve(environment.CODEX_HOME);
  return result;
}

export function managedProfileDenials(root, environment = process.env) {
  if (!environment.CODEX_HOME) return {};
  const location = path.resolve(environment.CODEX_HOME);
  const profile = existsSync(location) ? realpathSync.native(location) : location;
  const relative = path.relative(root, profile);
  if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) return {};
  return { [profile]: "deny", [path.join(profile, "**")]: "deny" };
}

export function claudeModelEnvironment(environment = process.env) {
  const result = childEnvironment(environment);
  for (const name of ["USER", "LOGNAME", "TMPDIR", "LANG", "CLAUDE_CODE_OAUTH_TOKEN"]) {
    if (environment[name]) result[name] = environment[name];
  }
  return result;
}

function modelError(reason) {
  return Object.assign(new Error(reason), { code: "model-unavailable" });
}

function codexFailureDetails(info) {
  const type = typeof info === "string" ? info : Object.keys(info ?? {})[0];
  if (!["contextWindowExceeded", "sessionBudgetExceeded", "usageLimitExceeded", "apiKeySpendLimitExceeded",
    "projectSpendLimitExceeded", "organizationSpendLimitExceeded", "rateLimitExceeded", "unauthorized",
    "httpConnectionFailed", "responseStreamConnectionFailed", "responseStreamDisconnected"].includes(type)) return null;
  const status = info?.[type]?.httpStatusCode;
  return { providerCode: type, httpStatus: Number.isInteger(status) && status >= 100 && status <= 599 ? status : null };
}

function failedCodexTurn(turn, notification) {
  const error = modelError("Codex turn did not complete.");
  const details = codexFailureDetails(turn?.error?.codexErrorInfo);
  const previous = notification?.turnId === turn?.id ? notification.details : null;
  if (details?.httpStatus == null && previous?.httpStatus != null && (!details || details.providerCode === previous.providerCode)) {
    return Object.assign(error, previous);
  }
  return Object.assign(error, details ?? previous);
}

function permitted(requested, observed) {
  if (!isModelId(observed) || (requested && requested !== observed)) {
    const error = modelError(`The client did not confirm the requested model (${requested ?? "default"}; reported ${isModelId(observed) ? observed : "unavailable"}).`);
    error.modelMismatch = true;
    error.reportedModel = isModelId(observed) ? observed : null;
    throw error;
  }
  return observed;
}

function scopedCodexConfig(cwd, url, tools) {
  return ['approval_policy="never"', 'agents.enabled=false', 'features.multi_agent=false', 'features.apps=false',
    'features.hooks=false', 'features.memories=false', 'features.goals=false', 'features.view_image=false',
    'features.request_permissions_tool=false', 'features.code_mode.enabled=false', 'features.shell_tool=false',
    'features.unified_exec=false', 'web_search="disabled"', 'project_doc_max_bytes=0', 'default_permissions="harness-role"',
    'permissions.harness-role.extends=":read-only"', 'permissions.harness-role.network.enabled=false',
    `permissions.harness-role.filesystem={":root"="deny",${JSON.stringify(cwd)}="read"}`,
    `mcp_servers={harness={url=${JSON.stringify(url)},enabled_tools=${JSON.stringify(tools)}}}`, 'shell_environment_policy.inherit="none"'];
}

async function codexServer(cli, config, options, callback) {
  const { child, cleanup } = openModelProcess(cli.executable, [...cli.prefix, ...config.flatMap(value => ["-c", value]), "app-server", "--stdio", "--strict-config"], {
    cwd: options.cwd, env: { ...codexModelEnvironment(), HARNESS_ROLE_CAPABILITY: randomUUID() },
  });
  const server = new AppServer(child);
  const identity = { pid: child.pid, nonce: randomUUID() };
  let registered = false;
  let killTimer;
  const stop = () => {
    if (!options.interrupt?.(server)) { child.kill(); return; }
    killTimer = setTimeout(() => child.kill(), 10000);
  };
  options.signal.addEventListener("abort", stop, { once: true });
  try {
    if (!child.pid) throw modelError("Codex did not start.");
    await options.onSpawn?.(identity);
    registered = true;
    options.signal.throwIfAborted();
    await server.request("initialize", { clientInfo: { name: "stagekeeper-role", version: "1" } });
    return await callback(server);
  } finally {
    clearTimeout(killTimer);
    options.signal.removeEventListener("abort", stop);
    await server.close();
    try { if (registered && (!options.isSettled || options.isSettled())) await options.onSettled?.(identity); }
    finally { cleanup(); }
  }
}

async function requireApiKeyAccount(server) {
  const result = await server.request("account/read", { refreshToken: false });
  if (result.account?.type !== "apiKey") {
    throw Object.assign(new Error("The selected Codex profile has no API-key login."), { code: "codex-api-login-required" });
  }
  return result.account.type;
}

export async function checkCodexApiLogin(cwd, signal = AbortSignal.timeout(20000)) {
  return codexServer(codexExecutable(), [], { cwd, signal }, requireApiKeyAccount);
}

async function codexTurn(options, cli) {
  const { cwd, url, tools, model, signal } = options;
  const config = scopedCodexConfig(cwd, url, tools);
  options.onPhase?.("client-config");
  const inherited = await codexServer(cli, config, options, async server => {
    const { config: base } = await server.request("config/read", { cwd, includeLayers: false });
    return inheritedPolicyOverrides(base, url, tools, 900);
  });
  let requestedTurn = false, terminal = false, activeThread, activeTurn, failureNotification;
  const interrupt = server => {
    if (!activeThread || !activeTurn || terminal) return false;
    void server.request("turn/interrupt", { threadId: activeThread, turnId: activeTurn }).catch(() => {});
    return true;
  };
  return codexServer(cli, [...config, ...inherited], { ...options, interrupt, isSettled: () => !requestedTurn || terminal }, async server => {
    const { config: effective } = await server.request("config/read", { cwd, includeLayers: false });
    assertRolePolicy(effective, { ":root": "deny", [cwd]: "read" }, url, "pm", true, false, false, tools, 900);
    if (effective.forced_login_method === "api" && (effective.model_provider ?? "openai") === "openai") {
      options.onPhase?.("account-read");
      await requireApiKeyAccount(server);
    }
    const inventory = await server.request("skills/list", { cwds: [cwd], forceReload: true });
    const skills = (inventory.data ?? []).flatMap(entry => entry.skills ?? []);
    options.onPhase?.("select-model");
    const thread = await server.request("thread/start", { cwd, ephemeral: true, ...(model ? { model } : {}),
      baseInstructions: options.instructions, config: { "skills.config": skills.map(skill => ({ path: skill.path, enabled: false })) } });
    const threadId = thread.thread?.id, observed = permitted(model, thread.model);
    if (!threadId) throw modelError("Missing Codex thread identity.");
    activeThread = threadId;
    const reports = [];
    const completed = Promise.withResolvers();
    void completed.promise.catch(() => {});
    const listener = event => {
      if (event.method === "transport/error") return completed.reject(modelError("Codex transport closed before completion."));
      if (event.params?.threadId !== threadId) return;
      if (event.method === "error" && event.params.willRetry === false && typeof event.params.turnId === "string") {
        failureNotification = { turnId: event.params.turnId, details: codexFailureDetails(event.params.error?.codexErrorInfo) };
      }
      if (event.method === "model/rerouted" && event.params.toModel !== observed) {
        options.revoke();
        completed.reject(modelError("Codex rerouted this turn to another model."));
      }
      const item = event.params?.item;
      if (event.method === "item/completed" && item?.type === "agentMessage" && item.phase !== "commentary") reports.push(item.text);
      if (event.method === "turn/completed") {
        terminal = true; options.onTerminal?.();
        if (event.params.turn?.status === "completed") completed.resolve(event.params.turn.id);
        else completed.reject(failedCodexTurn(event.params.turn, failureNotification));
      }
    };
    server.listeners.add(listener);
    try {
      await options.admit(observed, model);
      signal.throwIfAborted();
      requestedTurn = true; options.onTurn?.();
      const { turn } = await server.request("turn/start", { threadId, input: [{ type: "text", text: options.prompt }] });
      activeTurn = turn?.id;
      if (activeTurn) options.onAccepted?.();
      if (signal.aborted) interrupt(server);
      if (!turn?.id || await completed.promise !== turn.id) throw modelError("Codex completion identity changed.");
      return { model: observed, id: threadId, report: reports.join("\n") };
    } finally {
      options.revoke();
      server.listeners.delete(listener);
    }
  });
}

async function claudeTurn(options, cli) {
  const { cwd, tools, model, signal } = options;
  const names = tools.map(name => "mcp__harness__" + name);
  const sessionId = randomUUID(), initId = randomUUID();
  const args = ["-p", "--restricted", "--setting-sources", "", "--settings", '{"disableAllHooks":true}', "--strict-mcp-config",
    "--mcp-config", JSON.stringify({ mcpServers: { harness: { type: "http", url: options.url } } }),
    "--tools", "", "--allowedTools", ...names, "--no-session-persistence", "--disable-slash-commands",
    "--permission-mode", "dontAsk", "--permission-prompts", "none",
    "--session-id", sessionId, ...(model ? ["--model", model] : []), "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"];
  const { child, cleanup } = openModelProcess(cli.executable, [...cli.prefix, ...args], {
    cwd, env: claudeModelEnvironment(), systemPrompt: options.instructions,
  });
  child.stderr.resume();
  child.stdin.on("error", () => child.kill());
  const lines = createInterface({ input: child.stdout }), identity = { pid: child.pid, nonce: randomUUID() };
  const closed = new Promise(resolve => child.once("close", resolve));
  child.once("error", () => child.stdin.destroy());
  const stop = () => child.kill();
  signal.addEventListener("abort", stop, { once: true });
  let accepted = false;
  let expected, observed, registered = false, initialized = false, terminal = false, result;
  try {
    if (!child.pid) throw modelError("Claude Code did not start.");
    await options.onSpawn?.(identity);
    registered = true;
    signal.throwIfAborted();
    child.stdin.write(JSON.stringify({ type: "control_request", request_id: initId, request: { subtype: "initialize" } }) + "\n");
    for await (const line of lines) {
      signal.throwIfAborted();
      if (line.length > 2_000_000) throw modelError("Claude Code event exceeded its limit.");
      const event = JSON.parse(line);
      if (event.type === "control_response" && event.response?.request_id === initId) {
        if (initialized || event.response.subtype !== "success") throw modelError("Claude Code initialization refused.");
        const models = event.response.response?.models;
        if (!Array.isArray(models)) throw modelError("Claude Code did not return its model list.");
        expected = model ? (models.find(candidate => candidate.value === model)?.resolvedModel ?? model) : null;
        if (expected !== null && !isModelId(expected)) throw modelError("Claude Code model selection is unavailable.");
        initialized = true; options.onTurn?.();
        child.stdin.end(JSON.stringify({ type: "user", session_id: sessionId, parent_tool_use_id: null, message: { role: "user", content: options.prompt } }) + "\n");
      }
      if (event.type === "system" && event.subtype === "init") {
        if (!initialized || observed || event.session_id !== sessionId || !isDeepStrictEqual(event.tools?.slice().sort(), names.slice().sort())
          || event.mcp_servers?.length !== 1 || event.mcp_servers[0].name !== "harness" || event.mcp_servers[0].status !== "connected") {
          throw modelError("Claude Code role tool inventory or session differs.");
        }
        observed = permitted(expected, event.model);
        await options.admit(observed, expected);
      }
      if (event.type === "assistant") {
        if (event.message?.model === "<synthetic>") throw modelError("Claude Code returned a local error before the model completed.");
        if (!observed || event.session_id !== sessionId) throw modelError("Claude Code assistant session differs.");
        permitted(observed, event.message?.model);
        if (!accepted) { accepted = true; options.onAccepted?.(); }
        for (const block of event.message.content) {
          if (block.type === "tool_use") options.admitTool?.(block.id, block.name, block.input);
        }
      }
      if (event.type === "result") {
        if (event.session_id === sessionId) { terminal = true; options.onTerminal?.(); }
        if (event.session_id !== sessionId || !observed || event.is_error || event.subtype !== "success"
          || !isDeepStrictEqual(Object.keys(event.modelUsage ?? {}), [observed])) throw modelError("Claude Code did not confirm the selected model.");
        if (!accepted) { accepted = true; options.onAccepted?.(); }
        result = { model: observed, id: sessionId, report: event.result };
      }
    }
    if (await closed !== 0 || !result) throw modelError("Claude Code role did not complete.");
    return result;
  } finally {
    options.revoke();
    signal.removeEventListener("abort", stop);
    child.stdin.end();
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await closed;
    lines.close();
    try { if (registered && (!initialized || terminal)) await options.onSettled?.(identity); }
    finally { cleanup(); }
  }
}

function resolveModelClient(client) {
  return client === "codex" ? codexExecutable() : { executable: claudeExecutable(), prefix: [] };
}

export async function runIsolatedModelTurn(options, resolveClient = resolveModelClient) {
  if (!["claude", "codex"].includes(options.client) || (options.model !== null && !isModelId(options.model))) throw modelError("Invalid client or model.");
  const signal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(options.timeoutMs)]) : AbortSignal.timeout(options.timeoutMs);
  signal.throwIfAborted();
  const input = { ...options, signal };
  options.onPhase?.("client-launch");
  const cli = resolveClient(options.client);
  return options.client === "claude" ? claudeTurn(input, cli) : codexTurn(input, cli);
}

export async function discoverCodexModels(cwd, signal = AbortSignal.timeout(20000)) {
  return codexServer(codexExecutable(), [], { cwd, signal }, async server => {
    const models = new Set(), cursors = new Set();
    let cursor = null;
    do {
      const page = await server.request("model/list", { limit: 100, cursor });
      for (const entry of page.data) if (!entry.hidden && isModelId(entry.model)) models.add(entry.model);
      cursor = page.nextCursor;
      if (cursor && cursors.has(cursor)) throw new Error("Invalid model catalog cursor.");
      cursors.add(cursor);
    } while (cursor && models.size < 200);
    return [...models].slice(0, 200);
  });
}
