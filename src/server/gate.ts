import { spawn } from 'node:child_process';
import { lstat, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { GateAttempt } from '../shared/types.ts';
export type GateExecution = { exitCode: number | null; outcome: GateAttempt['outcome']; output: string; durationMs: number; timedOut: boolean };
export type GateRunner = (input: { script: string; cwd: string; timeoutMs: number; signal?: AbortSignal }) => Promise<GateExecution>;
const SECRET = /^(AWS_|GITHUB_|NPM_CONFIG_|DSH_|OCFLASH_|OPENCODE_.*(KEY|TOKEN|SECRET)|.*(?:API_KEY|ACCESS_TOKEN|SECRET|PASSWORD|CREDENTIAL).*)/i;
export function cleanEnv(source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(source)) { if (v === undefined || SECRET.test(k)) continue; if (['NODE_OPTIONS','NODE_PATH','ELECTRON_RUN_AS_NODE','LD_PRELOAD'].includes(k)) continue; out[k] = v; }
  return out;
}
export async function resolveScript(workspace: string, platform: NodeJS.Platform = process.platform): Promise<{ ok: true; script: string } | { ok: false; error: string }> {
  const root = await realpath(workspace).catch(() => path.resolve(workspace));
  const names = platform === 'win32' ? ['verify.ps1', 'verify.sh'] : ['verify.sh', 'verify.ps1'];
  for (const name of names) {
    const candidate = path.join(root, name);
    try {
      const info = await lstat(candidate); if (!info.isFile() || info.isSymbolicLink()) continue;
      const real = await realpath(candidate); const rel = path.relative(root, real); if (rel.startsWith('..') || path.isAbsolute(rel)) continue;
      return { ok: true, script: real };
    } catch (e: any) { if (e?.code !== 'ENOENT') return { ok: false, error: e?.message || String(e) }; }
  }
  return { ok: false, error: '工作区没有常规文件 verify.sh 或 verify.ps1' };
}
function procSpec(script: string, cwd: string, platform: NodeJS.Platform, flashSh?: string): { file: string; args: string[] } {
  if (script.toLowerCase().endsWith('.ps1')) return { file: platform === 'win32' ? 'powershell.exe' : 'pwsh', args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script] };
  if (platform === 'win32' && flashSh) return { file: flashSh, args: ['-c', 'exec "$0"', script] };
  return { file: platform === 'win32' ? 'bash' : '/bin/bash', args: [script] };
}
export function killTree(pid: number | undefined, platform: NodeJS.Platform = process.platform): void {
  if (!pid) return;
  try {
    if (platform === 'win32') spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    else { try { process.kill(-pid, 'SIGKILL'); } catch { process.kill(pid, 'SIGKILL'); } }
  } catch {}
}
export const defaultGateRunner: GateRunner = (input) => new Promise((resolve) => {
  const started = Date.now(); const limit = 32768; let stdout = '', stderr = '';
  const append = (cur: string, chunk: Buffer) => { let next = cur + chunk.toString('utf8'); return next.length > limit ? next.slice(next.length - limit) : next; };
  let spec;
  try { spec = procSpec(input.script, input.cwd, process.platform, process.env.FLASH_PRESETS_FLASH_SH || undefined); } catch (e: any) { resolve({ exitCode: null, outcome: 'error', output: e?.message || String(e), durationMs: 0, timedOut: false }); return; }
  let settled = false, timedOut = false;
  const child = spawn(spec.file, spec.args, { cwd: input.cwd, env: cleanEnv(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
  const finish = (exitCode: number | null, outcome: GateExecution['outcome']) => { if (settled) return; settled = true; clearTimeout(timer); input.signal?.removeEventListener('abort', abort); resolve({ exitCode, outcome, output: (stdout + (stderr ? '\n[stderr]\n' + stderr : '')).slice(-8192), durationMs: Date.now() - started, timedOut }); };
  const abort = () => { killTree(child.pid); finish(null, 'cancelled'); };
  const timer = setTimeout(() => { timedOut = true; killTree(child.pid); }, Math.max(1000, input.timeoutMs));
  input.signal?.addEventListener('abort', abort, { once: true });
  child.stdout?.on('data', (c: Buffer) => { stdout = append(stdout, c); }); child.stderr?.on('data', (c: Buffer) => { stderr = append(stderr, c); });
  child.on('error', (e) => { stderr = append(stderr, Buffer.from(e.message)); finish(null, 'error'); });
  child.on('exit', (code, signal) => { if (timedOut) finish(null, 'timed_out'); else if (signal) finish(null, 'cancelled'); else finish(code, code === 0 ? 'passed' : 'failed'); });
});
export type GateFeedback = { attempt: GateAttempt; feedback: string };
export class GateController {
  private state = new Map<string, { pending: boolean; repairs: number; passed: boolean; exhausted: boolean; running: boolean }>();
  constructor(private runner: GateRunner = defaultGateRunner, private flashSh?: string) {}
  markUserTurn(sessionID: string) { this.state.set(sessionID, { pending: true, repairs: 0, passed: false, exhausted: false, running: false }); }
  status(sessionID: string) { return this.state.get(sessionID) ?? { pending: false, repairs: 0, passed: false, exhausted: false, running: false }; }
  reset(sessionID: string) { this.state.delete(sessionID); }
  private attempt(script: string, round: number, trigger: GateAttempt['trigger'], result: GateExecution, now: number): GateAttempt { return { id: 'gate-' + now.toString(36) + '-' + Math.random().toString(36).slice(2, 7), at: now, script: path.basename(script), exitCode: result.exitCode, durationMs: result.durationMs, outcome: result.outcome, outputTail: result.output.slice(-8192), round, trigger }; }
  async runManual(sessionID: string, workspace: string, timeoutMs: number, now = Date.now()): Promise<{ ok: boolean; attempt?: GateAttempt; error?: string }> {
    const found = await resolveScript(workspace); if (!found.ok) return { ok: false, error: found.error };
    const result = await this.runner({ script: found.script, cwd: workspace, timeoutMs }); return { ok: result.exitCode === 0, attempt: this.attempt(found.script, 0, 'manual', result, now) };
  }
  async onIdle(input: { sessionID: string; workspace: string; enabled: boolean; maxRepairRounds: number; timeoutMs: number; background?: number; now?: number }): Promise<GateFeedback | null> {
    if (!input.enabled || (input.background ?? 0) > 0) return null; const s = this.state.get(input.sessionID); if (!s || s.running || !s.pending || s.passed || s.exhausted) return null;
    const found = await resolveScript(input.workspace); if (!found.ok) return null;
    s.running = true; s.pending = false; let result: GateExecution;
    try { result = await this.runner({ script: found.script, cwd: input.workspace, timeoutMs: input.timeoutMs }); } catch (e: any) { result = { exitCode: null, outcome: 'error', output: e?.message || String(e), durationMs: 0, timedOut: false }; }
    const now = input.now ?? Date.now(); const attempt = this.attempt(found.script, s.repairs, 'auto', result, now); s.running = false;
    if (result.exitCode === 0 && result.outcome === 'passed') { s.passed = true; return { attempt, feedback: '' }; }
    if (s.repairs >= input.maxRepairRounds) { s.exhausted = true; return { attempt, feedback: '' }; }
    s.repairs++; s.pending = true;
    const why = result.outcome === 'timed_out' ? '超时' : result.outcome === 'error' ? '无法启动' : '退出码 ' + String(result.exitCode);
    const feedback = ['[自动交付门] 工作区验收脚本 ' + path.basename(found.script) + ' 未通过（' + why + '）。', '这是第 ' + s.repairs + '/' + input.maxRepairRounds + ' 次修复请求。请根据有界日志修复；不要仅声称完成。', '--- 日志尾部 ---', result.output.slice(-8192) || '（无输出）', '--- 结束 ---'].join('\n');
    return { attempt, feedback };
  }
}
