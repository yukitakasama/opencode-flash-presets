import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings, normalizeSettings, buildEffective, validateFeaturePatch, parseEnvLocks } from '../dist/internal.js';

test('defaults are safe: delivery gate off, flash plan off, fl-bash only on win32 x64', () => {
  const win = defaultSettings('win32', 'x64');
  assert.equal(win.features.deliveryGate.enabled, false);
  assert.equal(win.features.planMode.defaultMode, 'off');
  assert.equal(win.features.flBash.enabled, true);
  assert.equal(defaultSettings('linux', 'x64').features.flBash.enabled, false);
  assert.equal(defaultSettings('win32', 'arm64').features.flBash.enabled, false);
});
test('normalization ignores bad values and unknown fields without prototype pollution', () => {
  const raw = JSON.parse('{"schemaVersion":1,"features":{"planMode":{"enabled":false,"defaultMode":"bogus","x":1},"deliveryGate":{"maxRepairRounds":99,"timeoutMs":5},"flBash":{"enabled":"yes"},"telemetry":{"enabled":false}},"__proto__":{"polluted":true}}');
  const { settings } = normalizeSettings(raw, 'win32', 'x64');
  assert.equal(settings.features.planMode.enabled, false);
  assert.equal(settings.features.planMode.defaultMode, 'off');
  assert.equal(settings.features.deliveryGate.maxRepairRounds, 2);
  assert.equal(settings.features.deliveryGate.timeoutMs, 600000);
  assert.equal(settings.features.flBash.enabled, true);
  assert.equal(settings.features.telemetry.enabled, false);
  assert.equal({}.polluted, undefined);
});
test('precedence is env lock > saved panel > options > defaults', () => {
  const options = { features: { telemetry: { enabled: false }, deliveryGate: { enabled: true, maxRepairRounds: 3 } } };
  let e = buildEffective(undefined, options, {}, 'win32', 'x64');
  assert.equal(e.settings.features.telemetry.enabled, false);
  assert.equal(e.settings.features.deliveryGate.enabled, true);
  assert.equal(e.settings.features.deliveryGate.maxRepairRounds, 3);
  const saved = { schemaVersion: 1, features: { telemetry: { enabled: true } } };
  e = buildEffective(saved, options, {}, 'win32', 'x64');
  assert.equal(e.settings.features.telemetry.enabled, true);
  assert.equal(e.settings.features.deliveryGate.enabled, true);
  e = buildEffective(saved, options, { OCFLASH_TELEMETRY: '0', OCFLASH_PLAN_MODE: 'assess' }, 'win32', 'x64');
  assert.equal(e.settings.features.telemetry.enabled, false);
  assert.equal(e.settings.features.planMode.defaultMode, 'assess');
  assert.equal(e.locks['telemetry.enabled'], 'OCFLASH_TELEMETRY');
});
test('platform lock disables fl-bash regardless of saved value', () => {
  const e = buildEffective({ schemaVersion: 1, features: { flBash: { enabled: true } } }, {}, {}, 'linux', 'x64');
  assert.equal(e.settings.features.flBash.enabled, false);
  assert.equal(e.locks['flBash.enabled'], 'platform');
  assert.equal(parseEnvLocks({ OCFLASH_FL_BASH: 'wat' }, 'win32', 'x64')['flBash.enabled'], undefined);
});
test('feature patch validates ranges, types and locks without mutating current', () => {
  const current = defaultSettings('win32', 'x64');
  const before = structuredClone(current);
  assert.equal(validateFeaturePatch(current, { deliveryGate: { maxRepairRounds: 6 } }).ok, false);
  assert.equal(validateFeaturePatch(current, { flBash: { timeoutMs: 999 } }).ok, false);
  assert.equal(validateFeaturePatch(current, { planMode: { defaultMode: 'max' } }).ok, false);
  assert.equal(validateFeaturePatch(current, { nope: {} }).ok, false);
  assert.equal(validateFeaturePatch(current, { deliveryGate: { enabled: true } }, { 'deliveryGate.enabled': 'OCFLASH_DELIVERY_GATE' }).ok, false);
  const ok = validateFeaturePatch(current, { deliveryGate: { enabled: true, maxRepairRounds: 5 }, planMode: { defaultMode: 'assess' } }, {});
  assert.equal(ok.ok, true);
  if (ok.ok) { assert.equal(ok.features.deliveryGate.enabled, true); assert.equal(ok.features.planMode.defaultMode, 'assess'); }
  assert.deepEqual(current, before);
});
