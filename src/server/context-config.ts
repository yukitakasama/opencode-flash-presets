import { applyEdits, modify, parseTree } from 'jsonc-parser';
import { access, mkdir, open, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ContextConfig, ContextConfigError, ContextConfigPatch, ContextConfigResult } from '../shared/types.ts';

const MANAGED = [
  ['compaction', 'auto'],
  ['compaction', 'background'],
  ['compaction', 'buffer'],
  ['compaction', 'keep', 'tokens'],
  ['tool_output', 'max_bytes'],
  ['tool_output', 'max_lines'],
] as const;
type ManagedPath = readonly string[];
type Baseline = { version: 1; configPath: string; original: Record<string, unknown>; lastWritten: Record<string, unknown>; written: string[] };
const ABSENT = Symbol('absent');
const keyOf = (p: ManagedPath) => p.join('.');
const isObj = (v: unknown): v is Record<string, any> => v !== null && typeof v === 'object' && !Array.isArray(v);
const clone = <T>(v: T): T => structuredClone(v);
const encode = (v: unknown) => v === ABSENT || v === undefined ? { absent: true } : { value: clone(v) };
const decode = (v: any) => isObj(v) && v.absent === true ? ABSENT : isObj(v) ? clone(v.value) : ABSENT;
function valueAt(root: unknown, p: ManagedPath): unknown {
  let cur: any = root;
  for (const k of p) { if (!isObj(cur) || !Object.prototype.hasOwnProperty.call(cur, k)) return ABSENT; cur = cur[k]; }
  return cur === undefined ? ABSENT : clone(cur);
}
function equal(a: unknown, b: unknown): boolean {
  if (a === ABSENT || b === ABSENT) return a === b;
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => equal(v, b[i]));
  if (isObj(a) && isObj(b)) { const ka = Object.keys(a), kb = Object.keys(b); return ka.length === kb.length && ka.every(k => equal(a[k], b[k])); }
  return false;
}
export function globalConfigDir(env: NodeJS.ProcessEnv = process.env, home: string = os.homedir()): string {
  return env.OPENCODE_CONFIG_DIR || path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'opencode');
}
export function baselinePath(dir: string): string { return path.join(dir, 'flash-presets-config-baseline.json'); }
async function exists(file: string): Promise<boolean> { try { await access(file); return true; } catch { return false; } }
async function sleep(ms: number) { await new Promise(r => setTimeout(r, ms)); }
async function withLock<T>(target: string, fn: () => Promise<T>): Promise<T> {
  const lock = target + '.flash-presets.lock';
  const deadline = Date.now() + 5000;
  let handle;
  while (!handle) {
    try { handle = await open(lock, 'wx', 0o600); }
    catch (error: any) {
      if (error?.code !== 'EEXIST') throw error;
      try { const s = await stat(lock); if (Date.now() - s.mtimeMs > 30000) { await unlink(lock); continue; } } catch {}
      if (Date.now() > deadline) throw Object.assign(new Error('等待配置锁超时'), { code: 'conflict' });
      await sleep(35);
    }
  }
  try { return await fn(); }
  finally { try { await handle.close(); } catch {} try { await unlink(lock); } catch {} }
}
async function atomicWrite(file: string, data: string) {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + '.' + process.pid + '.' + Date.now() + '.tmp';
  await writeFile(tmp, data, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  try { await rename(tmp, file); } catch (error) { try { await unlink(tmp); } catch {} throw error; }
}
function err(code: ContextConfigError['code'], message: string, p?: string): { ok: false; error: ContextConfigError } { return { ok: false, error: { code, message, ...(p ? { path: p } : {}) } }; }
async function readJson(file: string, fallback: unknown): Promise<{ ok: true; value: any; exists: boolean } | { ok: false; error: ContextConfigError }> {
  let text: string;
  try { text = await readFile(file, 'utf8'); } catch (e: any) { if (e?.code === 'ENOENT') return { ok: true, value: fallback, exists: false }; return err('permission', e?.message || String(e), file); }
  const errors: any[] = []; const root = parseTree(text, errors, { allowTrailingComma: true, disallowComments: false });
  if (errors.length || root === undefined) return err('invalid_json', '配置文件不是有效的 JSONC: ' + (errors[0]?.error ?? 'unknown'), file);
  const value: any = {}; // Convert parse tree through jsonc-parser's parse result to preserve normal values.
  // parseTree lacks direct values on nodes; parse the validated text again.
  const parsed = (await import('jsonc-parser')).parse(text, [], { allowTrailingComma: true, disallowComments: false });
  return { ok: true, value: parsed ?? {}, exists: true };
}
async function pickConfig(dir: string): Promise<{ file: string; warnings: string[] }> {
  const jsonc = path.join(dir, 'opencode.jsonc'), json = path.join(dir, 'opencode.json');
  const hc = await exists(jsonc), hj = await exists(json);
  if (hc && hj) return { file: jsonc, warnings: ['同时存在 opencode.json 与 opencode.jsonc；本编辑器只写入 opencode.jsonc，请确认宿主实际读取的层'] };
  if (hc) return { file: jsonc, warnings: [] };
  if (hj) return { file: json, warnings: [] };
  return { file: json, warnings: ['尚无全局用户配置，将创建 opencode.json'] };
}
function parseBuffer(buffer: unknown): { thresholdPercent: number | null; buffer: string | number | null } {
  if (typeof buffer === 'string' && /^([1-9]\d?(\.\d+)?)%$/.test(buffer)) { const n = 100 - Number.parseFloat(buffer); return { thresholdPercent: Number.isFinite(n) ? Math.round(n * 100) / 100 : null, buffer }; }
  return { thresholdPercent: null, buffer: typeof buffer === 'number' || typeof buffer === 'string' ? buffer : null };
}
export function toContextConfig(root: any): ContextConfig {
  const c = isObj(root?.compaction) ? root.compaction : {}; const t = isObj(root?.tool_output) ? root.tool_output : {}; const b = parseBuffer(c.buffer);
  return { thresholdPercent: b.thresholdPercent, buffer: b.buffer, auto: typeof c.auto === 'boolean' ? c.auto : null, background: typeof c.background === 'boolean' ? c.background : null, keepTokens: typeof c.keep?.tokens === 'number' ? c.keep.tokens : null, toolOutputMaxBytes: typeof t.max_bytes === 'number' ? t.max_bytes : null, toolOutputMaxLines: typeof t.max_lines === 'number' ? t.max_lines : null };
}
function validatePatch(patch: unknown): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  if (!isObj(patch)) return { ok: false, error: '补丁必须是对象' };
  const out: Record<string, unknown> = {};
  const intOrNull = (k: string, v: unknown, min: number, max: number) => { if (v === null) return; if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min || v > max) throw new Error(k + ' 必须是 ' + min + '–' + max + ' 的整数，或 null 继承宿主'); };
  try {
    for (const [k, v] of Object.entries(patch)) {
      if (['__proto__', 'constructor', 'prototype'].includes(k)) throw new Error('不安全的字段');
      if (k === 'thresholdPercent') { if (v !== null) { if (typeof v !== 'number' || !Number.isFinite(v) || v < 10 || v > 95) throw new Error('thresholdPercent 必须在 10–95 之间'); out.buffer = v === null ? null : String(Math.round((100 - v) * 100) / 100) + '%'; } else out.buffer = null; }
      else if (k === 'auto' || k === 'background') { if (v !== null && typeof v !== 'boolean') throw new Error(k + ' 必须是布尔值或 null'); out[k] = v; }
      else if (k === 'keepTokens') { intOrNull(k, v, 0, 500000); out.keepTokens = v; }
      else if (k === 'toolOutputMaxBytes') { intOrNull(k, v, 256, 10 * 1024 * 1024); out.toolOutputMaxBytes = v; }
      else if (k === 'toolOutputMaxLines') { intOrNull(k, v, 1, 200000); out.toolOutputMaxLines = v; }
      else throw new Error('不支持的上下文字段: ' + k);
    }
    return { ok: true, value: out };
  } catch (e: any) { return { ok: false, error: e?.message || String(e) }; }
}
const NATIVE_KEYS: Record<string, [ManagedPath, string]> = {
  buffer: [['compaction', 'buffer'], 'buffer'], auto: [['compaction', 'auto'], 'auto'], background: [['compaction', 'background'], 'background'],
  keepTokens: [['compaction', 'keep', 'tokens'], 'keepTokens'], toolOutputMaxBytes: [['tool_output', 'max_bytes'], 'toolOutputMaxBytes'], toolOutputMaxLines: [['tool_output', 'max_lines'], 'toolOutputMaxLines'],
};
export class ContextConfigManager {
  readonly dir: string; readonly env: NodeJS.ProcessEnv;
  constructor(options: { configDir?: string; env?: NodeJS.ProcessEnv } = {}) { this.env = options.env ?? process.env; this.dir = options.configDir ?? globalConfigDir(this.env); }
  async projectWarnings(workspace?: string): Promise<string[]> {
    const out: string[] = []; if (this.env.OPENCODE_CONFIG) out.push('设置了 OPENCODE_CONFIG；显式配置层优先于本页写入的全局配置');
    if (!workspace) return out;
    let cur = path.resolve(workspace); const stop = path.parse(cur).root;
    while (true) {
      for (const rel of ['.opencode/opencode.jsonc', '.opencode/opencode.json', '.opencode/opencode.jsonc', '.opencode/opencode.json']) {
        const f = path.join(cur, rel); if (await exists(f)) out.push('检测到项目配置 ' + f + '：若其中设置了 compaction/tool_output，将覆盖全局值');
      }
      if (cur === stop) break; const up = path.dirname(cur); if (up === cur) break; cur = up;
    }
    return [...new Set(out)];
  }
  async read(workspace?: string): Promise<ContextConfigResult> {
    const pick = await pickConfig(this.dir);
    try {
      const parsed = await readJson(pick.file, {}); if (!parsed.ok) return parsed;
      return { ok: true, config: toContextConfig(parsed.value), path: pick.file, warnings: [...pick.warnings, ...(await this.projectWarnings(workspace))], baseline: await exists(baselinePath(this.dir)) };
    } catch (e: any) { return err(e?.code === 'EACCES' || e?.code === 'EPERM' ? 'permission' : 'internal', e?.message || String(e), pick.file); }
  }
  private async readBaseline(file: string): Promise<Baseline | undefined> {
    try { const raw = JSON.parse(await readFile(baselinePath(this.dir), 'utf8')); return raw?.configPath === file && raw?.version === 1 ? raw : undefined; } catch { return undefined; }
  }
  async update(patch: ContextConfigPatch): Promise<ContextConfigResult> {
    const valid = validatePatch(patch); if (!valid.ok) return err('invalid', valid.error);
    if (Object.keys(valid.value).length === 0) return err('invalid', '没有要更新的字段');
    const pick = await pickConfig(this.dir);
    try {
      return await withLock(pick.file, async () => {
        const parsed = await readJson(pick.file, {}); if (!parsed.ok) return parsed;
        const text = parsed.exists ? await readFile(pick.file, 'utf8') : '';
        let baseline = await this.readBaseline(pick.file);
        if (baseline) {
          for (const p of MANAGED) { const k = keyOf(p); if (!(k in baseline.lastWritten)) continue; const cur = valueAt(parsed.value, p), expected = decode(baseline.lastWritten[k]); if (!equal(cur, expected)) return err('conflict', '字段 ' + k + ' 已被外部修改；拒绝覆盖。可先恢复原值或清除基线后重试', pick.file); }
        } else {
          baseline = { version: 1, configPath: pick.file, original: {}, lastWritten: {}, written: [] };
          for (const p of MANAGED) { const k = keyOf(p); const original = encode(valueAt(parsed.value, p)); baseline.original[k] = original; baseline.lastWritten[k] = clone(original); }
        }
        let nextText = parsed.exists ? text : '{}\n';
        const operations: Array<{ path: ManagedPath; value: unknown }> = [];
        for (const [k, v] of Object.entries(valid.value)) { const [p] = NATIVE_KEYS[k]; operations.push({ path: p, value: v }); }
        for (const op of operations) nextText = applyEdits(nextText, modify(nextText, [...op.path], op.value === null ? undefined : op.value, { formattingOptions: { insertSpaces: true, tabSize: 2, eol: '\n' } }));
        const errors: any[] = []; const checked = (await import('jsonc-parser')).parse(nextText, errors, { allowTrailingComma: true }); if (errors.length || !isObj(checked)) return err('internal', '编辑后的配置未通过 JSONC 复核，未写入', pick.file);
        await atomicWrite(pick.file, nextText.endsWith('\n') ? nextText : nextText + '\n');
        for (const op of operations) { const k = keyOf(op.path); baseline.lastWritten[k] = encode(op.value === null ? ABSENT : op.value); if (!baseline.written.includes(k)) baseline.written.push(k); }
        await atomicWrite(baselinePath(this.dir), JSON.stringify(baseline, null, 2) + '\n');
        return { ok: true as const, config: toContextConfig(checked), path: pick.file, warnings: ['已写入全局用户配置；由 OpenCode 配置观察器热加载，实际触发还受模型窗口与更高优先级配置影响', ...(await this.projectWarnings())], baseline: true, reloadPending: true };
      });
    } catch (e: any) { return err(e?.code === 'EACCES' || e?.code === 'EPERM' ? 'permission' : e?.code === 'conflict' ? 'conflict' : 'internal', e?.message || String(e), pick.file); }
  }
  async restore(): Promise<ContextConfigResult> {
    const pick = await pickConfig(this.dir);
    try {
      return await withLock(pick.file, async () => {
        const baseline = await this.readBaseline(pick.file); if (!baseline) return err('not_found', '没有可恢复的插件基线', pick.file);
        const parsed = await readJson(pick.file, {}); if (!parsed.ok) return parsed;
        for (const p of MANAGED) { const k = keyOf(p); if (!(k in baseline.lastWritten)) continue; if (!equal(valueAt(parsed.value, p), decode(baseline.lastWritten[k]))) return err('conflict', '字段 ' + k + ' 在插件写入后又被修改；为避免覆盖外部编辑，未恢复', pick.file); }
        let nextText = await readFile(pick.file, 'utf8');
        for (const p of MANAGED) { const k = keyOf(p); if (!(baseline.written ?? []).includes(k)) continue; const original = decode(baseline.original[k]); nextText = applyEdits(nextText, modify(nextText, [...p], original === ABSENT ? undefined : original, { formattingOptions: { insertSpaces: true, tabSize: 2, eol: '\n' } })); }
        const errors: any[] = []; const checked = (await import('jsonc-parser')).parse(nextText, errors, { allowTrailingComma: true }); if (errors.length || !isObj(checked)) return err('internal', '恢复后的配置未通过 JSONC 复核，未写入', pick.file);
        await atomicWrite(pick.file, nextText.endsWith('\n') ? nextText : nextText + '\n'); await unlink(baselinePath(this.dir));
        return { ok: true as const, config: toContextConfig(checked), path: pick.file, warnings: ['已还原插件接管前的压缩与工具输出字段（仅限仍等于插件上次写入值的字段）'], baseline: false, reloadPending: true };
      });
    } catch (e: any) { return err(e?.code === 'EACCES' || e?.code === 'EPERM' ? 'permission' : e?.code === 'conflict' ? 'conflict' : 'internal', e?.message || String(e), pick.file); }
  }
}
