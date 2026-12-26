#!/usr/bin/env node

// src/server/context-config.ts
import { applyEdits, modify, parseTree } from "jsonc-parser";
import { access, mkdir, open, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
var MANAGED = [
  ["compaction", "auto"],
  ["compaction", "background"],
  ["compaction", "buffer"],
  ["compaction", "keep", "tokens"],
  ["tool_output", "max_bytes"],
  ["tool_output", "max_lines"]
];
var ABSENT = Symbol("absent");
var keyOf = (p) => p.join(".");
var isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
var clone = (v) => structuredClone(v);
var encode = (v) => v === ABSENT || v === void 0 ? { absent: true } : { value: clone(v) };
var decode = (v) => isObj(v) && v.absent === true ? ABSENT : isObj(v) ? clone(v.value) : ABSENT;
function valueAt(root, p) {
  let cur = root;
  for (const k of p) {
    if (!isObj(cur) || !Object.prototype.hasOwnProperty.call(cur, k)) return ABSENT;
    cur = cur[k];
  }
  return cur === void 0 ? ABSENT : clone(cur);
}
function equal(a, b) {
  if (a === ABSENT || b === ABSENT) return a === b;
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => equal(v, b[i]));
  if (isObj(a) && isObj(b)) {
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => equal(a[k], b[k]));
  }
  return false;
}
function globalConfigDir(env = process.env, home = os.homedir()) {
  return env.OPENCODE_CONFIG_DIR || path.join(env.XDG_CONFIG_HOME || path.join(home, ".config"), "opencode");
}
function baselinePath(dir) {
  return path.join(dir, "flash-presets-config-baseline.json");
}
async function exists(file) {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}
async function sleep(ms) {
  await new Promise((r) => setTimeout(r, ms));
}
async function withLock(target, fn) {
  const lock = target + ".flash-presets.lock";
  const deadline = Date.now() + 5e3;
  let handle;
  while (!handle) {
    try {
      handle = await open(lock, "wx", 384);
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      try {
        const s = await stat(lock);
        if (Date.now() - s.mtimeMs > 3e4) {
          await unlink(lock);
          continue;
        }
      } catch {
      }
      if (Date.now() > deadline) throw Object.assign(new Error("\u7B49\u5F85\u914D\u7F6E\u9501\u8D85\u65F6"), { code: "conflict" });
      await sleep(35);
    }
  }
  try {
    return await fn();
  } finally {
    try {
      await handle.close();
    } catch {
    }
    try {
      await unlink(lock);
    } catch {
    }
  }
}
async function atomicWrite(file, data) {
  await mkdir(path.dirname(file), { recursive: true, mode: 448 });
  const tmp = file + "." + process.pid + "." + Date.now() + ".tmp";
  await writeFile(tmp, data, { encoding: "utf8", mode: 384, flag: "wx" });
  try {
    await rename(tmp, file);
  } catch (error) {
    try {
      await unlink(tmp);
    } catch {
    }
    throw error;
  }
}
function err(code, message, p) {
  return { ok: false, error: { code, message, ...p ? { path: p } : {} } };
}
async function readJson(file, fallback) {
  let text;
  try {
    text = await readFile(file, "utf8");
  } catch (e) {
    if (e?.code === "ENOENT") return { ok: true, value: fallback, exists: false };
    return err("permission", e?.message || String(e), file);
  }
  const errors = [];
  const root = parseTree(text, errors, { allowTrailingComma: true, disallowComments: false });
  if (errors.length || root === void 0) return err("invalid_json", "\u914D\u7F6E\u6587\u4EF6\u4E0D\u662F\u6709\u6548\u7684 JSONC: " + (errors[0]?.error ?? "unknown"), file);
  const value2 = {};
  const parsed = (await import("jsonc-parser")).parse(text, [], { allowTrailingComma: true, disallowComments: false });
  return { ok: true, value: parsed ?? {}, exists: true };
}
async function pickConfig(dir) {
  const jsonc = path.join(dir, "opencode.jsonc"), json = path.join(dir, "opencode.json");
  const hc = await exists(jsonc), hj = await exists(json);
  if (hc && hj) return { file: jsonc, warnings: ["\u540C\u65F6\u5B58\u5728 opencode.json \u4E0E opencode.jsonc\uFF1B\u672C\u7F16\u8F91\u5668\u53EA\u5199\u5165 opencode.jsonc\uFF0C\u8BF7\u786E\u8BA4\u5BBF\u4E3B\u5B9E\u9645\u8BFB\u53D6\u7684\u5C42"] };
  if (hc) return { file: jsonc, warnings: [] };
  if (hj) return { file: json, warnings: [] };
  return { file: json, warnings: ["\u5C1A\u65E0\u5168\u5C40\u7528\u6237\u914D\u7F6E\uFF0C\u5C06\u521B\u5EFA opencode.json"] };
}
function parseBuffer(buffer) {
  if (typeof buffer === "string" && /^([1-9]\d?(\.\d+)?)%$/.test(buffer)) {
    const n = 100 - Number.parseFloat(buffer);
    return { thresholdPercent: Number.isFinite(n) ? Math.round(n * 100) / 100 : null, buffer };
  }
  return { thresholdPercent: null, buffer: typeof buffer === "number" || typeof buffer === "string" ? buffer : null };
}
function toContextConfig(root) {
  const c = isObj(root?.compaction) ? root.compaction : {};
  const t = isObj(root?.tool_output) ? root.tool_output : {};
  const b = parseBuffer(c.buffer);
  return { thresholdPercent: b.thresholdPercent, buffer: b.buffer, auto: typeof c.auto === "boolean" ? c.auto : null, background: typeof c.background === "boolean" ? c.background : null, keepTokens: typeof c.keep?.tokens === "number" ? c.keep.tokens : null, toolOutputMaxBytes: typeof t.max_bytes === "number" ? t.max_bytes : null, toolOutputMaxLines: typeof t.max_lines === "number" ? t.max_lines : null };
}
function validatePatch(patch) {
  if (!isObj(patch)) return { ok: false, error: "\u8865\u4E01\u5FC5\u987B\u662F\u5BF9\u8C61" };
  const out = {};
  const intOrNull = (k, v, min, max) => {
    if (v === null) return;
    if (typeof v !== "number" || !Number.isSafeInteger(v) || v < min || v > max) throw new Error(k + " \u5FC5\u987B\u662F " + min + "\u2013" + max + " \u7684\u6574\u6570\uFF0C\u6216 null \u7EE7\u627F\u5BBF\u4E3B");
  };
  try {
    for (const [k, v] of Object.entries(patch)) {
      if (["__proto__", "constructor", "prototype"].includes(k)) throw new Error("\u4E0D\u5B89\u5168\u7684\u5B57\u6BB5");
      if (k === "thresholdPercent") {
        if (v !== null) {
          if (typeof v !== "number" || !Number.isFinite(v) || v < 10 || v > 95) throw new Error("thresholdPercent \u5FC5\u987B\u5728 10\u201395 \u4E4B\u95F4");
          out.buffer = v === null ? null : String(Math.round((100 - v) * 100) / 100) + "%";
        } else out.buffer = null;
      } else if (k === "auto" || k === "background") {
        if (v !== null && typeof v !== "boolean") throw new Error(k + " \u5FC5\u987B\u662F\u5E03\u5C14\u503C\u6216 null");
        out[k] = v;
      } else if (k === "keepTokens") {
        intOrNull(k, v, 0, 5e5);
        out.keepTokens = v;
      } else if (k === "toolOutputMaxBytes") {
        intOrNull(k, v, 256, 10 * 1024 * 1024);
        out.toolOutputMaxBytes = v;
      } else if (k === "toolOutputMaxLines") {
        intOrNull(k, v, 1, 2e5);
        out.toolOutputMaxLines = v;
      } else throw new Error("\u4E0D\u652F\u6301\u7684\u4E0A\u4E0B\u6587\u5B57\u6BB5: " + k);
    }
    return { ok: true, value: out };
  } catch (e) {
    return { ok: false, error: e?.message || String(e) };
  }
}
var NATIVE_KEYS = {
  buffer: [["compaction", "buffer"], "buffer"],
  auto: [["compaction", "auto"], "auto"],
  background: [["compaction", "background"], "background"],
  keepTokens: [["compaction", "keep", "tokens"], "keepTokens"],
  toolOutputMaxBytes: [["tool_output", "max_bytes"], "toolOutputMaxBytes"],
  toolOutputMaxLines: [["tool_output", "max_lines"], "toolOutputMaxLines"]
};
var ContextConfigManager = class {
  dir;
  env;
  constructor(options = {}) {
    this.env = options.env ?? process.env;
    this.dir = options.configDir ?? globalConfigDir(this.env);
  }
  async projectWarnings(workspace) {
    const out = [];
    if (this.env.OPENCODE_CONFIG) out.push("\u8BBE\u7F6E\u4E86 OPENCODE_CONFIG\uFF1B\u663E\u5F0F\u914D\u7F6E\u5C42\u4F18\u5148\u4E8E\u672C\u9875\u5199\u5165\u7684\u5168\u5C40\u914D\u7F6E");
    if (!workspace) return out;
    let cur = path.resolve(workspace);
    const stop = path.parse(cur).root;
    while (true) {
      for (const rel of [".opencode/opencode.jsonc", ".opencode/opencode.json", ".opencode/opencode.jsonc", ".opencode/opencode.json"]) {
        const f = path.join(cur, rel);
        if (await exists(f)) out.push("\u68C0\u6D4B\u5230\u9879\u76EE\u914D\u7F6E " + f + "\uFF1A\u82E5\u5176\u4E2D\u8BBE\u7F6E\u4E86 compaction/tool_output\uFF0C\u5C06\u8986\u76D6\u5168\u5C40\u503C");
      }
      if (cur === stop) break;
      const up = path.dirname(cur);
      if (up === cur) break;
      cur = up;
    }
    return [...new Set(out)];
  }
  async read(workspace) {
    const pick = await pickConfig(this.dir);
    try {
      const parsed = await readJson(pick.file, {});
      if (!parsed.ok) return parsed;
      return { ok: true, config: toContextConfig(parsed.value), path: pick.file, warnings: [...pick.warnings, ...await this.projectWarnings(workspace)], baseline: await exists(baselinePath(this.dir)) };
    } catch (e) {
      return err(e?.code === "EACCES" || e?.code === "EPERM" ? "permission" : "internal", e?.message || String(e), pick.file);
    }
  }
  async readBaseline(file) {
    try {
      const raw = JSON.parse(await readFile(baselinePath(this.dir), "utf8"));
      return raw?.configPath === file && raw?.version === 1 ? raw : void 0;
    } catch {
      return void 0;
    }
  }
  async update(patch) {
    const valid = validatePatch(patch);
    if (!valid.ok) return err("invalid", valid.error);
    if (Object.keys(valid.value).length === 0) return err("invalid", "\u6CA1\u6709\u8981\u66F4\u65B0\u7684\u5B57\u6BB5");
    const pick = await pickConfig(this.dir);
    try {
      return await withLock(pick.file, async () => {
        const parsed = await readJson(pick.file, {});
        if (!parsed.ok) return parsed;
        const text = parsed.exists ? await readFile(pick.file, "utf8") : "";
        let baseline = await this.readBaseline(pick.file);
        if (baseline) {
          for (const p of MANAGED) {
            const k = keyOf(p);
            if (!(k in baseline.lastWritten)) continue;
            const cur = valueAt(parsed.value, p), expected = decode(baseline.lastWritten[k]);
            if (!equal(cur, expected)) return err("conflict", "\u5B57\u6BB5 " + k + " \u5DF2\u88AB\u5916\u90E8\u4FEE\u6539\uFF1B\u62D2\u7EDD\u8986\u76D6\u3002\u53EF\u5148\u6062\u590D\u539F\u503C\u6216\u6E05\u9664\u57FA\u7EBF\u540E\u91CD\u8BD5", pick.file);
          }
        } else {
          baseline = { version: 1, configPath: pick.file, original: {}, lastWritten: {}, written: [] };
          for (const p of MANAGED) {
            const k = keyOf(p);
            const original = encode(valueAt(parsed.value, p));
            baseline.original[k] = original;
            baseline.lastWritten[k] = clone(original);
          }
        }
        let nextText = parsed.exists ? text : "{}\n";
        const operations = [];
        for (const [k, v] of Object.entries(valid.value)) {
          const [p] = NATIVE_KEYS[k];
          operations.push({ path: p, value: v });
        }
        for (const op of operations) nextText = applyEdits(nextText, modify(nextText, [...op.path], op.value === null ? void 0 : op.value, { formattingOptions: { insertSpaces: true, tabSize: 2, eol: "\n" } }));
        const errors = [];
        const checked = (await import("jsonc-parser")).parse(nextText, errors, { allowTrailingComma: true });
        if (errors.length || !isObj(checked)) return err("internal", "\u7F16\u8F91\u540E\u7684\u914D\u7F6E\u672A\u901A\u8FC7 JSONC \u590D\u6838\uFF0C\u672A\u5199\u5165", pick.file);
        await atomicWrite(pick.file, nextText.endsWith("\n") ? nextText : nextText + "\n");
        for (const op of operations) {
          const k = keyOf(op.path);
          baseline.lastWritten[k] = encode(op.value === null ? ABSENT : op.value);
          if (!baseline.written.includes(k)) baseline.written.push(k);
        }
        await atomicWrite(baselinePath(this.dir), JSON.stringify(baseline, null, 2) + "\n");
        return { ok: true, config: toContextConfig(checked), path: pick.file, warnings: ["\u5DF2\u5199\u5165\u5168\u5C40\u7528\u6237\u914D\u7F6E\uFF1B\u7531 OpenCode \u914D\u7F6E\u89C2\u5BDF\u5668\u70ED\u52A0\u8F7D\uFF0C\u5B9E\u9645\u89E6\u53D1\u8FD8\u53D7\u6A21\u578B\u7A97\u53E3\u4E0E\u66F4\u9AD8\u4F18\u5148\u7EA7\u914D\u7F6E\u5F71\u54CD", ...await this.projectWarnings()], baseline: true, reloadPending: true };
      });
    } catch (e) {
      return err(e?.code === "EACCES" || e?.code === "EPERM" ? "permission" : e?.code === "conflict" ? "conflict" : "internal", e?.message || String(e), pick.file);
    }
  }
  async restore() {
    const pick = await pickConfig(this.dir);
    try {
      return await withLock(pick.file, async () => {
        const baseline = await this.readBaseline(pick.file);
        if (!baseline) return err("not_found", "\u6CA1\u6709\u53EF\u6062\u590D\u7684\u63D2\u4EF6\u57FA\u7EBF", pick.file);
        const parsed = await readJson(pick.file, {});
        if (!parsed.ok) return parsed;
        for (const p of MANAGED) {
          const k = keyOf(p);
          if (!(k in baseline.lastWritten)) continue;
          if (!equal(valueAt(parsed.value, p), decode(baseline.lastWritten[k]))) return err("conflict", "\u5B57\u6BB5 " + k + " \u5728\u63D2\u4EF6\u5199\u5165\u540E\u53C8\u88AB\u4FEE\u6539\uFF1B\u4E3A\u907F\u514D\u8986\u76D6\u5916\u90E8\u7F16\u8F91\uFF0C\u672A\u6062\u590D", pick.file);
        }
        let nextText = await readFile(pick.file, "utf8");
        for (const p of MANAGED) {
          const k = keyOf(p);
          if (!(baseline.written ?? []).includes(k)) continue;
          const original = decode(baseline.original[k]);
          nextText = applyEdits(nextText, modify(nextText, [...p], original === ABSENT ? void 0 : original, { formattingOptions: { insertSpaces: true, tabSize: 2, eol: "\n" } }));
        }
        const errors = [];
        const checked = (await import("jsonc-parser")).parse(nextText, errors, { allowTrailingComma: true });
        if (errors.length || !isObj(checked)) return err("internal", "\u6062\u590D\u540E\u7684\u914D\u7F6E\u672A\u901A\u8FC7 JSONC \u590D\u6838\uFF0C\u672A\u5199\u5165", pick.file);
        await atomicWrite(pick.file, nextText.endsWith("\n") ? nextText : nextText + "\n");
        await unlink(baselinePath(this.dir));
        return { ok: true, config: toContextConfig(checked), path: pick.file, warnings: ["\u5DF2\u8FD8\u539F\u63D2\u4EF6\u63A5\u7BA1\u524D\u7684\u538B\u7F29\u4E0E\u5DE5\u5177\u8F93\u51FA\u5B57\u6BB5\uFF08\u4EC5\u9650\u4ECD\u7B49\u4E8E\u63D2\u4EF6\u4E0A\u6B21\u5199\u5165\u503C\u7684\u5B57\u6BB5\uFF09"], baseline: false, reloadPending: true };
      });
    } catch (e) {
      return err(e?.code === "EACCES" || e?.code === "EPERM" ? "permission" : e?.code === "conflict" ? "conflict" : "internal", e?.message || String(e), pick.file);
    }
  }
};

// src/cli/config.ts
function usage() {
  console.log("opencode-flash-presets-config <status|set|restore> [options]");
  console.log("  status [--json] [--workspace path]");
  console.log("  set --threshold 10..95|none --keep 0..500000|none --auto on|off|clear --background on|off|clear --tool-bytes N|none --tool-lines N|none");
  console.log("  restore");
}
function value(args, name) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : void 0;
}
function intOrNone(raw, min, max) {
  if (raw === void 0) return void 0;
  if (raw === "none" || raw === "clear") return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error("\u65E0\u6548\u6570\u503C " + raw + "\uFF08\u5141\u8BB8 " + min + "\u2013" + max + " \u6216 none\uFF09");
  return n;
}
function flag(raw) {
  if (raw === void 0) return void 0;
  if (raw === "on" || raw === "1" || raw === "true") return true;
  if (raw === "off" || raw === "0" || raw === "false") return false;
  if (raw === "clear" || raw === "inherit") return null;
  throw new Error("\u5F00\u5173\u53EA\u80FD\u662F on\u3001off\u3001clear");
}
async function main(args = process.argv.slice(2)) {
  const cmd = args[0];
  if (!cmd || cmd === "--help" || cmd === "-h") {
    usage();
    return 0;
  }
  const manager = new ContextConfigManager({ configDir: value(args, "--config-dir") });
  let result;
  if (cmd === "status") result = await manager.read(value(args, "--workspace"));
  else if (cmd === "restore") result = await manager.restore();
  else if (cmd === "set") {
    const patch = {};
    const threshold = value(args, "--threshold");
    if (threshold !== void 0) patch.thresholdPercent = intOrNone(threshold, 10, 95);
    const keep = value(args, "--keep");
    if (keep !== void 0) patch.keepTokens = intOrNone(keep, 0, 5e5);
    for (const [name, key] of [["--auto", "auto"], ["--background", "background"]]) {
      const v = flag(value(args, name));
      if (v !== void 0) patch[key] = v;
    }
    const bytes = value(args, "--tool-bytes");
    if (bytes !== void 0) patch.toolOutputMaxBytes = intOrNone(bytes, 256, 10485760);
    const lines = value(args, "--tool-lines");
    if (lines !== void 0) patch.toolOutputMaxLines = intOrNone(lines, 1, 2e5);
    if (!Object.keys(patch).length) throw new Error("set \u81F3\u5C11\u9700\u8981\u4E00\u4E2A\u5B57\u6BB5");
    result = await manager.update(patch);
  } else {
    usage();
    return 2;
  }
  if (args.includes("--json")) {
    console.log(JSON.stringify(result, null, 2));
    return result.ok ? 0 : 1;
  }
  if (!result.ok) {
    console.error("\u5931\u8D25 [" + result.error.code + "] " + result.error.message + (result.error.path ? " \u2014 " + result.error.path : ""));
    return 1;
  }
  console.log("\u914D\u7F6E: " + result.path);
  console.log("\u5DF2\u7528\u9608\u503C: " + (result.config.thresholdPercent === null ? "\u7EE7\u627F/\u975E\u767E\u5206\u6BD4" : result.config.thresholdPercent + "%") + "  buffer=" + String(result.config.buffer));
  console.log("\u81EA\u52A8\u538B\u7F29: " + String(result.config.auto) + "  \u540E\u53F0\u9884\u751F\u6210: " + String(result.config.background) + "  keep.tokens=" + String(result.config.keepTokens));
  console.log("tool_output: max_bytes=" + String(result.config.toolOutputMaxBytes) + " max_lines=" + String(result.config.toolOutputMaxLines));
  for (const w of result.warnings) console.log("\u63D0\u793A: " + w);
  return 0;
}
if (process.argv[1] && /cli-config\.(?:js|ts)$/.test(process.argv[1])) main().then((code) => {
  process.exitCode = code;
}).catch((e) => {
  console.error(e?.message || String(e));
  process.exitCode = 1;
});
export {
  main
};
//# sourceMappingURL=cli-config.js.map
