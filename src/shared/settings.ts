import { PACKAGE_NAME, SETTINGS_VERSION } from './types.ts';
import type { EffectiveSettings, FeaturePatch, FeatureSettings, PlanMode, SettingsV1 } from './types.ts';
const MODES = new Set<PlanMode>(['off', 'light', 'assess']);
const UNSAFE = new Set(['__proto__', 'constructor', 'prototype']);
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const bool = (v: unknown, fallback: boolean): boolean => typeof v === 'boolean' ? v : fallback;
const int = (v: unknown, fallback: number, min: number, max: number): number => typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max ? v : fallback;
export const isWin32x64 = (platform: NodeJS.Platform = process.platform, arch: string = process.arch): boolean => platform === 'win32' && arch === 'x64';
export function defaultSettings(platform: NodeJS.Platform = process.platform, arch: string = process.arch): SettingsV1 {
  return { schemaVersion: SETTINGS_VERSION, features: { planMode: { enabled: true, defaultMode: 'off' }, deliveryGate: { enabled: false, maxRepairRounds: 2, timeoutMs: 600000 }, flBash: { enabled: isWin32x64(platform, arch), preferOverNativeShell: true, timeoutMs: 120000 }, telemetry: { enabled: true } } };
}
function sanitizeFeature<K extends keyof FeatureSettings>(key: K, raw: unknown, fallback: FeatureSettings[K]): FeatureSettings[K] {
  if (!isObj(raw)) return structuredClone(fallback);
  if (key === 'planMode') {
    const f = fallback as FeatureSettings['planMode'];
    return { enabled: bool(raw.enabled, f.enabled), defaultMode: typeof raw.defaultMode === 'string' && MODES.has(raw.defaultMode as PlanMode) ? raw.defaultMode as PlanMode : f.defaultMode } as FeatureSettings[K];
  }
  if (key === 'deliveryGate') {
    const f = fallback as FeatureSettings['deliveryGate'];
    return { enabled: bool(raw.enabled, f.enabled), maxRepairRounds: int(raw.maxRepairRounds, f.maxRepairRounds, 0, 5), timeoutMs: int(raw.timeoutMs, f.timeoutMs, 1000, 3600000) } as FeatureSettings[K];
  }
  if (key === 'flBash') {
    const f = fallback as FeatureSettings['flBash'];
    return { enabled: bool(raw.enabled, f.enabled), preferOverNativeShell: bool(raw.preferOverNativeShell, f.preferOverNativeShell), timeoutMs: int(raw.timeoutMs, f.timeoutMs, 1000, 600000) } as FeatureSettings[K];
  }
  const f = fallback as FeatureSettings['telemetry'];
  return { enabled: bool(raw.enabled, f.enabled) } as FeatureSettings[K];
}
export function normalizeSettings(raw: unknown, platform: NodeJS.Platform = process.platform, arch: string = process.arch): { settings: SettingsV1; warnings: string[] } {
  const base = defaultSettings(platform, arch); const warnings: string[] = [];
  if (raw === undefined || raw === null) return { settings: base, warnings };
  if (!isObj(raw)) return { settings: base, warnings: ['设置记录不是对象，已使用默认值'] };
  if (raw.schemaVersion !== undefined && raw.schemaVersion !== SETTINGS_VERSION) warnings.push(`不支持的设置版本 ${String(raw.schemaVersion)}，可识别字段继续使用默认值`);
  const features = isObj(raw.features) ? raw.features : {};
  for (const key of ['planMode', 'deliveryGate', 'flBash', 'telemetry'] as const) (base.features as any)[key] = sanitizeFeature(key, features[key], (base.features as any)[key]);
  return { settings: base, warnings };
}
export function parseEnvLocks(env: Record<string, string | undefined>, platform: NodeJS.Platform, arch: string): Record<string, string> {
  const locks: Record<string, string> = {};
  const p = env.OCFLASH_PLAN_MODE;
  if (p !== undefined && MODES.has(p as PlanMode)) locks['planMode.defaultMode'] = 'OCFLASH_PLAN_MODE';
  for (const [name, key] of [['OCFLASH_DELIVERY_GATE', 'deliveryGate.enabled'], ['OCFLASH_FL_BASH', 'flBash.enabled'], ['OCFLASH_TELEMETRY', 'telemetry.enabled']] as const) {
    const v = env[name]; if (v === '0' || v === '1') locks[key] = name;
  }
  if (!isWin32x64(platform, arch)) locks['flBash.enabled'] = 'platform';
  return locks;
}
export function buildEffective(storedRaw: unknown, optionsRaw: unknown, env: Record<string, string | undefined>, platform: NodeJS.Platform = process.platform, arch: string = process.arch): EffectiveSettings {
  const defaults = defaultSettings(platform, arch);
  const merged: SettingsV1 = { schemaVersion: 1, features: structuredClone(defaults.features) };
  const optionFeatures = isObj(optionsRaw) && isObj(optionsRaw.features) ? optionsRaw.features : isObj(optionsRaw) ? optionsRaw : {};
  for (const key of ['planMode', 'deliveryGate', 'flBash', 'telemetry'] as const) {
    const fromOptions = sanitizeFeature(key, optionFeatures[key], defaults.features[key]);
    const saved = isObj(storedRaw) && isObj(storedRaw.features) ? storedRaw.features[key] : undefined;
    Object.assign(merged.features[key], fromOptions, sanitizeFeature(key, saved, fromOptions));
  }
  const locks = parseEnvLocks(env, platform, arch);
  if (locks['planMode.defaultMode']) merged.features.planMode.defaultMode = env[locks['planMode.defaultMode']] as PlanMode;
  for (const [key, name] of [['deliveryGate.enabled', 'OCFLASH_DELIVERY_GATE'], ['flBash.enabled', 'OCFLASH_FL_BASH'], ['telemetry.enabled', 'OCFLASH_TELEMETRY']] as const) if (locks[key] && locks[key] !== 'platform') (merged.features as any)[key.split('.')[0]][key.split('.')[1]] = env[name] === '1';
  if (!isWin32x64(platform, arch)) merged.features.flBash.enabled = false;
  return { settings: merged, locks, platform: { win32x64: isWin32x64(platform, arch) } };
}
export function validateFeaturePatch(current: SettingsV1, patch: unknown, locks: Record<string, string> = {}): { ok: true; features: FeatureSettings } | { ok: false; error: string } {
  if (!isObj(patch)) return { ok: false, error: 'features 补丁必须是对象' };
  const next = structuredClone(current);
  for (const rawKey of Object.keys(patch)) { if (UNSAFE.has(rawKey) || !['planMode', 'deliveryGate', 'flBash', 'telemetry'].includes(rawKey)) return { ok: false, error: `未知设置分区: ${rawKey}` }; }
  const fail = (e: string) => ({ ok: false as const, error: e });
  const checkObj = (k: string, v: unknown): v is Record<string, unknown> => isObj(v) && Object.keys(v).every(x => !UNSAFE.has(x));
  const block = (k: string, sub: string) => { if (locks[`${k}.${sub}`]) return fail(`${k}.${sub} 由 ${locks[`${k}.${sub}`]} 锁定`); return null; };
  if (patch.planMode !== undefined) { if (!checkObj('planMode', patch.planMode)) return fail('planMode 必须是对象'); const row = patch.planMode as Record<string, unknown>;
    for (const [k, v] of Object.entries(row)) { if (!['enabled', 'defaultMode'].includes(k)) return fail(`未知字段 planMode.${k}`); const l = block('planMode', k); if (l) return l; if (k === 'enabled') { if (typeof v !== 'boolean') return fail('planMode.enabled 必须是布尔值'); next.features.planMode.enabled = v; } else { if (typeof v !== 'string' || !MODES.has(v as PlanMode)) return fail('defaultMode 必须是 off、light 或 assess'); next.features.planMode.defaultMode = v as PlanMode; } } }
  if (patch.deliveryGate !== undefined) { if (!checkObj('deliveryGate', patch.deliveryGate)) return fail('deliveryGate 必须是对象'); const row = patch.deliveryGate as Record<string, unknown>;
    for (const [k, v] of Object.entries(row)) { if (!['enabled', 'maxRepairRounds', 'timeoutMs'].includes(k)) return fail(`未知字段 deliveryGate.${k}`); const l = block('deliveryGate', k); if (l) return l; if (k === 'enabled') { if (typeof v !== 'boolean') return fail('deliveryGate.enabled 必须是布尔值'); next.features.deliveryGate.enabled = v; } else if (k === 'maxRepairRounds') { if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0 || v > 5) return fail('maxRepairRounds 必须是 0–5 的整数'); next.features.deliveryGate.maxRepairRounds = v; } else { if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 1000 || v > 3600000) return fail('deliveryGate.timeoutMs 必须是 1000–3600000 的整数'); next.features.deliveryGate.timeoutMs = v; } } }
  if (patch.flBash !== undefined) { if (!checkObj('flBash', patch.flBash)) return fail('flBash 必须是对象'); const row = patch.flBash as Record<string, unknown>;
    for (const [k, v] of Object.entries(row)) { if (!['enabled', 'preferOverNativeShell', 'timeoutMs'].includes(k)) return fail(`未知字段 flBash.${k}`); const l = block('flBash', k); if (l) return l; if (k === 'enabled' || k === 'preferOverNativeShell') { if (typeof v !== 'boolean') return fail(`flBash.${k} 必须是布尔值`); next.features.flBash[k] = v; } else { if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 1000 || v > 600000) return fail('flBash.timeoutMs 必须是 1000–600000 的整数'); next.features.flBash.timeoutMs = v; } } }
  if (patch.telemetry !== undefined) { if (!checkObj('telemetry', patch.telemetry)) return fail('telemetry 必须是对象'); const row = patch.telemetry as Record<string, unknown>;
    for (const [k, v] of Object.entries(row)) { if (k !== 'enabled') return fail(`未知字段 telemetry.${k}`); const l = block('telemetry', k); if (l) return l; if (typeof v !== 'boolean') return fail('telemetry.enabled 必须是布尔值'); next.features.telemetry.enabled = v; } }
  return { ok: true, features: next.features };
}
export const packageName = PACKAGE_NAME;