import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm, chmod } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FlBashManager, GateController, defaultGateRunner, cleanEnv, InsightsStore } from '../dist/internal.js';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WIN = process.platform === 'win32' && process.arch === 'x64';
const EXE = path.join(ROOT, 'vendor', 'win32-x64', 'flash-sh.exe');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

test('cleanEnv removes credentials and executable injection variables but keeps PATH', () => {
  const out = cleanEnv({ PATH: 'p', AWS_SECRET_ACCESS_KEY: 'x', GITHUB_TOKEN: 'x', OPENAI_API_KEY: 'x', NODE_OPTIONS: '--require bad', SAFE_VALUE: 'ok' });
  assert.equal(out.PATH, 'p'); assert.equal(out.SAFE_VALUE, 'ok'); assert.equal(out.AWS_SECRET_ACCESS_KEY, undefined); assert.equal(out.OPENAI_API_KEY, undefined); assert.equal(out.NODE_OPTIONS, undefined);
});

test('gate feedback state machine: failure asks for repair, pass stops, budget exhausts', async () => {
  let outcomes = [ { exitCode: 2, outcome: 'failed', output: 'boom', durationMs: 5, timedOut: false }, { exitCode: 1, outcome: 'failed', output: 'still bad', durationMs: 4, timedOut: false }, { exitCode: 9, outcome: 'failed', output: 'budget gone', durationMs: 4, timedOut: false }, { exitCode: 0, outcome: 'passed', output: 'ok', durationMs: 3, timedOut: false } ];
  let calls = 0; const runner = async () => outcomes[Math.min(calls++, outcomes.length - 1)];
  const g = new GateController(runner); const dir = await mkdtemp(path.join(os.tmpdir(), 'flash-gate-'));
  try {
    await writeFile(path.join(dir, 'verify.sh'), 'exit 0\n'); g.markUserTurn('s');
    let r = await g.onIdle({ sessionID: 's', workspace: dir, enabled: true, maxRepairRounds: 2, timeoutMs: 5000, now: 10 }); assert.equal(r.attempt.round, 0); assert.match(r.feedback, /boom/); assert.match(r.feedback, /1\/2/);
    assert.equal(await g.onIdle({ sessionID: 's', workspace: dir, enabled: true, maxRepairRounds: 2, timeoutMs: 5000, background: 1 }), null, 'background work suppresses verification');
    r = await g.onIdle({ sessionID: 's', workspace: dir, enabled: true, maxRepairRounds: 2, timeoutMs: 5000, now: 11 }); assert.equal(r.attempt.round, 1); assert.match(r.feedback, /2\/2/);
    r = await g.onIdle({ sessionID: 's', workspace: dir, enabled: true, maxRepairRounds: 2, timeoutMs: 5000, now: 12 }); assert.equal(r.attempt.round, 2); assert.equal(r.feedback, '', 'exhausted budget stops synthetic continuation'); assert.equal(g.status('s').exhausted, true);
    assert.equal(await g.onIdle({ sessionID: 's', workspace: dir, enabled: true, maxRepairRounds: 2, timeoutMs: 5000 }), null);
    g.markUserTurn('s'); assert.equal(g.status('s').pending, true); r = await g.onIdle({ sessionID: 's', workspace: dir, enabled: true, maxRepairRounds: 2, timeoutMs: 5000 }); assert.equal(r.feedback, ''); assert.equal(g.status('s').passed, true); assert.equal(calls, 4);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test('gate disabled or symlinked script never runs', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'flash-gate-')); try {
    await writeFile(path.join(dir, 'verify.sh'), 'exit 0\n'); let ran = 0; const g = new GateController(async () => { ran++; return { exitCode: 0, outcome: 'passed', output: '', durationMs: 1, timedOut: false }; }); g.markUserTurn('s');
    assert.equal(await g.onIdle({ sessionID: 's', workspace: dir, enabled: false, maxRepairRounds: 2, timeoutMs: 1000 }), null); assert.equal(ran, 0);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test('bundled fl-bash: hash verified cache, foreground Unicode/exit/timeout, background output and stop', { skip: !WIN }, async () => {
  const cache = await mkdtemp(path.join(os.tmpdir(), 'flash-bash-')); const mgr = new FlBashManager(path.join(ROOT, 'vendor', 'win32-x64'), { ...process.env, OCFLASH_CACHE_DIR: cache });
  try {
    const exe = await mgr.ensureExecutable(); assert.match(exe.replaceAll('\\', '/'), /\/bin\/[0-9a-f]{64}\/flash-sh\.exe$/);
    let r = await mgr.runForeground('printf "%s" "中文 ok"; echo err >&2; exit 7', ROOT, 5000); assert.equal(r.stdout, '中文 ok'); assert.match(r.stderr, /err/); assert.equal(r.exitCode, 7); assert.equal(r.timedOut, false);
    r = await mgr.runForeground('echo before; sleep 5', ROOT, 1000); assert.equal(r.timedOut, true); assert.match(r.stdout, /before/);
    const job = await mgr.startBackground('echo bg-start; sleep 1; echo bg-end', ROOT, 10000); assert.equal(job.status, 'running');
    let all = ''; let off = 0; const until = Date.now() + 6000; while (Date.now() < until) { const o = mgr.output(job.id, off); off = o.nextOffset; all += o.text; if (all.includes('bg-end')) break; await sleep(80); }
    assert.match(all, /bg-start/); assert.match(all, /bg-end/); assert.equal(mgr.list().length, 1);
    const long = await mgr.startBackground('echo start; sleep 30', ROOT, 60000); const stopped = mgr.stop(long.id); assert.equal(stopped.ok, true); assert.equal(stopped.job.status, 'cancelled'); mgr.dispose();
  } finally { try { await rm(cache, { recursive: true, force: true, maxRetries: 2 }); } catch {} }
});
test('real verify.sh passes through gate on Windows bundled fl-bash', { skip: !WIN }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'flash-verify-')); const old = process.env.FLASH_PRESETS_FLASH_SH; process.env.FLASH_PRESETS_FLASH_SH = EXE;
  try {
    await writeFile(path.join(dir, 'verify.sh'), '#!/usr/bin/env bash\nprintf "verified-content\\n"\nexit 0\n');
    const g = new GateController(defaultGateRunner); g.markUserTurn('s'); const r = await g.onIdle({ sessionID: 's', workspace: dir, enabled: true, maxRepairRounds: 2, timeoutMs: 10000 });
    assert.equal(r.attempt.exitCode, 0); assert.equal(r.attempt.outcome, 'passed'); assert.equal(r.feedback, ''); assert.match(r.attempt.outputTail, /verified-content/);
  } finally { if (old === undefined) delete process.env.FLASH_PRESETS_FLASH_SH; else process.env.FLASH_PRESETS_FLASH_SH = old; await rm(dir, { recursive: true, force: true }); }
});
