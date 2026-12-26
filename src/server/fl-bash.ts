import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chmod, copyFile, mkdir, readFile, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { cleanEnv, killTree } from './gate.ts';
export type BashForeground = { exitCode: number | null; stdout: string; stderr: string; timedOut: boolean; durationMs: number; truncated: boolean };
export type BashJobInfo = { id: string; command: string; cwd: string; status: 'running' | 'completed' | 'failed' | 'cancelled' | 'timed_out'; exitCode: number | null; startedAt: number; endedAt?: number };
type Job = BashJobInfo & { child: ReturnType<typeof spawn>; output: string; dropped: number; timer?: ReturnType<typeof setTimeout> };
export function flBashSupported(platform = process.platform, arch = process.arch) { return platform === 'win32' && arch === 'x64'; }
export class FlBashManager {
  private jobs = new Map<string, Job>(); private executable?: string;
  constructor(private vendorDir: string, private env: NodeJS.ProcessEnv = process.env) {}
  async ensureExecutable(): Promise<string> {
    if (!flBashSupported()) throw new Error('fl-bash 仅支持 Windows x64');
    if (this.executable) return this.executable;
    const source = path.join(this.vendorDir, 'flash-sh.exe'), sidecar = source + '.sha256';
    const bytes = await readFile(source); const hash = createHash('sha256').update(bytes).digest('hex');
    const expected = (await readFile(sidecar, 'utf8')).trim().split(/\s+/)[0]; if (hash !== expected) throw new Error('随包 fl-bash 校验和不匹配，拒绝执行');
    const base = this.env.OCFLASH_CACHE_DIR || (this.env.LOCALAPPDATA ? path.join(this.env.LOCALAPPDATA, 'opencode-flash-presets') : path.join(os.homedir(), '.cache', 'opencode-flash-presets'));
    const dir = path.join(base, 'bin', hash); const target = path.join(dir, 'flash-sh.exe');
    try { const info = await stat(target); if (info.isFile() && info.size === bytes.length) { this.executable = target; return target; } } catch {}
    await mkdir(dir, { recursive: true, mode: 0o700 }); const tmp = target + '.' + process.pid + '.' + randomBytes(4).toString('hex') + '.tmp'; await copyFile(source, tmp); try { await chmod(tmp, 0o444); } catch {} try { await stat(target); } catch { try { await import('node:fs/promises').then(fs => fs.rename(tmp, target)); } catch { try { const info = await stat(target); if (info.size !== bytes.length) throw new Error('无法安装 fl-bash 只读副本'); } catch { throw new Error('无法安装 fl-bash 只读副本'); } } finally { try { await chmod(target, 0o444); } catch {} } }
    this.executable = target; return target;
  }
  async runForeground(command: string, cwd: string, timeoutMs: number, maxChars = 65536): Promise<BashForeground> {
    const exe = await this.ensureExecutable(); const started = Date.now();
    return await new Promise((resolve) => {
      const child = spawn(exe, ['-c', command], { cwd, env: { ...cleanEnv(this.env), NO_COLOR: '1', TERM: 'dumb' }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '', stderr = '', timedOut = false, truncated = false, settled = false;
      const append = (cur: string, chunk: Buffer) => { const next = cur + chunk.toString('utf8'); if (next.length <= maxChars) return next; truncated = true; return next.slice(0, maxChars); };
      const finish = (exitCode: number | null) => { if (settled) return; settled = true; clearTimeout(timer); resolve({ exitCode, stdout, stderr, timedOut, durationMs: Date.now() - started, truncated }); };
      const timer = setTimeout(() => { timedOut = true; killTree(child.pid); }, timeoutMs);
      child.stdout?.on('data', (c: Buffer) => { stdout = append(stdout, c); }); child.stderr?.on('data', (c: Buffer) => { stderr = append(stderr, c); });
      child.on('error', (e) => { stderr += '\n' + e.message; finish(null); }); child.on('close', (code) => finish(code));
    });
  }
  async startBackground(command: string, cwd: string, timeoutMs: number): Promise<BashJobInfo> {
    const exe = await this.ensureExecutable(); const id = 'flj_' + randomBytes(6).toString('hex'); const startedAt = Date.now();
    const child = spawn(exe, ['-c', command], { cwd, env: { ...cleanEnv(this.env), NO_COLOR: '1', TERM: 'dumb' }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const job: Job = { id, command, cwd, status: 'running', exitCode: null, startedAt, child, output: '', dropped: 0 }; this.jobs.set(id, job);
    const limit = 128 * 1024; const append = (chunk: Buffer) => { job.output += chunk.toString('utf8'); if (job.output.length > limit) { const cut = job.output.length - limit; job.dropped += cut; job.output = job.output.slice(cut); } };
    child.stdout?.on('data', append); child.stderr?.on('data', append);
    job.timer = setTimeout(() => { if (job.status === 'running') { job.status = 'timed_out'; killTree(child.pid); } }, timeoutMs);
    child.on('error', (e) => { append(Buffer.from('\n' + e.message)); job.status = 'failed'; job.exitCode = null; job.endedAt = Date.now(); if (job.timer) clearTimeout(job.timer); });
    child.on('close', (code) => { if (job.status === 'running') job.status = code === 0 ? 'completed' : 'failed'; job.exitCode = code; job.endedAt = Date.now(); if (job.timer) clearTimeout(job.timer); });
    return this.info(job);
  }
  private info(job: Job): BashJobInfo { return { id: job.id, command: job.command, cwd: job.cwd, status: job.status, exitCode: job.exitCode, startedAt: job.startedAt, ...(job.endedAt ? { endedAt: job.endedAt } : {}) }; }
  list(): BashJobInfo[] { return [...this.jobs.values()].map(j => this.info(j)); }
  output(id: string, offset = 0, maxChars = 32768): { ok: true; job: BashJobInfo; text: string; nextOffset: number; dropped: number } | { ok: false; error: string } {
    const job = this.jobs.get(id); if (!job) return { ok: false, error: '未知任务 ' + id }; const from = Math.max(0, Math.min(job.output.length, Math.floor(offset))); const text = job.output.slice(from, from + Math.max(1, Math.min(65536, Math.floor(maxChars))));
    return { ok: true, job: this.info(job), text, nextOffset: from + text.length, dropped: job.dropped };
  }
  stop(id: string): { ok: boolean; job?: BashJobInfo; error?: string } { const job = this.jobs.get(id); if (!job) return { ok: false, error: '未知任务 ' + id }; if (job.status === 'running') { job.status = 'cancelled'; killTree(job.child.pid); job.endedAt = Date.now(); if (job.timer) clearTimeout(job.timer); } return { ok: true, job: this.info(job) }; }
  dispose() { for (const job of this.jobs.values()) { if (job.status === 'running') { job.status = 'cancelled'; killTree(job.child.pid); job.endedAt = Date.now(); } if (job.timer) clearTimeout(job.timer); } }
}
