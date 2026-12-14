import { createHash, randomUUID } from "node:crypto";
import { closeSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, opendirSync, readSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

const MAX_FILE_BYTES = 1024 * 1024;
const MAX_SCAN_FILES = 1000;
const MAX_SCAN_BYTES = 16 * MAX_FILE_BYTES;
const MAX_PATH_LENGTH = 4096;
const READ_TOOLS = ["role_file_read", "role_file_list", "role_file_search"];
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const identity = stat => process.platform === "win32" ? String(stat.ino) : `${stat.dev}:${stat.ino}`;
const canonical = name => process.platform === "win32" ? name.toLowerCase() : name;
const expectedAbsentReads = new WeakSet();

export class RoleFileInputError extends Error {
  constructor(message = "Invalid read pagination. Use integer maxLines 1..500 and positive safe-integer startLine; follow nextLine for further pages. Correct parameters without changing target permissions.") { super(message); this.name = "RoleFileInputError"; }
}

export class RoleFileRevisionError extends Error {
  constructor() { super("File revision differs. Read the permitted file again, review its current content, and use the exact returned hash as expectedHash before retrying. No write was applied; existing permissions still apply."); this.name = "RoleFileRevisionError"; }
}

export class RolePathMissingError extends Error {
  constructor(previouslyObserved = false) {
    super("The permitted path does not exist. This is not a permission denial. When the current step authorizes a new file, role_file_write with expectedHash:null creates it and any missing parent directories. Otherwise report the required input as missing. Existing write permissions still apply.");
    this.name = "RolePathMissingError";
    if (previouslyObserved) Object.defineProperty(this, "previouslyObserved", { value: true });
  }
}

export function isInitialFileAbsence(error) {
  return error instanceof RolePathMissingError && error.previouslyObserved !== true;
}

export function expectedAbsentRead(target) {
  const result = Object.freeze({ path: target, exists: false, hash: null, text: "", startLine: 1, totalLines: 0, nextLine: null });
  expectedAbsentReads.add(result);
  return result;
}

export function isExpectedAbsentRead(result) {
  return expectedAbsentReads.has(result);
}

export function roleFileToolNames(agent) {
  if (["pm", "work-assigner"].includes(agent)) return [];
  return [...READ_TOOLS, "role_file_write"];
}

export function readPathForm(value) {
  if (typeof value !== "string") return "non-string";
  if (value.length > MAX_PATH_LENGTH) return "too-long";
  if (/\p{Cc}/u.test(value)) return "control";
  if (path.isAbsolute(value)) return "absolute";
  if (/[\\<>:"|?*]/.test(value) || /^(?:[~$]|%[^%]+%)/.test(value)) return "ambiguous";
  const ambiguousSegment = value.split("/").some(part => !part || part.trim() !== part || part.endsWith(".")
    || /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?: *\.|$)/i.test(part));
  return ambiguousSegment ? "ambiguous" : "relative";
}

export function isExactFilePath(value, target) {
  if (readPathForm(value) !== "absolute" || readPathForm(target) !== "absolute") return false;
  const windows = process.platform === "win32";
  const normalized = windows ? value.replaceAll("/", "\\") : value;
  const expected = windows ? target.replaceAll("/", "\\") : target;
  if (normalized !== expected || path.resolve(normalized) !== normalized) return false;
  const { root } = path.parse(normalized);
  if (normalized === root) return false;
  if (!windows) return !normalized.includes("\\");
  return /^[A-Za-z]:\\$/.test(root) && normalized.slice(root.length).split("\\").every(part =>
    !/[<>:"|?*]|[. ]$/.test(part) && !/^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?: *\.|$)/i.test(part));
}

export const codexDirectoryLookupInstructions = [
  "For working-tree files, read supplied file paths directly with role_file_read using their exact absolute paths.",
  'For discovery, start from a confirmed permitted absolute directory and descend only via returned paths with type "directory".',
  "Follow a non-null nextOffset, even when skipped is nonzero or incomplete is true. Treat unlisted entries as unresolved in those cases.",
  "If a directory is missing, return to a confirmed path and report any required input you cannot verify.",
  "When preparing to write the acceptance report, skip listing or creating its parent and skip placeholders. A permitted role_file_write creates any missing parents with the report.",
].join(" ");

const directoryListDescription = "List up to 200 permitted directory entries. A denied workspace is omitted.";

const schemas = {
  role_file_read: { description: "Read a permitted UTF-8 file, with line pagination and a SHA-256 for guarded editing. Absolute paths only. maxLines is 1..500 (default 200); follow nextLine to continue reading the complete file.", properties: { path: { type: "string" }, startLine: { type: "integer", minimum: 1 }, maxLines: { type: "integer", minimum: 1, maximum: 500 } }, required: ["path"] },
  role_file_list: { description: `${directoryListDescription} Use the nextOffset to continue.`, properties: { path: { type: "string" }, offset: { type: "integer", minimum: 0 } }, required: ["path"] },
  role_file_search: { description: "Search a nonempty literal string of 1..200 characters in permitted UTF-8 files in an absolute directory. Use role_file_list to discover files without a search string. Reports incomplete scans explicitly; never interprets a regex or shell command.", properties: { path: { type: "string" }, text: { type: "string", minLength: 1, maxLength: 200 }, offset: { type: "integer", minimum: 0 } }, required: ["path", "text"] },
  role_file_write: { description: "Write a permitted UTF-8 file. expectedHash must be the SHA-256 from a current read, or null for a new file. Managed and Git files remain protected, including absent paths.", properties: { path: { type: "string" }, content: { type: "string" }, expectedHash: { type: ["string", "null"] } }, required: ["path", "content", "expectedHash"] },
};

export function roleFileTools(agent, { correctReadPath = false } = {}) {
  const codexMainLoop = agent === "main-loop" && correctReadPath === true;
  return roleFileToolNames(agent).map(name => {
    const { description, properties, required } = schemas[name];
    const exposedProperties = name === "role_file_read" && codexMainLoop
      ? { ...properties, path: { ...properties.path, description: "Absolute path of a permitted file. Use a supplied absolute path as given. For resident_commit, use repository-relative paths." } }
      : properties;
    const exposedDescription = name === "role_file_list" && codexMainLoop ? `${directoryListDescription} ${codexDirectoryLookupInstructions}` : description;
    return { name, description: exposedDescription, inputSchema: { type: "object", properties: exposedProperties, required, additionalProperties: false } };
  });
}

export function createRoleFiles(filesystem, agent, { correctReadPath = false } = {}) {
  if (filesystem[":root"] !== "deny") throw new Error("Role file broker requires root denial");
  const rules = Object.entries(filesystem).filter(([name]) => !name.startsWith(":"))
    .map(([name, access]) => {
      if (!path.isAbsolute(name) || !["deny", "read", "write"].includes(access)) throw new Error("Invalid file policy");
      const pattern = /[*?]/.test(name);
      if (pattern && access === "write") throw new Error("Wildcard write permissions are unsupported");
      const normalized = canonical(path.resolve(name));
      if (pattern && process.platform !== "win32" && normalized.includes("\\")) throw new Error("Ambiguous wildcard permission path refused");
      const escapes = { "[": "[[]", "]": "[]]", "{": "[{]", "}": "[}]", "(": "[(]", ")": "[)]" };
      const glob = normalized.split(path.sep).join("/").replace(/[\[\]{}()]/g, character => escapes[character]);
      return { name: normalized, access, pattern, glob };
    }).sort((a, b) => b.name.length - a.name.length);
  const names = roleFileToolNames(agent);
  const observedFiles = new Set();
  let closed = false;

  function access(target) {
    const name = canonical(target);
    if (target.split(path.sep).some(part => [".ssh", ".aws", ".azure", ".npmrc", ".netrc", ".git-credentials"].includes(part.toLowerCase())
      || /^\.env(?:$|\.)/i.test(part) && part.toLowerCase() !== ".env.example")) return "deny";
    const constrained = rules.filter(rule => rule.pattern && (path.posix.matchesGlob(name.split(path.sep).join("/"), rule.glob)
      || rule.name.endsWith(path.sep + "**") && name === rule.name.slice(0, -3)));
    if (constrained.some(rule => rule.access === "deny")) return "deny";
    const permission = rules.find(rule => !rule.pattern && (name === rule.name || name.startsWith(rule.name.endsWith(path.sep) ? rule.name : rule.name + path.sep)))?.access ?? "deny";
    return permission === "write" && constrained.some(rule => rule.access === "read") ? "read" : permission;
  }

  function resolveTarget(name, write = false, snapshotIdentity = null) {
    if (typeof name !== "string" || name.length > MAX_PATH_LENGTH || !path.isAbsolute(name) || /[\x00-\x1f]/.test(name)) throw new Error("Absolute file path required");
    const target = path.resolve(name), parsed = path.parse(target);
    if (process.platform === "win32") {
      if (!/^[A-Za-z]:\\$/.test(parsed.root) || name.startsWith("\\\\")) throw new Error("Device and network paths refused");
      for (const part of name.slice(parsed.root.length).split(/[\\/]/)) {
        if (part === "." || part === ".." || /[<>:"|?*]/.test(part) || /[. ]$/.test(part)
          || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)) throw new Error("Ambiguous Windows path refused");
      }
    }
    if (access(target) === "deny" || (write && access(target) !== "write")) throw new Error("File permission refused");
    let nativeExact = false;
    try {
      nativeExact = canonical(realpathSync.native(target)) === canonical(target);
    } catch (error) { if (error.code !== "ENOENT") throw error; }
    let current = parsed.root, existing = parsed.root;
    for (const segment of target.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
      current = path.join(current, segment);
      try {
        const stat = lstatSync(current, { bigint: true });
        if (stat.isSymbolicLink()) throw new Error("File alias refused");
        if (current === target && snapshotIdentity && (stat.dev !== snapshotIdentity.dev || stat.ino !== snapshotIdentity.ino || stat.nlink !== snapshotIdentity.nlink)) throw new Error("Snapshot hardlink identity changed");
        if (stat.isFile() && stat.nlink !== 1n && (write || current !== target || !snapshotIdentity
          || stat.dev !== snapshotIdentity.dev || stat.ino !== snapshotIdentity.ino || stat.nlink !== snapshotIdentity.nlink)) throw new Error("Hard-linked file refused");
        existing = current;
      } catch (error) { if (error.code !== "ENOENT") throw error; }
    }
    if (!nativeExact && canonical(realpathSync(existing)) !== canonical(existing)) throw new Error("File alias refused");
    return target;
  }

  function existingStat(target) {
    try { return lstatSync(target, { bigint: true }); }
    catch (error) { if (error.code === "ENOENT") throw new RolePathMissingError(observedFiles.has(canonical(target))); throw error; }
  }

  function read(target) {
    resolveTarget(target);
    const before = existingStat(target);
    if (!before.isFile() || before.size > BigInt(MAX_FILE_BYTES)) throw new Error("Text file too large or unsupported");
    const descriptor = openSync(target, "r");
    try {
      if (identity(fstatSync(descriptor, { bigint: true })) !== identity(before)) throw new Error("File changed while opening");
      const buffer = Buffer.alloc(MAX_FILE_BYTES + 1); let length = 0, count;
      while (length < buffer.length && (count = readSync(descriptor, buffer, length, buffer.length - length, null)) > 0) length += count;
      const bytes = buffer.subarray(0, length);
      resolveTarget(target);
      const after = lstatSync(target, { bigint: true });
      if (bytes.length > MAX_FILE_BYTES || identity(after) !== identity(before) || after.mtimeNs !== before.mtimeNs || after.size !== before.size) throw new Error("File changed while reading");
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (text.includes("\0")) throw new Error("Binary file refused");
      return { text, hash: digest(bytes), bytes: bytes.length, identity: identity(after) };
    } finally { closeSync(descriptor); }
  }

  function entries(target, deadline = Date.now() + 5000) {
    resolveTarget(target);
    if (!existingStat(target).isDirectory()) throw new Error("Directory required");
    const directory = opendirSync(target), found = []; let incomplete = false, skipped = 0;
    try {
      let entry;
      while ((entry = directory.readSync())) {
        found.push(entry.name);
        if (found.length > 10000) throw new Error("Directory too large");
        if (Date.now() > deadline) { incomplete = true; break; }
      }
    } finally { directory.closeSync(); }
    found.sort();
    const items = [];
    for (const name of found) {
      if (Date.now() > deadline) { incomplete = true; break; }
      const child = path.join(target, name);
      if (access(child) === "deny") continue;
      try {
        resolveTarget(child);
        const stat = lstatSync(child);
        if (!stat.isDirectory() && !stat.isFile()) { skipped++; continue; }
        items.push({ path: child, type: stat.isDirectory() ? "directory" : "file" });
      } catch { skipped++; }
    }
    return { items, skipped, incomplete };
  }

  function write(target, args) {
    resolveTarget(target, true);
    if (typeof args.content !== "string" || Buffer.byteLength(args.content, "utf8") > MAX_FILE_BYTES || args.content.includes("\0")) throw new Error("Invalid guarded text write");
    if (args.expectedHash !== null && !/^[a-f0-9]{64}$/.test(args.expectedHash ?? "")) throw new RoleFileInputError("expectedHash must be the exact 64-character lowercase SHA-256 from a current read, or null for a new file. Correct the input without changing target permissions.");
    const previous = existsSync(target) ? read(target) : null;
    if ((previous?.hash ?? null) !== args.expectedHash) throw new RoleFileRevisionError();
    mkdirSync(path.dirname(target), { recursive: true });
    resolveTarget(target, true);
    const temporary = path.join(path.dirname(target), `.harness-role-${randomUUID()}.tmp`);
    const descriptor = openSync(temporary, "wx", 0o600);
    let renamed = false, open = true;
    const own = identity(fstatSync(descriptor, { bigint: true }));
    try {
      writeFileSync(descriptor, args.content, "utf8");
      closeSync(descriptor); open = false;
      resolveTarget(target, true);
      const current = existsSync(target) ? read(target) : null;
      if ((current?.hash ?? null) !== args.expectedHash || (current?.identity ?? null) !== (previous?.identity ?? null)) throw new Error("File revision changed during write");
      if (identity(lstatSync(temporary, { bigint: true })) !== own) throw new Error("Temporary file ownership changed");
      renameSync(temporary, target); renamed = true;
      return { path: target, hash: digest(Buffer.from(args.content, "utf8")), bytes: Buffer.byteLength(args.content, "utf8") };
    } finally {
      if (open) closeSync(descriptor);
      if (!renamed && existsSync(temporary) && identity(lstatSync(temporary, { bigint: true })) === own) unlinkSync(temporary);
    }
  }

  return {
    tools: roleFileTools(agent, { correctReadPath }),
    permission: access,
    resolveRead(name, snapshotIdentity = null) { if (closed) throw new Error("Role file broker closed"); return resolveTarget(name, false, snapshotIdentity); },
    close() { closed = true; observedFiles.clear(); },
    call(name, args) {
      if (closed || !names.includes(name) || !args || Array.isArray(args) || typeof args !== "object") throw new Error("Role file operation unavailable");
      const schema = schemas[name];
      if (Object.keys(args).some(key => !Object.hasOwn(schema.properties, key)) || schema.required.some(key => !Object.hasOwn(args, key))) throw new RoleFileInputError("Unexpected file arguments. Supply the required fields and only the documented fields for this tool; correct inputs without changing target permissions.");
      if (name === "role_file_read" && agent === "main-loop" && correctReadPath === true && readPathForm(args.path) === "relative") {
        throw new RoleFileInputError("Use the permitted absolute file path and retry role_file_read. Use repository-relative paths for resident_commit.");
      }
      const target = resolveTarget(args.path, name === "role_file_write");
      if (name === "role_file_write") {
        const result = write(target, args);
        observedFiles.add(canonical(target));
        return result;
      }
      if (name === "role_file_read") {
        const start = args.startLine ?? 1, count = args.maxLines ?? 200;
        if (!Number.isSafeInteger(start) || start < 1 || !Number.isInteger(count) || count < 1 || count > 500) throw new RoleFileInputError();
        const file = read(target), lines = file.text.split(/\r?\n/), selected = lines.slice(start - 1, start - 1 + count).join("\n");
        if (Buffer.byteLength(selected, "utf8") > 65536) throw new Error("Read page too large");
        observedFiles.add(canonical(target));
        return { path: target, hash: file.hash, text: selected, startLine: start, totalLines: lines.length, nextLine: start - 1 + count < lines.length ? start + count : null };
      }
      const offset = args.offset ?? 0;
      if (!Number.isSafeInteger(offset) || offset < 0) throw new RoleFileInputError("Invalid scan pagination. offset must be a non-negative safe integer; follow nextOffset for additional permitted entries.");
      if (name === "role_file_list") {
        const found = entries(target);
        return { entries: found.items.slice(offset, offset + 200), skipped: found.skipped, incomplete: found.incomplete || found.skipped > 0,
          nextOffset: !found.incomplete && offset + 200 < found.items.length ? offset + 200 : null };
      }
      if (typeof args.text !== "string" || !args.text || args.text.length > 200) throw new RoleFileInputError("Literal search text required: supply a nonempty string of 1..200 characters. Use role_file_list to discover permitted files, then read or search them. This tool searches literal text, not regexes; correct inputs without changing target permissions.");
      const matches = []; let files = 0, bytes = 0, skipped = 0, directories = 0, visited = 0, incomplete = false, truncatedFile = null;
      const deadline = Date.now() + 5000;
      function visit(directory) {
        if (++directories > 2000 || Date.now() > deadline) { incomplete = true; return; }
        const listing = entries(directory, deadline); skipped += listing.skipped;
        if (listing.incomplete) incomplete = true;
        for (const entry of listing.items) {
          if (Date.now() > deadline) { incomplete = true; break; }
          if (files >= MAX_SCAN_FILES || bytes >= MAX_SCAN_BYTES || matches.length >= 200) { incomplete = true; break; }
          if (entry.type === "directory") { visit(entry.path); if (incomplete) break; continue; }
          if (visited++ < offset) continue;
          files++;
          let file;
          try { file = read(entry.path); } catch { skipped++; continue; }
          bytes += file.bytes;
          const lines = file.text.split(/\r?\n/);
          for (let index = 0; index < lines.length; index++) {
            if (lines[index].includes(args.text)) matches.push({ path: entry.path, line: index + 1, text: lines[index].slice(0, 500) });
            if (matches.length >= 200) { incomplete = true; truncatedFile = entry.path; break; }
          }
        }
      }
      visit(target);
      return { matches, files, skipped, incomplete: incomplete || skipped > 0, truncatedFile, nextOffset: incomplete && files ? offset + files : null };
    },
  };
}
