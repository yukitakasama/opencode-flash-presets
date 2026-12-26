// src/server/index.ts
import { Plugin } from "@opencode/plugin";
import { readFileSync } from "node:fs";
import path4 from "node:path";
import { fileURLToPath } from "node:url";

// src/rpc.ts
import { Rpc } from "@opencode/plugin/rpc";

// src/shared/types.ts
var PLUGIN_ID = "flash-presets";
var RPC_ID = "flash-presets";
var SETTINGS_VERSION = 1;
var PRESETS = [
  { id: "flash-lean-v3-5", name: "\u7CBE\u7B80\xB7\u6DF7\u5408 v3.5\uFF08lean-v3.5\uFF09", file: "lean-v35.md", defaultThreshold: 0.25 },
  { id: "flash-lean-v3-5-balance", name: "\u7CBE\u7B80\xB7\u6DF7\u5408 v3.5 balance", file: "balance-v35.md", defaultThreshold: 0.35 }
];

// src/rpc.ts
var Obj = { type: "object", additionalProperties: true };
var empty = { type: "object", additionalProperties: false };
var sessionInput = { type: "object", properties: { sessionID: { type: "string" } }, required: ["sessionID"], additionalProperties: false };
var FlashPresetsRpc = Rpc.define({
  id: RPC_ID,
  methods: {
    getSettings: { input: empty, output: Obj, errors: { unavailable: Obj } },
    updateFeatures: { input: { type: "object", properties: { patch: Obj }, required: ["patch"], additionalProperties: false }, output: Obj, errors: { invalid: Obj, locked: Obj } },
    resetSettings: { input: empty, output: Obj },
    getContextConfig: { input: { type: "object", properties: { workspace: { type: "string" } }, additionalProperties: false }, output: Obj },
    updateContextConfig: { input: { type: "object", properties: { workspace: { type: "string" }, patch: Obj }, required: ["patch"], additionalProperties: false }, output: Obj },
    restoreContextConfig: { input: empty, output: Obj },
    getPlanMode: { input: sessionInput, output: Obj },
    setPlanMode: { input: { type: "object", properties: { sessionID: { type: "string" }, mode: { type: "string" } }, required: ["sessionID", "mode"], additionalProperties: false }, output: Obj },
    approvePlan: { input: sessionInput, output: Obj },
    getInsights: { input: { type: "object", properties: { sessionID: { type: "string" } }, additionalProperties: false }, output: Obj },
    runGateNow: { input: sessionInput, output: Obj }
  },
  events: {
    settingsChanged: { schema: Obj },
    contextChanged: { schema: Obj },
    planChanged: { schema: Obj },
    insightsChanged: { schema: Obj }
  }
});

// src/shared/settings.ts
var MODES = /* @__PURE__ */ new Set(["off", "light", "assess"]);
var UNSAFE = /* @__PURE__ */ new Set(["__proto__", "constructor", "prototype"]);
var isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
var bool = (v, fallback) => typeof v === "boolean" ? v : fallback;
var int = (v, fallback, min, max) => typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max ? v : fallback;
var isWin32x64 = (platform = process.platform, arch = process.arch) => platform === "win32" && arch === "x64";
function defaultSettings(platform = process.platform, arch = process.arch) {
  return { schemaVersion: SETTINGS_VERSION, features: { planMode: { enabled: true, defaultMode: "off" }, deliveryGate: { enabled: false, maxRepairRounds: 2, timeoutMs: 6e5 }, flBash: { enabled: isWin32x64(platform, arch), preferOverNativeShell: true, timeoutMs: 12e4 }, telemetry: { enabled: true } } };
}
function sanitizeFeature(key, raw, fallback) {
  if (!isObj(raw)) return structuredClone(fallback);
  if (key === "planMode") {
    const f2 = fallback;
    return { enabled: bool(raw.enabled, f2.enabled), defaultMode: typeof raw.defaultMode === "string" && MODES.has(raw.defaultMode) ? raw.defaultMode : f2.defaultMode };
  }
  if (key === "deliveryGate") {
    const f2 = fallback;
    return { enabled: bool(raw.enabled, f2.enabled), maxRepairRounds: int(raw.maxRepairRounds, f2.maxRepairRounds, 0, 5), timeoutMs: int(raw.timeoutMs, f2.timeoutMs, 1e3, 36e5) };
  }
  if (key === "flBash") {
    const f2 = fallback;
    return { enabled: bool(raw.enabled, f2.enabled), preferOverNativeShell: bool(raw.preferOverNativeShell, f2.preferOverNativeShell), timeoutMs: int(raw.timeoutMs, f2.timeoutMs, 1e3, 6e5) };
  }
  const f = fallback;
  return { enabled: bool(raw.enabled, f.enabled) };
}
function parseEnvLocks(env, platform, arch) {
  const locks = {};
  const p = env.OCFLASH_PLAN_MODE;
  if (p !== void 0 && MODES.has(p)) locks["planMode.defaultMode"] = "OCFLASH_PLAN_MODE";
  for (const [name, key] of [["OCFLASH_DELIVERY_GATE", "deliveryGate.enabled"], ["OCFLASH_FL_BASH", "flBash.enabled"], ["OCFLASH_TELEMETRY", "telemetry.enabled"]]) {
    const v = env[name];
    if (v === "0" || v === "1") locks[key] = name;
  }
  if (!isWin32x64(platform, arch)) locks["flBash.enabled"] = "platform";
  return locks;
}
function buildEffective(storedRaw, optionsRaw, env, platform = process.platform, arch = process.arch) {
  const defaults = defaultSettings(platform, arch);
  const merged = { schemaVersion: 1, features: structuredClone(defaults.features) };
  const optionFeatures = isObj(optionsRaw) && isObj(optionsRaw.features) ? optionsRaw.features : isObj(optionsRaw) ? optionsRaw : {};
  for (const key of ["planMode", "deliveryGate", "flBash", "telemetry"]) {
    const fromOptions = sanitizeFeature(key, optionFeatures[key], defaults.features[key]);
    const saved = isObj(storedRaw) && isObj(storedRaw.features) ? storedRaw.features[key] : void 0;
    Object.assign(merged.features[key], fromOptions, sanitizeFeature(key, saved, fromOptions));
  }
  const locks = parseEnvLocks(env, platform, arch);
  if (locks["planMode.defaultMode"]) merged.features.planMode.defaultMode = env[locks["planMode.defaultMode"]];
  for (const [key, name] of [["deliveryGate.enabled", "OCFLASH_DELIVERY_GATE"], ["flBash.enabled", "OCFLASH_FL_BASH"], ["telemetry.enabled", "OCFLASH_TELEMETRY"]]) if (locks[key] && locks[key] !== "platform") merged.features[key.split(".")[0]][key.split(".")[1]] = env[name] === "1";
  if (!isWin32x64(platform, arch)) merged.features.flBash.enabled = false;
  return { settings: merged, locks, platform: { win32x64: isWin32x64(platform, arch) } };
}
function validateFeaturePatch(current, patch, locks = {}) {
  if (!isObj(patch)) return { ok: false, error: "features \u8865\u4E01\u5FC5\u987B\u662F\u5BF9\u8C61" };
  const next = structuredClone(current);
  for (const rawKey of Object.keys(patch)) {
    if (UNSAFE.has(rawKey) || !["planMode", "deliveryGate", "flBash", "telemetry"].includes(rawKey)) return { ok: false, error: `\u672A\u77E5\u8BBE\u7F6E\u5206\u533A: ${rawKey}` };
  }
  const fail2 = (e) => ({ ok: false, error: e });
  const checkObj = (k, v) => isObj(v) && Object.keys(v).every((x) => !UNSAFE.has(x));
  const block = (k, sub) => {
    if (locks[`${k}.${sub}`]) return fail2(`${k}.${sub} \u7531 ${locks[`${k}.${sub}`]} \u9501\u5B9A`);
    return null;
  };
  if (patch.planMode !== void 0) {
    if (!checkObj("planMode", patch.planMode)) return fail2("planMode \u5FC5\u987B\u662F\u5BF9\u8C61");
    const row = patch.planMode;
    for (const [k, v] of Object.entries(row)) {
      if (!["enabled", "defaultMode"].includes(k)) return fail2(`\u672A\u77E5\u5B57\u6BB5 planMode.${k}`);
      const l = block("planMode", k);
      if (l) return l;
      if (k === "enabled") {
        if (typeof v !== "boolean") return fail2("planMode.enabled \u5FC5\u987B\u662F\u5E03\u5C14\u503C");
        next.features.planMode.enabled = v;
      } else {
        if (typeof v !== "string" || !MODES.has(v)) return fail2("defaultMode \u5FC5\u987B\u662F off\u3001light \u6216 assess");
        next.features.planMode.defaultMode = v;
      }
    }
  }
  if (patch.deliveryGate !== void 0) {
    if (!checkObj("deliveryGate", patch.deliveryGate)) return fail2("deliveryGate \u5FC5\u987B\u662F\u5BF9\u8C61");
    const row = patch.deliveryGate;
    for (const [k, v] of Object.entries(row)) {
      if (!["enabled", "maxRepairRounds", "timeoutMs"].includes(k)) return fail2(`\u672A\u77E5\u5B57\u6BB5 deliveryGate.${k}`);
      const l = block("deliveryGate", k);
      if (l) return l;
      if (k === "enabled") {
        if (typeof v !== "boolean") return fail2("deliveryGate.enabled \u5FC5\u987B\u662F\u5E03\u5C14\u503C");
        next.features.deliveryGate.enabled = v;
      } else if (k === "maxRepairRounds") {
        if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0 || v > 5) return fail2("maxRepairRounds \u5FC5\u987B\u662F 0\u20135 \u7684\u6574\u6570");
        next.features.deliveryGate.maxRepairRounds = v;
      } else {
        if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 1e3 || v > 36e5) return fail2("deliveryGate.timeoutMs \u5FC5\u987B\u662F 1000\u20133600000 \u7684\u6574\u6570");
        next.features.deliveryGate.timeoutMs = v;
      }
    }
  }
  if (patch.flBash !== void 0) {
    if (!checkObj("flBash", patch.flBash)) return fail2("flBash \u5FC5\u987B\u662F\u5BF9\u8C61");
    const row = patch.flBash;
    for (const [k, v] of Object.entries(row)) {
      if (!["enabled", "preferOverNativeShell", "timeoutMs"].includes(k)) return fail2(`\u672A\u77E5\u5B57\u6BB5 flBash.${k}`);
      const l = block("flBash", k);
      if (l) return l;
      if (k === "enabled" || k === "preferOverNativeShell") {
        if (typeof v !== "boolean") return fail2(`flBash.${k} \u5FC5\u987B\u662F\u5E03\u5C14\u503C`);
        next.features.flBash[k] = v;
      } else {
        if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 1e3 || v > 6e5) return fail2("flBash.timeoutMs \u5FC5\u987B\u662F 1000\u2013600000 \u7684\u6574\u6570");
        next.features.flBash.timeoutMs = v;
      }
    }
  }
  if (patch.telemetry !== void 0) {
    if (!checkObj("telemetry", patch.telemetry)) return fail2("telemetry \u5FC5\u987B\u662F\u5BF9\u8C61");
    const row = patch.telemetry;
    for (const [k, v] of Object.entries(row)) {
      if (k !== "enabled") return fail2(`\u672A\u77E5\u5B57\u6BB5 telemetry.${k}`);
      const l = block("telemetry", k);
      if (l) return l;
      if (typeof v !== "boolean") return fail2("telemetry.enabled \u5FC5\u987B\u662F\u5E03\u5C14\u503C");
      next.features.telemetry.enabled = v;
    }
  }
  return { ok: true, features: next.features };
}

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
var isObj2 = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
var clone = (v) => structuredClone(v);
var encode = (v) => v === ABSENT || v === void 0 ? { absent: true } : { value: clone(v) };
var decode = (v) => isObj2(v) && v.absent === true ? ABSENT : isObj2(v) ? clone(v.value) : ABSENT;
function valueAt(root, p) {
  let cur = root;
  for (const k of p) {
    if (!isObj2(cur) || !Object.prototype.hasOwnProperty.call(cur, k)) return ABSENT;
    cur = cur[k];
  }
  return cur === void 0 ? ABSENT : clone(cur);
}
function equal(a, b) {
  if (a === ABSENT || b === ABSENT) return a === b;
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => equal(v, b[i]));
  if (isObj2(a) && isObj2(b)) {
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
  const value = {};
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
  const c = isObj2(root?.compaction) ? root.compaction : {};
  const t = isObj2(root?.tool_output) ? root.tool_output : {};
  const b = parseBuffer(c.buffer);
  return { thresholdPercent: b.thresholdPercent, buffer: b.buffer, auto: typeof c.auto === "boolean" ? c.auto : null, background: typeof c.background === "boolean" ? c.background : null, keepTokens: typeof c.keep?.tokens === "number" ? c.keep.tokens : null, toolOutputMaxBytes: typeof t.max_bytes === "number" ? t.max_bytes : null, toolOutputMaxLines: typeof t.max_lines === "number" ? t.max_lines : null };
}
function validatePatch(patch) {
  if (!isObj2(patch)) return { ok: false, error: "\u8865\u4E01\u5FC5\u987B\u662F\u5BF9\u8C61" };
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
        if (errors.length || !isObj2(checked)) return err("internal", "\u7F16\u8F91\u540E\u7684\u914D\u7F6E\u672A\u901A\u8FC7 JSONC \u590D\u6838\uFF0C\u672A\u5199\u5165", pick.file);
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
        if (errors.length || !isObj2(checked)) return err("internal", "\u6062\u590D\u540E\u7684\u914D\u7F6E\u672A\u901A\u8FC7 JSONC \u590D\u6838\uFF0C\u672A\u5199\u5165", pick.file);
        await atomicWrite(pick.file, nextText.endsWith("\n") ? nextText : nextText + "\n");
        await unlink(baselinePath(this.dir));
        return { ok: true, config: toContextConfig(checked), path: pick.file, warnings: ["\u5DF2\u8FD8\u539F\u63D2\u4EF6\u63A5\u7BA1\u524D\u7684\u538B\u7F29\u4E0E\u5DE5\u5177\u8F93\u51FA\u5B57\u6BB5\uFF08\u4EC5\u9650\u4ECD\u7B49\u4E8E\u63D2\u4EF6\u4E0A\u6B21\u5199\u5165\u503C\u7684\u5B57\u6BB5\uFF09"], baseline: false, reloadPending: true };
      });
    } catch (e) {
      return err(e?.code === "EACCES" || e?.code === "EPERM" ? "permission" : e?.code === "conflict" ? "conflict" : "internal", e?.message || String(e), pick.file);
    }
  }
};

// src/server/fl-bash.ts
import { spawn as spawn2 } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { chmod, copyFile, mkdir as mkdir2, readFile as readFile2, stat as stat2 } from "node:fs/promises";
import os2 from "node:os";
import path3 from "node:path";

// src/server/gate.ts
import { spawn } from "node:child_process";
import { lstat, realpath } from "node:fs/promises";
import path2 from "node:path";
var SECRET = /^(AWS_|GITHUB_|NPM_CONFIG_|DSH_|OCFLASH_|OPENCODE_.*(KEY|TOKEN|SECRET)|.*(?:API_KEY|ACCESS_TOKEN|SECRET|PASSWORD|CREDENTIAL).*)/i;
function cleanEnv(source = process.env) {
  const out = {};
  for (const [k, v] of Object.entries(source)) {
    if (v === void 0 || SECRET.test(k)) continue;
    if (["NODE_OPTIONS", "NODE_PATH", "ELECTRON_RUN_AS_NODE", "LD_PRELOAD"].includes(k)) continue;
    out[k] = v;
  }
  return out;
}
async function resolveScript(workspace, platform = process.platform) {
  const root = await realpath(workspace).catch(() => path2.resolve(workspace));
  const names = platform === "win32" ? ["verify.ps1", "verify.sh"] : ["verify.sh", "verify.ps1"];
  for (const name of names) {
    const candidate = path2.join(root, name);
    try {
      const info = await lstat(candidate);
      if (!info.isFile() || info.isSymbolicLink()) continue;
      const real = await realpath(candidate);
      const rel = path2.relative(root, real);
      if (rel.startsWith("..") || path2.isAbsolute(rel)) continue;
      return { ok: true, script: real };
    } catch (e) {
      if (e?.code !== "ENOENT") return { ok: false, error: e?.message || String(e) };
    }
  }
  return { ok: false, error: "\u5DE5\u4F5C\u533A\u6CA1\u6709\u5E38\u89C4\u6587\u4EF6 verify.sh \u6216 verify.ps1" };
}
function procSpec(script, cwd, platform, flashSh) {
  if (script.toLowerCase().endsWith(".ps1")) return { file: platform === "win32" ? "powershell.exe" : "pwsh", args: ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script] };
  if (platform === "win32" && flashSh) return { file: flashSh, args: ["-c", 'exec "$0"', script] };
  return { file: platform === "win32" ? "bash" : "/bin/bash", args: [script] };
}
function killTree(pid, platform = process.platform) {
  if (!pid) return;
  try {
    if (platform === "win32") spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    else {
      try {
        process.kill(-pid, "SIGKILL");
      } catch {
        process.kill(pid, "SIGKILL");
      }
    }
  } catch {
  }
}
var defaultGateRunner = (input) => new Promise((resolve) => {
  const started = Date.now();
  const limit = 32768;
  let stdout = "", stderr = "";
  const append = (cur, chunk) => {
    let next = cur + chunk.toString("utf8");
    return next.length > limit ? next.slice(next.length - limit) : next;
  };
  let spec;
  try {
    spec = procSpec(input.script, input.cwd, process.platform, process.env.FLASH_PRESETS_FLASH_SH || void 0);
  } catch (e) {
    resolve({ exitCode: null, outcome: "error", output: e?.message || String(e), durationMs: 0, timedOut: false });
    return;
  }
  let settled = false, timedOut = false;
  const child = spawn(spec.file, spec.args, { cwd: input.cwd, env: cleanEnv(), windowsHide: true, stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32" });
  const finish = (exitCode, outcome) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    input.signal?.removeEventListener("abort", abort);
    resolve({ exitCode, outcome, output: (stdout + (stderr ? "\n[stderr]\n" + stderr : "")).slice(-8192), durationMs: Date.now() - started, timedOut });
  };
  const abort = () => {
    killTree(child.pid);
    finish(null, "cancelled");
  };
  const timer = setTimeout(() => {
    timedOut = true;
    killTree(child.pid);
  }, Math.max(1e3, input.timeoutMs));
  input.signal?.addEventListener("abort", abort, { once: true });
  child.stdout?.on("data", (c) => {
    stdout = append(stdout, c);
  });
  child.stderr?.on("data", (c) => {
    stderr = append(stderr, c);
  });
  child.on("error", (e) => {
    stderr = append(stderr, Buffer.from(e.message));
    finish(null, "error");
  });
  child.on("exit", (code, signal) => {
    if (timedOut) finish(null, "timed_out");
    else if (signal) finish(null, "cancelled");
    else finish(code, code === 0 ? "passed" : "failed");
  });
});
var GateController = class {
  constructor(runner = defaultGateRunner, flashSh) {
    this.runner = runner;
    this.flashSh = flashSh;
  }
  state = /* @__PURE__ */ new Map();
  markUserTurn(sessionID) {
    this.state.set(sessionID, { pending: true, repairs: 0, passed: false, exhausted: false, running: false });
  }
  status(sessionID) {
    return this.state.get(sessionID) ?? { pending: false, repairs: 0, passed: false, exhausted: false, running: false };
  }
  reset(sessionID) {
    this.state.delete(sessionID);
  }
  attempt(script, round, trigger, result, now) {
    return { id: "gate-" + now.toString(36) + "-" + Math.random().toString(36).slice(2, 7), at: now, script: path2.basename(script), exitCode: result.exitCode, durationMs: result.durationMs, outcome: result.outcome, outputTail: result.output.slice(-8192), round, trigger };
  }
  async runManual(sessionID, workspace, timeoutMs, now = Date.now()) {
    const found = await resolveScript(workspace);
    if (!found.ok) return { ok: false, error: found.error };
    const result = await this.runner({ script: found.script, cwd: workspace, timeoutMs });
    return { ok: result.exitCode === 0, attempt: this.attempt(found.script, 0, "manual", result, now) };
  }
  async onIdle(input) {
    if (!input.enabled || (input.background ?? 0) > 0) return null;
    const s = this.state.get(input.sessionID);
    if (!s || s.running || !s.pending || s.passed || s.exhausted) return null;
    const found = await resolveScript(input.workspace);
    if (!found.ok) return null;
    s.running = true;
    s.pending = false;
    let result;
    try {
      result = await this.runner({ script: found.script, cwd: input.workspace, timeoutMs: input.timeoutMs });
    } catch (e) {
      result = { exitCode: null, outcome: "error", output: e?.message || String(e), durationMs: 0, timedOut: false };
    }
    const now = input.now ?? Date.now();
    const attempt = this.attempt(found.script, s.repairs, "auto", result, now);
    s.running = false;
    if (result.exitCode === 0 && result.outcome === "passed") {
      s.passed = true;
      return { attempt, feedback: "" };
    }
    if (s.repairs >= input.maxRepairRounds) {
      s.exhausted = true;
      return { attempt, feedback: "" };
    }
    s.repairs++;
    s.pending = true;
    const why = result.outcome === "timed_out" ? "\u8D85\u65F6" : result.outcome === "error" ? "\u65E0\u6CD5\u542F\u52A8" : "\u9000\u51FA\u7801 " + String(result.exitCode);
    const feedback = ["[\u81EA\u52A8\u4EA4\u4ED8\u95E8] \u5DE5\u4F5C\u533A\u9A8C\u6536\u811A\u672C " + path2.basename(found.script) + " \u672A\u901A\u8FC7\uFF08" + why + "\uFF09\u3002", "\u8FD9\u662F\u7B2C " + s.repairs + "/" + input.maxRepairRounds + " \u6B21\u4FEE\u590D\u8BF7\u6C42\u3002\u8BF7\u6839\u636E\u6709\u754C\u65E5\u5FD7\u4FEE\u590D\uFF1B\u4E0D\u8981\u4EC5\u58F0\u79F0\u5B8C\u6210\u3002", "--- \u65E5\u5FD7\u5C3E\u90E8 ---", result.output.slice(-8192) || "\uFF08\u65E0\u8F93\u51FA\uFF09", "--- \u7ED3\u675F ---"].join("\n");
    return { attempt, feedback };
  }
};

// src/server/fl-bash.ts
function flBashSupported(platform = process.platform, arch = process.arch) {
  return platform === "win32" && arch === "x64";
}
var FlBashManager = class {
  constructor(vendorDir, env = process.env) {
    this.vendorDir = vendorDir;
    this.env = env;
  }
  jobs = /* @__PURE__ */ new Map();
  executable;
  async ensureExecutable() {
    if (!flBashSupported()) throw new Error("fl-bash \u4EC5\u652F\u6301 Windows x64");
    if (this.executable) return this.executable;
    const source = path3.join(this.vendorDir, "flash-sh.exe"), sidecar = source + ".sha256";
    const bytes = await readFile2(source);
    const hash = createHash("sha256").update(bytes).digest("hex");
    const expected = (await readFile2(sidecar, "utf8")).trim().split(/\s+/)[0];
    if (hash !== expected) throw new Error("\u968F\u5305 fl-bash \u6821\u9A8C\u548C\u4E0D\u5339\u914D\uFF0C\u62D2\u7EDD\u6267\u884C");
    const base = this.env.OCFLASH_CACHE_DIR || (this.env.LOCALAPPDATA ? path3.join(this.env.LOCALAPPDATA, "opencode-flash-presets") : path3.join(os2.homedir(), ".cache", "opencode-flash-presets"));
    const dir = path3.join(base, "bin", hash);
    const target = path3.join(dir, "flash-sh.exe");
    try {
      const info = await stat2(target);
      if (info.isFile() && info.size === bytes.length) {
        this.executable = target;
        return target;
      }
    } catch {
    }
    await mkdir2(dir, { recursive: true, mode: 448 });
    const tmp = target + "." + process.pid + "." + randomBytes(4).toString("hex") + ".tmp";
    await copyFile(source, tmp);
    try {
      await chmod(tmp, 292);
    } catch {
    }
    try {
      await stat2(target);
    } catch {
      try {
        await import("node:fs/promises").then((fs) => fs.rename(tmp, target));
      } catch {
        try {
          const info = await stat2(target);
          if (info.size !== bytes.length) throw new Error("\u65E0\u6CD5\u5B89\u88C5 fl-bash \u53EA\u8BFB\u526F\u672C");
        } catch {
          throw new Error("\u65E0\u6CD5\u5B89\u88C5 fl-bash \u53EA\u8BFB\u526F\u672C");
        }
      } finally {
        try {
          await chmod(target, 292);
        } catch {
        }
      }
    }
    this.executable = target;
    return target;
  }
  async runForeground(command, cwd, timeoutMs, maxChars = 65536) {
    const exe = await this.ensureExecutable();
    const started = Date.now();
    return await new Promise((resolve) => {
      const child = spawn2(exe, ["-c", command], { cwd, env: { ...cleanEnv(this.env), NO_COLOR: "1", TERM: "dumb" }, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "", stderr = "", timedOut = false, truncated = false, settled = false;
      const append = (cur, chunk) => {
        const next = cur + chunk.toString("utf8");
        if (next.length <= maxChars) return next;
        truncated = true;
        return next.slice(0, maxChars);
      };
      const finish = (exitCode) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ exitCode, stdout, stderr, timedOut, durationMs: Date.now() - started, truncated });
      };
      const timer = setTimeout(() => {
        timedOut = true;
        killTree(child.pid);
      }, timeoutMs);
      child.stdout?.on("data", (c) => {
        stdout = append(stdout, c);
      });
      child.stderr?.on("data", (c) => {
        stderr = append(stderr, c);
      });
      child.on("error", (e) => {
        stderr += "\n" + e.message;
        finish(null);
      });
      child.on("close", (code) => finish(code));
    });
  }
  async startBackground(command, cwd, timeoutMs) {
    const exe = await this.ensureExecutable();
    const id = "flj_" + randomBytes(6).toString("hex");
    const startedAt = Date.now();
    const child = spawn2(exe, ["-c", command], { cwd, env: { ...cleanEnv(this.env), NO_COLOR: "1", TERM: "dumb" }, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const job = { id, command, cwd, status: "running", exitCode: null, startedAt, child, output: "", dropped: 0 };
    this.jobs.set(id, job);
    const limit = 128 * 1024;
    const append = (chunk) => {
      job.output += chunk.toString("utf8");
      if (job.output.length > limit) {
        const cut = job.output.length - limit;
        job.dropped += cut;
        job.output = job.output.slice(cut);
      }
    };
    child.stdout?.on("data", append);
    child.stderr?.on("data", append);
    job.timer = setTimeout(() => {
      if (job.status === "running") {
        job.status = "timed_out";
        killTree(child.pid);
      }
    }, timeoutMs);
    child.on("error", (e) => {
      append(Buffer.from("\n" + e.message));
      job.status = "failed";
      job.exitCode = null;
      job.endedAt = Date.now();
      if (job.timer) clearTimeout(job.timer);
    });
    child.on("close", (code) => {
      if (job.status === "running") job.status = code === 0 ? "completed" : "failed";
      job.exitCode = code;
      job.endedAt = Date.now();
      if (job.timer) clearTimeout(job.timer);
    });
    return this.info(job);
  }
  info(job) {
    return { id: job.id, command: job.command, cwd: job.cwd, status: job.status, exitCode: job.exitCode, startedAt: job.startedAt, ...job.endedAt ? { endedAt: job.endedAt } : {} };
  }
  list() {
    return [...this.jobs.values()].map((j) => this.info(j));
  }
  output(id, offset = 0, maxChars = 32768) {
    const job = this.jobs.get(id);
    if (!job) return { ok: false, error: "\u672A\u77E5\u4EFB\u52A1 " + id };
    const from = Math.max(0, Math.min(job.output.length, Math.floor(offset)));
    const text = job.output.slice(from, from + Math.max(1, Math.min(65536, Math.floor(maxChars))));
    return { ok: true, job: this.info(job), text, nextOffset: from + text.length, dropped: job.dropped };
  }
  stop(id) {
    const job = this.jobs.get(id);
    if (!job) return { ok: false, error: "\u672A\u77E5\u4EFB\u52A1 " + id };
    if (job.status === "running") {
      job.status = "cancelled";
      killTree(job.child.pid);
      job.endedAt = Date.now();
      if (job.timer) clearTimeout(job.timer);
    }
    return { ok: true, job: this.info(job) };
  }
  dispose() {
    for (const job of this.jobs.values()) {
      if (job.status === "running") {
        job.status = "cancelled";
        killTree(job.child.pid);
        job.endedAt = Date.now();
      }
      if (job.timer) clearTimeout(job.timer);
    }
  }
};

// src/server/insights.ts
var emptySession = (sessionID, now) => ({ sessionID, startedAt: now, updatedAt: now, requests: 0, inputTokens: 0, cachedTokens: 0, outputTokens: 0, reasoningTokens: 0, cacheRatio: null, tools: {}, compactions: { auto: 0, manual: 0, completed: 0, failed: 0 }, gate: { runs: 0, failures: 0, durationMs: 0 }, backgroundJobs: 0 });
var num = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0;
var InsightsStore = class {
  sessions = /* @__PURE__ */ new Map();
  evidence = /* @__PURE__ */ new Map();
  maxSessions;
  constructor(maxSessions = 100) {
    this.maxSessions = Math.max(1, maxSessions);
  }
  session(sessionID, now) {
    let s = this.sessions.get(sessionID);
    if (!s) {
      s = emptySession(sessionID, now);
      this.sessions.set(sessionID, s);
      this.trim();
    }
    return s;
  }
  trim() {
    while (this.sessions.size > this.maxSessions) {
      let oldest;
      for (const s of this.sessions.values()) if (!oldest || s.updatedAt < oldest.updatedAt) oldest = s;
      if (oldest) {
        this.sessions.delete(oldest.sessionID);
        this.evidence.delete(oldest.sessionID);
      } else break;
    }
  }
  recordRequest(sessionID, usage, now = Date.now()) {
    const s = this.session(sessionID, now);
    s.requests++;
    s.updatedAt = now;
    const u = usage && typeof usage === "object" ? usage : {};
    s.inputTokens += num(u.inputTokens ?? u.input ?? u.promptTokens);
    s.cachedTokens += num(u.cachedTokens ?? u.cached ?? u.cacheRead ?? u.cache?.read);
    s.outputTokens += num(u.outputTokens ?? u.output ?? u.completionTokens);
    s.reasoningTokens += num(u.reasoningTokens ?? u.reasoning);
    s.cacheRatio = s.inputTokens + s.cachedTokens > 0 ? s.cachedTokens / (s.inputTokens + s.cachedTokens) : null;
  }
  recordTool(sessionID, name, durationMs, failed, now = Date.now()) {
    const s = this.session(sessionID, now);
    s.updatedAt = now;
    const t = s.tools[name] ??= { name, calls: 0, failures: 0, durationMs: 0 };
    t.calls++;
    if (failed) t.failures++;
    t.durationMs += Math.max(0, Number.isFinite(durationMs) ? durationMs : 0);
  }
  recordCompaction(sessionID, reason, status, now = Date.now()) {
    const s = this.session(sessionID, now);
    s.updatedAt = now;
    s.compactions[reason]++;
    s.compactions[status]++;
  }
  startTurn(sessionID, now = Date.now()) {
    const s = this.session(sessionID, now);
    let e = this.evidence.get(sessionID);
    const turn = e ? e.turn + 1 : 1;
    e = { sessionID, turn, modelFinished: false, verified: false, attempts: [], updatedAt: now };
    this.evidence.set(sessionID, e);
    return clone2(e);
  }
  markModelFinished(sessionID, now = Date.now()) {
    const e = this.evidence.get(sessionID);
    if (e) {
      e.modelFinished = true;
      e.updatedAt = now;
    }
  }
  recordGate(sessionID, attempt, now = Date.now()) {
    const s = this.session(sessionID, now);
    s.updatedAt = now;
    s.gate.runs++;
    s.gate.durationMs += Math.max(0, attempt.durationMs);
    if (attempt.outcome !== "passed") s.gate.failures++;
    let e = this.evidence.get(sessionID);
    if (!e) e = this.startTurn(sessionID, now);
    e.attempts.push(attempt);
    if (e.attempts.length > 50) e.attempts.splice(0, e.attempts.length - 50);
    e.updatedAt = now;
    if (attempt.exitCode === 0 && attempt.outcome === "passed") e.verified = true;
  }
  setBackground(sessionID, count, now = Date.now()) {
    const s = this.session(sessionID, now);
    s.updatedAt = now;
    s.backgroundJobs = Math.max(0, Math.floor(count));
  }
  snapshot(sessionID, now = Date.now()) {
    const s = sessionID ? this.sessions.get(sessionID) : void 0;
    return { generatedAt: now, ...sessionID ? { session: clone2(s ?? emptySession(sessionID, now)) } : {}, evidence: sessionID ? clone2(this.evidence.get(sessionID) ?? null) : null, sessions: this.sessions.size };
  }
  toJSON() {
    return { version: 1, sessions: [...this.sessions.values()], evidence: [...this.evidence.values()] };
  }
  load(raw) {
    if (!raw || raw.version !== 1 || !Array.isArray(raw.sessions)) return;
    for (const s of raw.sessions) if (typeof s?.sessionID === "string") {
      const base = emptySession(s.sessionID, Date.now());
      this.sessions.set(s.sessionID, { ...base, ...s, tools: s.tools && typeof s.tools === "object" ? s.tools : {}, compactions: { ...base.compactions, ...s.compactions ?? {} }, gate: { ...base.gate, ...s.gate ?? {} } });
    }
    for (const e of raw.evidence ?? []) if (typeof e?.sessionID === "string" && Array.isArray(e.attempts)) this.evidence.set(e.sessionID, e);
    this.trim();
  }
};
function clone2(v) {
  return JSON.parse(JSON.stringify(v));
}

// src/server/plan-controller.ts
var modes = /* @__PURE__ */ new Set(["off", "light", "assess"]);
var PlanController = class {
  constructor(persist) {
    this.persist = persist;
  }
  sessions = /* @__PURE__ */ new Map();
  errors = [];
  async save() {
    try {
      await this.persist?.(Object.fromEntries(this.sessions));
    } catch (e) {
      this.errors.push(e?.message || String(e));
    }
  }
  load(raw) {
    if (!raw || typeof raw !== "object") return;
    for (const [id, row] of Object.entries(raw)) {
      if (typeof id !== "string" || !row || !modes.has(row.mode)) continue;
      this.sessions.set(id, { sessionID: id, mode: row.mode, ready: !!row.ready, explicit: !!row.explicit, initialized: true });
    }
    this.trim();
  }
  trim(limit = 500) {
    while (this.sessions.size > limit) {
      const first = this.sessions.keys().next().value;
      if (typeof first !== "string") break;
      this.sessions.delete(first);
    }
  }
  async initialize(sessionID, defaultMode, enabled = true) {
    let s = this.sessions.get(sessionID);
    if (s) return s;
    s = { sessionID, mode: enabled ? defaultMode : "off", ready: false, explicit: false, initialized: true };
    this.sessions.set(sessionID, s);
    this.trim();
    await this.save();
    return s;
  }
  get(sessionID) {
    return this.sessions.get(sessionID);
  }
  activeMode(sessionID) {
    return this.sessions.get(sessionID)?.mode ?? "off";
  }
  isPlanning(sessionID) {
    const m = this.activeMode(sessionID);
    return m === "light" || m === "assess";
  }
  async set(sessionID, mode) {
    if (typeof sessionID !== "string" || !sessionID) return fail("invalid_session", "\u7F3A\u5C11\u4F1A\u8BDD");
    if (!modes.has(mode)) return fail("invalid_mode", "\u8BA1\u5212\u6863\u4F4D\u5FC5\u987B\u662F off\u3001light \u6216 assess");
    const s = this.sessions.get(sessionID) ?? { sessionID, mode: "off", ready: false, explicit: false, initialized: true };
    s.mode = mode;
    s.ready = false;
    s.explicit = true;
    delete s.approvedAt;
    this.sessions.set(sessionID, s);
    await this.save();
    return { ok: true, session: { ...s } };
  }
  async modelIdle(sessionID) {
    const s = this.sessions.get(sessionID);
    if (!s || s.mode !== "light" && s.mode !== "assess" || s.ready) return false;
    s.ready = true;
    await this.save();
    return true;
  }
  async approve(sessionID, now = Date.now()) {
    const s = this.sessions.get(sessionID);
    if (!s) return fail("not_planned", "\u5F53\u524D\u4F1A\u8BDD\u6CA1\u6709\u8BA1\u5212\u72B6\u6001");
    if (!this.isPlanning(sessionID)) return fail("not_planned", "\u5F53\u524D\u4E0D\u5728 Flash \u8BA1\u5212\u9636\u6BB5");
    if (!s.ready) return fail("not_ready", "\u6A21\u578B\u5C1A\u672A\u5B8C\u6210\u4E00\u8F6E\u8BA1\u5212\uFF0C\u4E0D\u80FD\u6279\u51C6");
    s.mode = "off";
    s.ready = false;
    s.explicit = true;
    s.approvedAt = now;
    await this.save();
    return { ok: true, session: { ...s } };
  }
};
var fail = (code, message) => ({ ok: false, error: { code, message } });

// src/server/index.ts
var here = path4.dirname(fileURLToPath(import.meta.url));
var packageRoot = path4.resolve(here, "..");
var VENDOR = path4.join(packageRoot, "vendor", "win32-x64");
var FLASH_AGENTS = new Set(PRESETS.map((p) => p.id));
var FL_TOOLS = ["fl_bash", "fl_job_list", "fl_job_output", "fl_job_kill"];
var KEYS = { settings: "settings.v1", plan: "plan.sessions.v1", insights: "insights.v1" };
var PLAN_LIGHT = "Flash light planning mode is active. Investigate with read-only tools, then produce a concrete, checkable implementation plan for the user. Do not edit or create project files until the user explicitly approves. Wait for approval; approval arrives as a later user message from the host.";
var PLAN_ASSESS = "Flash assess planning mode is active. First investigate read-only, then directly answer feasibility, difficulty and trade-offs with concrete options grounded in what you inspected. Ask clarifying questions with the native question tool when user-owned choices remain. Once the direction is confirmed, propose a decision-complete plan. Do not edit or create project files until the user explicitly approves.";
function isFlash(agent) {
  return typeof agent === "string" && FLASH_AGENTS.has(agent);
}
function extractTokens(event) {
  return event?.tokens ?? event?.data?.tokens;
}
function sidOf(event) {
  const s = event?.sessionID ?? event?.data?.sessionID;
  return typeof s === "string" ? s : void 0;
}
function exitCodeOf(value, depth = 0) {
  if (depth > 4 || value === null || typeof value !== "object") return void 0;
  for (const k of ["exitCode", "exit_code"]) if (typeof value[k] === "number") return value[k];
  for (const k of ["output", "metadata", "result"]) {
    const r = exitCodeOf(value[k], depth + 1);
    if (r !== void 0) return r;
  }
  return void 0;
}
var index_default = Plugin.define({
  id: PLUGIN_ID,
  async setup(ctx) {
    const env = process.env;
    const rawOptions = ctx.options && typeof ctx.options === "object" ? ctx.options : {};
    let storedRaw = await ctx.storage.get(KEYS.settings).catch(() => void 0);
    let effective = buildEffective(storedRaw, rawOptions, env);
    const planner = new PlanController(async (value) => {
      await ctx.storage.set(KEYS.plan, value);
    });
    const insights = new InsightsStore(100);
    const gate = new GateController(defaultGateRunner);
    const bash = new FlBashManager(VENDOR, env);
    let timer;
    let closed = false;
    try {
      planner.load(await ctx.storage.get(KEYS.plan));
    } catch {
    }
    try {
      insights.load(await ctx.storage.get(KEYS.insights));
    } catch {
    }
    const saveInsights = () => {
      if (closed || timer) return;
      timer = setTimeout(async () => {
        timer = void 0;
        try {
          await ctx.storage.set(KEYS.insights, insights.toJSON());
        } catch {
        }
      }, 800);
    };
    async function reloadSettings() {
      try {
        storedRaw = await ctx.storage.get(KEYS.settings);
        effective = buildEffective(storedRaw, rawOptions, env);
      } catch {
      }
    }
    async function reloadPlanner() {
      try {
        planner.load(await ctx.storage.get(KEYS.plan));
      } catch {
      }
    }
    async function reloadAll() {
      await reloadSettings();
      await reloadPlanner();
    }
    async function reloadInsights() {
      if (timer) {
        clearTimeout(timer);
        timer = void 0;
        try {
          await ctx.storage.set(KEYS.insights, insights.toJSON());
        } catch {
        }
      }
      try {
        const raw = await ctx.storage.get(KEYS.insights);
        if (raw) insights.load(raw);
      } catch {
      }
    }
    let rpcReg;
    let abort = new AbortController();
    const emit = async (name, data) => {
      try {
        await rpcReg?.events.emit(name, data);
      } catch {
      }
    };
    await ctx.agent.transform((editor) => {
      for (const preset of PRESETS) {
        const text = readFileSync(path4.join(packageRoot, "presets", preset.file), "utf8").trim();
        editor.update(preset.id, (agent) => {
          agent.name = preset.name;
          agent.mode = "primary";
          agent.hidden = false;
          agent.description = "Flash efficiency preset: " + (preset.id.includes("balance") ? "balanced guardrails for long troubleshooting or refactoring" : "lean, budget-first operating rules for everyday coding");
          agent.instructions = text;
        });
      }
    });
    if (effective.platform.win32x64) {
      const commandSchema = { type: "object", properties: { command: { type: "string", description: "Bash command to execute with the bundled fl-bash engine" }, workdir: { type: "string", description: "Optional working directory; defaults to the session workspace" }, timeoutMs: { type: "integer", description: "Timeout in milliseconds (1000-600000)" }, run_in_background: { type: "boolean", description: "Start a background job and return its job id" } }, required: ["command"], additionalProperties: false };
      await ctx.tool.transform((editor) => {
        editor.add({ name: "fl_bash", description: "Execute a non-interactive Bash command using the bundled Windows x64 fl-bash engine. Subject to OpenCode shell permission checks. Use background mode for long jobs and read them with fl_job_output.", input: commandSchema, output: { type: "object", additionalProperties: true }, options: { codemode: false }, execute: async (input, tctx) => {
          await reloadSettings();
          const f = effective.settings.features.flBash;
          if (!f.enabled || !effective.platform.win32x64) throw new Error("fl-bash \u5DF2\u88AB\u8BBE\u7F6E\u7981\u7528");
          if (!isFlash(tctx.agent)) throw new Error("fl_bash \u53EA\u5BF9 Flash \u9884\u8BBE\u4EE3\u7406\u5F00\u653E");
          if (typeof input.command !== "string" || !input.command.trim() || input.command.length > 1e5) throw new Error("command \u5FC5\u987B\u662F\u975E\u7A7A\u5B57\u7B26\u4E32\uFF08\u4E0D\u8D85\u8FC7 100000 \u5B57\u7B26\uFF09");
          const timeoutMs = input.timeoutMs === void 0 ? f.timeoutMs : input.timeoutMs;
          if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1e3 || timeoutMs > 6e5) throw new Error("timeoutMs \u5FC5\u987B\u5728 1000-600000 \u4E4B\u95F4");
          const workspace = ctx.location?.directory || process.cwd();
          const cwd = input.workdir ? path4.resolve(workspace, input.workdir) : workspace;
          await ctx.permission.assert({ sessionID: tctx.sessionID, agent: tctx.agent, action: "shell", resources: [input.command], metadata: { source: "flash-presets.fl_bash" } });
          if (input.run_in_background === true) {
            const job = await bash.startBackground(input.command, cwd, timeoutMs);
            insights.setBackground(tctx.sessionID, bash.list().filter((j) => j.status === "running").length);
            saveInsights();
            return { output: { jobId: job.id, status: job.status, cwd }, content: "Started background fl-bash job " + job.id };
          }
          const r = await bash.runForeground(input.command, cwd, timeoutMs);
          const content = (r.stdout + (r.stderr ? "\n[stderr]\n" + r.stderr : "")).trimEnd();
          return { output: { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr, timedOut: r.timedOut, truncated: r.truncated, durationMs: r.durationMs, cwd }, content: content || "(no output; exit " + String(r.exitCode) + ")" };
        } });
        editor.add({ name: "fl_job_list", description: "List fl-bash background jobs owned by this server process.", input: { type: "object", properties: {}, additionalProperties: false }, output: { type: "object", additionalProperties: true }, options: { codemode: false }, execute: async (_input, tctx) => {
          await reloadSettings();
          if (!isFlash(tctx.agent) || !effective.settings.features.flBash.enabled) throw new Error("fl-bash \u4E0D\u53EF\u7528");
          const jobs = bash.list();
          return { output: { jobs }, content: jobs.length ? jobs.map((j) => j.id + " " + j.status + " exit=" + j.exitCode).join("\n") : "No background jobs." };
        } });
        editor.add({ name: "fl_job_output", description: "Read bounded output from an fl-bash background job, starting at a character offset.", input: { type: "object", properties: { jobId: { type: "string" }, offset: { type: "integer", minimum: 0 } }, required: ["jobId"], additionalProperties: false }, output: { type: "object", additionalProperties: true }, options: { codemode: false }, execute: async (input, tctx) => {
          await reloadSettings();
          if (!isFlash(tctx.agent) || !effective.settings.features.flBash.enabled) throw new Error("fl-bash \u4E0D\u53EF\u7528");
          const r = bash.output(input.jobId, input.offset ?? 0);
          if (!r.ok) throw new Error(r.error);
          insights.setBackground(tctx.sessionID, bash.list().filter((j) => j.status === "running").length);
          saveInsights();
          return { output: r, content: r.text || "(no output yet)" };
        } });
        editor.add({ name: "fl_job_kill", description: "Stop an fl-bash background job and its child process tree.", input: { type: "object", properties: { jobId: { type: "string" } }, required: ["jobId"], additionalProperties: false }, output: { type: "object", additionalProperties: true }, options: { codemode: false }, execute: async (input, tctx) => {
          await reloadSettings();
          if (!isFlash(tctx.agent) || !effective.settings.features.flBash.enabled) throw new Error("fl-bash \u4E0D\u53EF\u7528");
          const r = bash.stop(input.jobId);
          if (!r.ok) throw new Error(r.error);
          insights.setBackground(tctx.sessionID, bash.list().filter((j) => j.status === "running").length);
          saveInsights();
          return { output: r, content: "Job " + input.jobId + ": " + r.job?.status };
        } });
      });
    }
    await ctx.session.hook("prompt", async (event) => {
      await reloadAll();
      const s = planner.get(event.sessionID);
      if (s) s.ready = false;
      gate.markUserTurn(event.sessionID);
      if (effective.settings.features.telemetry.enabled) insights.startTurn(event.sessionID);
      saveInsights();
    });
    await ctx.session.hook("context", async (event) => {
      await reloadAll();
      const sessionID = String(event.sessionID);
      const flash = isFlash(event.agent);
      if (effective.platform.win32x64) {
        if (!flash || !effective.settings.features.flBash.enabled) for (const name of FL_TOOLS) delete event.tools?.[name];
        else if (effective.settings.features.flBash.preferOverNativeShell) delete event.tools?.shell;
      }
      if (flash && !planner.get(sessionID)) await planner.initialize(sessionID, effective.settings.features.planMode.enabled ? effective.settings.features.planMode.defaultMode : "off", effective.settings.features.planMode.enabled);
      if (flash && effective.settings.features.planMode.enabled) {
        const mode = planner.activeMode(sessionID);
        if (mode === "light" || mode === "assess") event.system.push({ type: "text", text: mode === "light" ? PLAN_LIGHT : PLAN_ASSESS });
      }
    });
    await ctx.permission.hook("evaluate", (event) => {
      if (event.action === "edit" && effective.settings.features.planMode.enabled && planner.isPlanning(String(event.sessionID))) {
        event.effect = "deny";
        event.message = "Flash \u8BA1\u5212\u9636\u6BB5\u53EA\u8BFB\uFF1A\u8BF7\u5148\u8BA9\u7528\u6237\u901A\u8FC7 /flash-plan approve \u6216\u8BBE\u7F6E\u9875\u6279\u51C6\u8BA1\u5212";
      }
    });
    await ctx.session.hook("experimental.idle", async (event) => {
      await reloadAll();
      const sessionID = String(event.sessionID);
      let info;
      try {
        info = await ctx.session.get({ sessionID });
      } catch {
        return;
      }
      if (info?.parentID) return;
      const agent = String(info?.agent ?? "");
      if (!isFlash(agent)) return;
      if (effective.settings.features.planMode.enabled && planner.isPlanning(sessionID)) {
        if (await planner.modelIdle(sessionID)) {
          await emit("planChanged", { sessionID, mode: planner.activeMode(sessionID), ready: true });
          return;
        }
      }
      if (effective.settings.features.telemetry.enabled) insights.markModelFinished(sessionID);
      const background = Array.isArray(event.background) ? event.background.length : 0;
      if (effective.settings.features.telemetry.enabled) insights.setBackground(sessionID, background);
      if (planner.isPlanning(sessionID)) {
        saveInsights();
        return;
      }
      const f = effective.settings.features.deliveryGate;
      const workspace = info?.location?.directory ?? info?.directory ?? ctx.location?.directory;
      if (!workspace) return;
      const g = await gate.onIdle({ sessionID, workspace, enabled: f.enabled, maxRepairRounds: f.maxRepairRounds, timeoutMs: f.timeoutMs, background });
      if (g) {
        if (effective.settings.features.telemetry.enabled) {
          insights.recordGate(sessionID, g.attempt);
          saveInsights();
          await emit("insightsChanged", { sessionID });
        }
        if (g.feedback) {
          try {
            await ctx.session.synthetic({ sessionID, text: g.feedback, description: "Flash \u4EA4\u4ED8\u95E8\u9A8C\u6536\u672A\u901A\u8FC7", metadata: { flashPresets: "delivery-gate", round: g.attempt.round } });
          } catch (e) {
            g.attempt.outputTail += "\n\u65E0\u6CD5\u56DE\u704C\u4FEE\u590D\u8BF7\u6C42: " + String(e);
          }
        }
      }
    });
    const toolStarts = /* @__PURE__ */ new Map();
    await ctx.tool.hook("execute.before", (event) => {
      toolStarts.set(String(event.id), { at: Date.now(), tool: event.tool });
    });
    await ctx.tool.hook("execute.after", async (event) => {
      const start = toolStarts.get(String(event.id));
      toolStarts.delete(String(event.id));
      await reloadSettings();
      if (!effective.settings.features.telemetry.enabled) return;
      insights.recordTool(String(event.sessionID), event.tool, Date.now() - (start?.at ?? Date.now()), event.status === "error");
      if (event.status === "completed" && ["shell", "fl_bash"].includes(event.tool)) {
        const cmd = typeof event.input?.command === "string" ? event.input.command : "";
        if (/(?:^|[\\/ ])(verify\.(?:sh|ps1))(?:$|\s)/.test(cmd)) {
          const code = exitCodeOf(event.result);
          if (typeof code === "number") {
            const now = Date.now();
            insights.recordGate(String(event.sessionID), { id: "observed-" + event.id, at: now, script: "verify", exitCode: code, durationMs: 0, outcome: code === 0 ? "passed" : "failed", round: 0, trigger: "observed" });
          }
        }
      }
      saveInsights();
      await emit("insightsChanged", { sessionID: String(event.sessionID) });
    });
    const config = new ContextConfigManager({ env });
    const snapshotSettings = () => ({ settings: effective.settings, locks: effective.locks, platform: effective.platform, warnings: [...effective.settings.features.deliveryGate.enabled ? ["\u4EA4\u4ED8\u95E8\u542F\u7528\u65F6\u4F1A\u5728 Server \u7528\u6237\u6743\u9650\u4E0B\u81EA\u52A8\u8FD0\u884C\u5DE5\u4F5C\u533A\u7684 verify \u811A\u672C\uFF0C\u4E0D\u662F DSH \u6C99\u7BB1"] : []] });
    rpcReg = await ctx.rpc.register(FlashPresetsRpc, {
      getSettings: async () => {
        await reloadSettings();
        return snapshotSettings();
      },
      updateFeatures: async (input) => {
        await reloadSettings();
        const result = validateFeaturePatch(effective.settings, input.patch, effective.locks);
        if (!result.ok) return { ok: false, error: { code: "invalid", message: result.error } };
        storedRaw = { schemaVersion: 1, features: result.features };
        await ctx.storage.set(KEYS.settings, storedRaw);
        effective = buildEffective(storedRaw, {}, env);
        await emit("settingsChanged", { settings: snapshotSettings() });
        return { ok: true, ...snapshotSettings() };
      },
      resetSettings: async () => {
        storedRaw = void 0;
        await ctx.storage.remove(KEYS.settings);
        effective = buildEffective(void 0, rawOptions, env);
        await emit("settingsChanged", { settings: snapshotSettings() });
        return { ok: true, ...snapshotSettings() };
      },
      getContextConfig: async (input) => await config.read(input?.workspace || ctx.location?.directory),
      updateContextConfig: async (input) => {
        const r = await config.update(input.patch);
        if (r.ok) await emit("contextChanged", { config: r.config });
        return r;
      },
      restoreContextConfig: async () => {
        const r = await config.restore();
        if (r.ok) await emit("contextChanged", { config: r.config });
        return r;
      },
      getPlanMode: async (input) => {
        await reloadPlanner();
        return { sessionID: input.sessionID, mode: planner.activeMode(input.sessionID), session: planner.get(input.sessionID) ?? null };
      },
      setPlanMode: async (input) => {
        const mode = input.mode;
        if (!["off", "light", "assess"].includes(mode)) return { ok: false, error: { code: "invalid_mode", message: "\u8BA1\u5212\u6863\u4F4D\u5FC5\u987B\u662F off\u3001light \u6216 assess" } };
        if (mode !== "off" && !effective.settings.features.planMode.enabled) return { ok: false, error: { code: "disabled", message: "\u8BA1\u5212\u6A21\u5F0F\u8BBE\u7F6E\u5DF2\u5173\u95ED" } };
        await reloadPlanner();
        let info;
        try {
          info = await ctx.session.get({ sessionID: input.sessionID });
        } catch {
          return { ok: false, error: { code: "unknown_session", message: "\u627E\u4E0D\u5230\u4F1A\u8BDD" } };
        }
        if (!isFlash(info?.agent)) return { ok: false, error: { code: "wrong_agent", message: "\u8BF7\u5148\u628A\u4F1A\u8BDD\u5207\u5230 Flash \u9884\u8BBE\u4EE3\u7406" } };
        const r = await planner.set(input.sessionID, mode);
        if (r.ok) await emit("planChanged", { sessionID: input.sessionID, mode, ready: false });
        return r;
      },
      approvePlan: async (input) => {
        await reloadPlanner();
        const r = await planner.approve(input.sessionID);
        if (!r.ok) return r;
        try {
          await ctx.session.synthetic({ sessionID: input.sessionID, text: "\u7528\u6237\u5DF2\u660E\u786E\u6279\u51C6\u4E0A\u9762\u7684\u8BA1\u5212\u3002\u73B0\u5728\u6309\u5DF2\u6279\u51C6\u7684\u65B9\u6848\u6267\u884C\uFF0C\u5E76\u9075\u5B88\u5F53\u524D Flash \u9884\u8BBE\u89C4\u5219\u3002", description: "Flash \u8BA1\u5212\u5DF2\u6279\u51C6\uFF0C\u7EE7\u7EED\u6267\u884C", metadata: { flashPresets: "plan-approved" } });
          await emit("planChanged", { sessionID: input.sessionID, mode: "off", ready: false, approved: true });
          return { ok: true, session: r.session, continued: true };
        } catch (e) {
          return { ok: true, session: r.session, continued: false, warning: "\u8BA1\u5212\u5DF2\u6279\u51C6\uFF0C\u4F46\u81EA\u52A8\u7EE7\u7EED\u5931\u8D25\uFF1A" + (e?.message || String(e)) };
        }
      },
      getInsights: async (input) => {
        await reloadInsights();
        if (input?.sessionID) return { ok: true, ...insights.snapshot(String(input.sessionID)) };
        return { ok: true, generatedAt: Date.now(), evidence: null, sessions: insights.sessions.size, telemetry: effective.settings.features.telemetry.enabled };
      },
      runGateNow: async (input) => {
        await reloadSettings();
        let info;
        try {
          info = await ctx.session.get({ sessionID: input.sessionID });
        } catch {
          return { ok: false, error: "\u627E\u4E0D\u5230\u4F1A\u8BDD" };
        }
        if (!isFlash(info?.agent)) return { ok: false, error: "\u53EA\u5BF9 Flash \u9884\u8BBE\u4F1A\u8BDD\u5F00\u653E" };
        const workspace = info?.location?.directory ?? info?.directory ?? ctx.location?.directory;
        const r = await gate.runManual(input.sessionID, workspace, effective.settings.features.deliveryGate.timeoutMs);
        if (r.attempt) {
          insights.recordGate(input.sessionID, r.attempt);
          saveInsights();
          await emit("insightsChanged", { sessionID: input.sessionID });
        }
        return r.attempt ? { ok: r.ok, attempt: r.attempt, evidence: insights.snapshot(input.sessionID).evidence } : { ok: false, error: r.error || "\u65E0\u6CD5\u8FD0\u884C\u9A8C\u6536" };
      }
    });
    abort = new AbortController();
    void (async () => {
      try {
        for await (const ev of ctx.event.subscribe({ signal: abort.signal })) {
          const e = ev;
          const sid = sidOf(e);
          if (!sid) continue;
          if (e.type === "session.step.ended" && effective.settings.features.telemetry.enabled) {
            insights.recordRequest(sid, extractTokens(e));
          } else if (e.type === "session.compaction.ended") {
            const reason = e.reason ?? e.data?.reason ?? "auto";
            insights.recordCompaction(sid, reason === "manual" ? "manual" : "auto", "completed");
            saveInsights();
            await emit("insightsChanged", { sessionID: sid });
          } else if (e.type === "session.compaction.failed") {
            const reason = e.reason ?? e.data?.reason ?? "auto";
            insights.recordCompaction(sid, reason === "manual" ? "manual" : "auto", "failed");
            saveInsights();
            await emit("insightsChanged", { sessionID: sid });
          }
        }
      } catch {
      }
    })();
    return async () => {
      closed = true;
      abort.abort();
      if (timer) {
        clearTimeout(timer);
        timer = void 0;
        try {
          await ctx.storage.set(KEYS.insights, insights.toJSON());
        } catch {
        }
      }
      bash.dispose();
      try {
        rpcReg?.dispose?.();
      } catch {
      }
    };
  }
});
export {
  index_default as default
};
//# sourceMappingURL=server.js.map
