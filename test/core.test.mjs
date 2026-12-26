import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ContextConfigManager, InsightsStore, PlanController } from '../dist/internal.js';

test('context config: JSONC comments preserved, threshold maps to native free-space buffer and keep', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'flash-ctx-'));
  try {
    const file = path.join(dir, 'opencode.jsonc'); const original = '{\n  // keep this comment\n  "theme": "dark",\n  "compaction": { "auto": true, "keep": { "tokens": 12000 } },\n}\n';
    await writeFile(file, original); const m = new ContextConfigManager({ configDir: dir, env: {} });
    let r = await m.read(); assert.equal(r.ok, true); assert.equal(r.config.thresholdPercent, null); assert.equal(r.config.keepTokens, 12000); assert.equal(r.config.auto, true);
    r = await m.update({ thresholdPercent: 25, keepTokens: 20000 });
    assert.equal(r.ok, true); assert.equal(r.config.thresholdPercent, 25); assert.equal(r.config.buffer, '75%'); assert.equal(r.config.keepTokens, 20000); assert.equal(r.baseline, true);
    const text = await readFile(file, 'utf8'); assert.match(text, /keep this comment/); assert.match(text, /"theme": "dark"/); assert.match(text, /"buffer": "75%"/);
    r = await m.read(); assert.equal(r.ok, true); assert.equal(r.baseline, true);
    r = await m.restore(); assert.equal(r.ok, true); assert.equal(r.config.buffer, null); assert.equal(r.config.keepTokens, 12000); assert.equal(r.config.auto, true);
    const restored = await readFile(file, 'utf8'); assert.match(restored, /keep this comment/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test('context config refuses to clobber external edits and refuses invalid JSON', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'flash-ctx-')); try {
    const file = path.join(dir, 'opencode.json'); await writeFile(file, '{"compaction":{"auto":true}}\n');
    const m = new ContextConfigManager({ configDir: dir, env: {} });
    let r = await m.update({ thresholdPercent: 35 }); assert.equal(r.ok, true);
    await writeFile(file, '{"compaction":{"auto":false,"buffer":"65%"}}\n');
    r = await m.update({ thresholdPercent: 50 }); assert.equal(r.ok, false); assert.equal(r.error.code, 'conflict');
    assert.match(await readFile(file, 'utf8'), /"auto":false/);
    r = await m.restore(); assert.equal(r.ok, false); assert.equal(r.error.code, 'conflict'); assert.match(await readFile(file, 'utf8'), /"auto":false/);
    const bad = path.join(dir, 'opencode.jsonc'); await writeFile(bad, '{ broken');
    const m2 = new ContextConfigManager({ configDir: dir, env: {} }); r = await m2.read(); assert.equal(r.ok, false);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test('context config validates ranges and can clear fields to inherit', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'flash-ctx-')); try {
    const m = new ContextConfigManager({ configDir: dir, env: {} });
    for (const patch of [{}, { thresholdPercent: 9 }, { thresholdPercent: 96 }, { keepTokens: -1 }, { auto: 'yes' }, { nope: 1 }]) { const r = await m.update(patch); assert.equal(r.ok, false); }
    let r = await m.update({ auto: false, background: true, keepTokens: 0, toolOutputMaxBytes: 8192, toolOutputMaxLines: 400 }); assert.equal(r.ok, true); assert.equal(r.config.auto, false); assert.equal(r.config.keepTokens, 0); assert.equal(r.config.toolOutputMaxBytes, 8192);
    r = await m.update({ auto: null, keepTokens: null }); assert.equal(r.ok, true); assert.equal(r.config.auto, null); assert.equal(r.config.keepTokens, null);
    r = await m.restore(); assert.equal(r.ok, true); assert.equal(r.config.background, null); assert.equal(r.config.toolOutputMaxLines, null);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test('plan state machine requires readiness and explicit approval', async () => {
  const p = new PlanController(); await p.initialize('s1', 'off');
  assert.equal((await p.approve('s1')).ok, false);
  let r = await p.set('s1', 'light'); assert.equal(r.ok, true); assert.equal(p.isPlanning('s1'), true); assert.deepEqual(JSON.parse(JSON.stringify(r)), r); assert.equal(Object.hasOwn(r.session, 'approvedAt'), false);
  assert.equal((await p.approve('s1')).error.code, 'not_ready');
  assert.equal(await p.modelIdle('s1'), true); assert.equal(await p.modelIdle('s1'), false);
  r = await p.approve('s1'); assert.equal(r.ok, true); assert.equal(p.isPlanning('s1'), false); assert.equal(r.session.approvedAt !== undefined, true);
  assert.equal((await p.set('s1', 'bad')).ok, false);
  const p2 = new PlanController(); await p2.initialize('s2', 'assess'); assert.equal(p2.activeMode('s2'), 'assess');
});
test('insight aggregation separates model replies from verified evidence and handles zero denominators', () => {
  const i = new InsightsStore();
  assert.equal(i.snapshot('none').session.cacheRatio, null);
  i.startTurn('s'); i.recordRequest('s', { input: 100, output: 20, reasoning: 10, cache: { read: 300, write: 50 } });
  let snap = i.snapshot('s'); assert.equal(snap.session.inputTokens, 100); assert.equal(snap.session.cachedTokens, 300); assert.equal(snap.session.cacheRatio, 0.75); assert.equal(snap.session.requests, 1);
  i.markModelFinished('s'); i.recordTool('s', 'read', 12, false); i.recordTool('s', 'read', 20, true); i.recordCompaction('s', 'auto', 'completed');
  snap = i.snapshot('s'); assert.equal(snap.evidence.verified, false); assert.equal(snap.evidence.modelFinished, true); assert.equal(snap.session.tools.read.calls, 2); assert.equal(snap.session.tools.read.failures, 1);
  i.recordGate('s', { id: 'a', at: 1, script: 'verify.sh', exitCode: 0, durationMs: 30, outcome: 'passed', round: 0, trigger: 'observed' });
  snap = i.snapshot('s'); assert.equal(snap.evidence.verified, true); assert.equal(snap.evidence.attempts.length, 1);
  const next = i.startTurn('s'); assert.equal(next.turn, 2); assert.equal(next.verified, false); assert.equal(next.attempts.length, 0);
});
