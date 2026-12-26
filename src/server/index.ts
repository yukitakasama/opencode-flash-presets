import { Plugin } from '@opencode/plugin';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FlashPresetsRpc } from '../rpc.ts';
import { buildEffective, validateFeaturePatch } from '../shared/settings.ts';
import { PLUGIN_ID, PRESETS, type PlanMode } from '../shared/types.ts';
import { ContextConfigManager } from './context-config.ts';
import { FlBashManager } from './fl-bash.ts';
import { GateController, defaultGateRunner } from './gate.ts';
import { InsightsStore } from './insights.ts';
import { PlanController } from './plan-controller.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.resolve(here, '..');
const VENDOR = path.join(packageRoot, 'vendor', 'win32-x64');
const FLASH_AGENTS = new Set<string>(PRESETS.map(p => p.id));
const FL_TOOLS = ['fl_bash', 'fl_job_list', 'fl_job_output', 'fl_job_kill'];
const KEYS = { settings: 'settings.v1', plan: 'plan.sessions.v1', insights: 'insights.v1' } as const;
const PLAN_LIGHT = 'Flash light planning mode is active. Investigate with read-only tools, then produce a concrete, checkable implementation plan for the user. Do not edit or create project files until the user explicitly approves. Wait for approval; approval arrives as a later user message from the host.';
const PLAN_ASSESS = 'Flash assess planning mode is active. First investigate read-only, then directly answer feasibility, difficulty and trade-offs with concrete options grounded in what you inspected. Ask clarifying questions with the native question tool when user-owned choices remain. Once the direction is confirmed, propose a decision-complete plan. Do not edit or create project files until the user explicitly approves.';
function isFlash(agent: unknown): boolean { return typeof agent === 'string' && FLASH_AGENTS.has(agent); }
function extractTokens(event: any): any { return event?.tokens ?? event?.data?.tokens; }
function sidOf(event: any): string | undefined { const s = event?.sessionID ?? event?.data?.sessionID; return typeof s === 'string' ? s : undefined; }
function exitCodeOf(value: any, depth = 0): number | undefined {
  if (depth > 4 || value === null || typeof value !== 'object') return undefined;
  for (const k of ['exitCode', 'exit_code']) if (typeof value[k] === 'number') return value[k];
  for (const k of ['output', 'metadata', 'result']) { const r = exitCodeOf(value[k], depth + 1); if (r !== undefined) return r; }
  return undefined;
}
export default Plugin.define({
  id: PLUGIN_ID,
  async setup(ctx: any) {
    const env = process.env;
    const rawOptions = ctx.options && typeof ctx.options === 'object' ? ctx.options : {};
    let storedRaw: any = await ctx.storage.get(KEYS.settings).catch(() => undefined);
    let effective = buildEffective(storedRaw, rawOptions, env);
    const planner = new PlanController(async (value) => { await ctx.storage.set(KEYS.plan, value); });
    const insights = new InsightsStore(100);
    const gate = new GateController(defaultGateRunner);
    const bash = new FlBashManager(VENDOR, env);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let closed = false;
    try { planner.load(await ctx.storage.get(KEYS.plan)); } catch {}
    try { insights.load(await ctx.storage.get(KEYS.insights)); } catch {}
    const saveInsights = () => { if (closed || timer) return; timer = setTimeout(async () => { timer = undefined; try { await ctx.storage.set(KEYS.insights, insights.toJSON()); } catch {} }, 800); };
    // OpenCode can serve RPC and model execution from different plugin instances. Canonical state lives in ctx.storage;
    // refresh before every hook/tool decision so a UI/RPC change takes effect in the worker handling the next turn.
    async function reloadSettings() { try { storedRaw = await ctx.storage.get(KEYS.settings); effective = buildEffective(storedRaw, rawOptions, env); } catch {} }
    async function reloadPlanner() { try { planner.load(await ctx.storage.get(KEYS.plan)); } catch {} }
    async function reloadAll() { await reloadSettings(); await reloadPlanner(); }
    async function reloadInsights() { if (timer) { clearTimeout(timer); timer = undefined; try { await ctx.storage.set(KEYS.insights, insights.toJSON()); } catch {} } try { const raw = await ctx.storage.get(KEYS.insights); if (raw) insights.load(raw); } catch {} }
    let rpcReg: any;
    let abort = new AbortController();
    const emit = async (name: string, data: any) => { try { await rpcReg?.events.emit(name, data); } catch {} };

    await ctx.agent.transform((editor: any) => {
      for (const preset of PRESETS) {
        const text = readFileSync(path.join(packageRoot, 'presets', preset.file), 'utf8').trim();
        editor.update(preset.id, (agent: any) => {
          agent.name = preset.name; agent.mode = 'primary'; agent.hidden = false;
          agent.description = 'Flash efficiency preset: ' + (preset.id.includes('balance') ? 'balanced guardrails for long troubleshooting or refactoring' : 'lean, budget-first operating rules for everyday coding');
          agent.instructions = text;
        });
      }
    });

    if (effective.platform.win32x64) {
      const commandSchema = { type: 'object', properties: { command: { type: 'string', description: 'Bash command to execute with the bundled fl-bash engine' }, workdir: { type: 'string', description: 'Optional working directory; defaults to the session workspace' }, timeoutMs: { type: 'integer', description: 'Timeout in milliseconds (1000-600000)' }, run_in_background: { type: 'boolean', description: 'Start a background job and return its job id' } }, required: ['command'], additionalProperties: false };
      await ctx.tool.transform((editor: any) => {
        editor.add({ name: 'fl_bash', description: 'Execute a non-interactive Bash command using the bundled Windows x64 fl-bash engine. Subject to OpenCode shell permission checks. Use background mode for long jobs and read them with fl_job_output.', input: commandSchema, output: { type: 'object', additionalProperties: true }, options: { codemode: false }, execute: async (input: any, tctx: any) => {
          await reloadSettings(); const f = effective.settings.features.flBash; if (!f.enabled || !effective.platform.win32x64) throw new Error('fl-bash 已被设置禁用');
          if (!isFlash(tctx.agent)) throw new Error('fl_bash 只对 Flash 预设代理开放');
          if (typeof input.command !== 'string' || !input.command.trim() || input.command.length > 100000) throw new Error('command 必须是非空字符串（不超过 100000 字符）');
          const timeoutMs = input.timeoutMs === undefined ? f.timeoutMs : input.timeoutMs; if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 600000) throw new Error('timeoutMs 必须在 1000-600000 之间');
          const workspace = ctx.location?.directory || process.cwd(); const cwd = input.workdir ? path.resolve(workspace, input.workdir) : workspace;
          await ctx.permission.assert({ sessionID: tctx.sessionID, agent: tctx.agent, action: 'shell', resources: [input.command], metadata: { source: 'flash-presets.fl_bash' } });
          if (input.run_in_background === true) { const job = await bash.startBackground(input.command, cwd, timeoutMs); insights.setBackground(tctx.sessionID, bash.list().filter(j => j.status === 'running').length); saveInsights(); return { output: { jobId: job.id, status: job.status, cwd }, content: 'Started background fl-bash job ' + job.id }; }
          const r = await bash.runForeground(input.command, cwd, timeoutMs); const content = (r.stdout + (r.stderr ? '\n[stderr]\n' + r.stderr : '')).trimEnd(); return { output: { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr, timedOut: r.timedOut, truncated: r.truncated, durationMs: r.durationMs, cwd }, content: content || '(no output; exit ' + String(r.exitCode) + ')' };
        } });
        editor.add({ name: 'fl_job_list', description: 'List fl-bash background jobs owned by this server process.', input: { type: 'object', properties: {}, additionalProperties: false }, output: { type: 'object', additionalProperties: true }, options: { codemode: false }, execute: async (_input: any, tctx: any) => { await reloadSettings(); if (!isFlash(tctx.agent) || !effective.settings.features.flBash.enabled) throw new Error('fl-bash 不可用'); const jobs = bash.list(); return { output: { jobs }, content: jobs.length ? jobs.map(j => j.id + ' ' + j.status + ' exit=' + j.exitCode).join('\n') : 'No background jobs.' }; } });
        editor.add({ name: 'fl_job_output', description: 'Read bounded output from an fl-bash background job, starting at a character offset.', input: { type: 'object', properties: { jobId: { type: 'string' }, offset: { type: 'integer', minimum: 0 } }, required: ['jobId'], additionalProperties: false }, output: { type: 'object', additionalProperties: true }, options: { codemode: false }, execute: async (input: any, tctx: any) => { await reloadSettings(); if (!isFlash(tctx.agent) || !effective.settings.features.flBash.enabled) throw new Error('fl-bash 不可用'); const r = bash.output(input.jobId, input.offset ?? 0); if (!r.ok) throw new Error(r.error); insights.setBackground(tctx.sessionID, bash.list().filter(j => j.status === 'running').length); saveInsights(); return { output: r, content: r.text || '(no output yet)' }; } });
        editor.add({ name: 'fl_job_kill', description: 'Stop an fl-bash background job and its child process tree.', input: { type: 'object', properties: { jobId: { type: 'string' } }, required: ['jobId'], additionalProperties: false }, output: { type: 'object', additionalProperties: true }, options: { codemode: false }, execute: async (input: any, tctx: any) => { await reloadSettings(); if (!isFlash(tctx.agent) || !effective.settings.features.flBash.enabled) throw new Error('fl-bash 不可用'); const r = bash.stop(input.jobId); if (!r.ok) throw new Error(r.error!); insights.setBackground(tctx.sessionID, bash.list().filter(j => j.status === 'running').length); saveInsights(); return { output: r, content: 'Job ' + input.jobId + ': ' + r.job?.status }; } });
      });
    }

    await ctx.session.hook('prompt', async (event: any) => {
      await reloadAll();
      const s = planner.get(event.sessionID); if (s) s.ready = false;
      gate.markUserTurn(event.sessionID); if (effective.settings.features.telemetry.enabled) insights.startTurn(event.sessionID); saveInsights();
    });

    await ctx.session.hook('context', async (event: any) => {
      await reloadAll();
      const sessionID = String(event.sessionID); const flash = isFlash(event.agent);
      if (effective.platform.win32x64) {
        if (!flash || !effective.settings.features.flBash.enabled) for (const name of FL_TOOLS) delete event.tools?.[name];
        else if (effective.settings.features.flBash.preferOverNativeShell) delete event.tools?.shell;
      }
      if (flash && !planner.get(sessionID)) await planner.initialize(sessionID, effective.settings.features.planMode.enabled ? effective.settings.features.planMode.defaultMode : 'off', effective.settings.features.planMode.enabled);
      if (flash && effective.settings.features.planMode.enabled) { const mode = planner.activeMode(sessionID); if (mode === 'light' || mode === 'assess') event.system.push({ type: 'text', text: mode === 'light' ? PLAN_LIGHT : PLAN_ASSESS }); }
    });

    await ctx.permission.hook('evaluate', (event: any) => {
      if (event.action === 'edit' && effective.settings.features.planMode.enabled && planner.isPlanning(String(event.sessionID))) { event.effect = 'deny'; event.message = 'Flash 计划阶段只读：请先让用户通过 /flash-plan approve 或设置页批准计划'; }
    });

    await ctx.session.hook('experimental.idle', async (event: any) => {
      await reloadAll();
      const sessionID = String(event.sessionID); let info: any; try { info = await ctx.session.get({ sessionID }); } catch { return; }
      if (info?.parentID) return; const agent = String(info?.agent ?? ''); if (!isFlash(agent)) return;
      if (effective.settings.features.planMode.enabled && planner.isPlanning(sessionID)) { if (await planner.modelIdle(sessionID)) { await emit('planChanged', { sessionID, mode: planner.activeMode(sessionID), ready: true }); return; } }
      if (effective.settings.features.telemetry.enabled) insights.markModelFinished(sessionID);
      const background = Array.isArray(event.background) ? event.background.length : 0; if (effective.settings.features.telemetry.enabled) insights.setBackground(sessionID, background);
      if (planner.isPlanning(sessionID)) { saveInsights(); return; }
      const f = effective.settings.features.deliveryGate; const workspace = info?.location?.directory ?? info?.directory ?? ctx.location?.directory; if (!workspace) return;
      const g = await gate.onIdle({ sessionID, workspace, enabled: f.enabled, maxRepairRounds: f.maxRepairRounds, timeoutMs: f.timeoutMs, background });
      if (g) { if (effective.settings.features.telemetry.enabled) { insights.recordGate(sessionID, g.attempt); saveInsights(); await emit('insightsChanged', { sessionID }); } if (g.feedback) { try { await ctx.session.synthetic({ sessionID, text: g.feedback, description: 'Flash 交付门验收未通过', metadata: { flashPresets: 'delivery-gate', round: g.attempt.round } }); } catch (e) { g.attempt.outputTail += '\n无法回灌修复请求: ' + String(e); } } }
    });

    const toolStarts = new Map<string, { at: number; tool: string }>();
    await ctx.tool.hook('execute.before', (event: any) => { toolStarts.set(String(event.id), { at: Date.now(), tool: event.tool }); });
    await ctx.tool.hook('execute.after', async (event: any) => {
      const start = toolStarts.get(String(event.id)); toolStarts.delete(String(event.id)); await reloadSettings(); if (!effective.settings.features.telemetry.enabled) return;
      insights.recordTool(String(event.sessionID), event.tool, Date.now() - (start?.at ?? Date.now()), event.status === 'error');
      if (event.status === 'completed' && ['shell', 'fl_bash'].includes(event.tool)) {
        const cmd = typeof event.input?.command === 'string' ? event.input.command : '';
        if (/(?:^|[\\/ ])(verify\.(?:sh|ps1))(?:$|\s)/.test(cmd)) { const code = exitCodeOf(event.result); if (typeof code === 'number') { const now = Date.now(); insights.recordGate(String(event.sessionID), { id: 'observed-' + event.id, at: now, script: 'verify', exitCode: code, durationMs: 0, outcome: code === 0 ? 'passed' : 'failed', round: 0, trigger: 'observed' }); } }
      }
      saveInsights(); await emit('insightsChanged', { sessionID: String(event.sessionID) });
    });

    const config = new ContextConfigManager({ env });
    const snapshotSettings = () => ({ settings: effective.settings, locks: effective.locks, platform: effective.platform, warnings: [...(effective.settings.features.deliveryGate.enabled ? ['交付门启用时会在 Server 用户权限下自动运行工作区的 verify 脚本，不是 DSH 沙箱'] : [])] });
    rpcReg = await ctx.rpc.register(FlashPresetsRpc, {
      getSettings: async () => { await reloadSettings(); return snapshotSettings(); },
      updateFeatures: async (input: any) => { await reloadSettings(); const result = validateFeaturePatch(effective.settings, input.patch, effective.locks); if (!result.ok) return { ok: false, error: { code: 'invalid', message: result.error } }; storedRaw = { schemaVersion: 1, features: result.features }; await ctx.storage.set(KEYS.settings, storedRaw); effective = buildEffective(storedRaw, {}, env); await emit('settingsChanged', { settings: snapshotSettings() }); return { ok: true, ...snapshotSettings() }; },
      resetSettings: async () => { storedRaw = undefined; await ctx.storage.remove(KEYS.settings); effective = buildEffective(undefined, rawOptions, env); await emit('settingsChanged', { settings: snapshotSettings() }); return { ok: true, ...snapshotSettings() }; },
      getContextConfig: async (input: any) => await config.read(input?.workspace || ctx.location?.directory),
      updateContextConfig: async (input: any) => { const r = await config.update(input.patch); if (r.ok) await emit('contextChanged', { config: r.config }); return r; },
      restoreContextConfig: async () => { const r = await config.restore(); if (r.ok) await emit('contextChanged', { config: r.config }); return r; },
      getPlanMode: async (input: any) => { await reloadPlanner(); return { sessionID: input.sessionID, mode: planner.activeMode(input.sessionID), session: planner.get(input.sessionID) ?? null }; },
      setPlanMode: async (input: any) => { const mode = input.mode as PlanMode; if (!['off', 'light', 'assess'].includes(mode)) return { ok: false, error: { code: 'invalid_mode', message: '计划档位必须是 off、light 或 assess' } }; if (mode !== 'off' && !effective.settings.features.planMode.enabled) return { ok: false, error: { code: 'disabled', message: '计划模式设置已关闭' } }; await reloadPlanner(); let info: any; try { info = await ctx.session.get({ sessionID: input.sessionID }); } catch { return { ok: false, error: { code: 'unknown_session', message: '找不到会话' } }; } if (!isFlash(info?.agent)) return { ok: false, error: { code: 'wrong_agent', message: '请先把会话切到 Flash 预设代理' } }; const r = await planner.set(input.sessionID, mode); if (r.ok) await emit('planChanged', { sessionID: input.sessionID, mode, ready: false }); return r; },
      approvePlan: async (input: any) => { await reloadPlanner(); const r = await planner.approve(input.sessionID); if (!r.ok) return r; try { await ctx.session.synthetic({ sessionID: input.sessionID, text: '用户已明确批准上面的计划。现在按已批准的方案执行，并遵守当前 Flash 预设规则。', description: 'Flash 计划已批准，继续执行', metadata: { flashPresets: 'plan-approved' } }); await emit('planChanged', { sessionID: input.sessionID, mode: 'off', ready: false, approved: true }); return { ok: true, session: r.session, continued: true }; } catch (e: any) { return { ok: true, session: r.session, continued: false, warning: '计划已批准，但自动继续失败：' + (e?.message || String(e)) }; } },
      getInsights: async (input: any) => { await reloadInsights(); if (input?.sessionID) return { ok: true, ...insights.snapshot(String(input.sessionID)) }; return { ok: true, generatedAt: Date.now(), evidence: null, sessions: insights.sessions.size, telemetry: effective.settings.features.telemetry.enabled }; },
      runGateNow: async (input: any) => { await reloadSettings(); let info: any; try { info = await ctx.session.get({ sessionID: input.sessionID }); } catch { return { ok: false, error: '找不到会话' }; } if (!isFlash(info?.agent)) return { ok: false, error: '只对 Flash 预设会话开放' }; const workspace = info?.location?.directory ?? info?.directory ?? ctx.location?.directory; const r = await gate.runManual(input.sessionID, workspace, effective.settings.features.deliveryGate.timeoutMs); if (r.attempt) { insights.recordGate(input.sessionID, r.attempt); saveInsights(); await emit('insightsChanged', { sessionID: input.sessionID }); } return r.attempt ? { ok: r.ok, attempt: r.attempt, evidence: insights.snapshot(input.sessionID).evidence } : { ok: false, error: r.error || '无法运行验收' }; },
    } as any);

    abort = new AbortController();
    void (async () => { try { for await (const ev of ctx.event.subscribe({ signal: abort.signal })) { const e: any = ev; const sid = sidOf(e); if (!sid) continue; if (e.type === 'session.step.ended' && effective.settings.features.telemetry.enabled) { insights.recordRequest(sid, extractTokens(e)); } else if (e.type === 'session.compaction.ended') { const reason = e.reason ?? e.data?.reason ?? 'auto'; insights.recordCompaction(sid, reason === 'manual' ? 'manual' : 'auto', 'completed'); saveInsights(); await emit('insightsChanged', { sessionID: sid }); } else if (e.type === 'session.compaction.failed') { const reason = e.reason ?? e.data?.reason ?? 'auto'; insights.recordCompaction(sid, reason === 'manual' ? 'manual' : 'auto', 'failed'); saveInsights(); await emit('insightsChanged', { sessionID: sid }); } } } catch {} })();

    return async () => { closed = true; abort.abort(); if (timer) { clearTimeout(timer); timer = undefined; try { await ctx.storage.set(KEYS.insights, insights.toJSON()); } catch {} } bash.dispose(); try { rpcReg?.dispose?.(); } catch {} };
  },
});
