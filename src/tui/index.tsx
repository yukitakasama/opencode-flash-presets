// @ts-nocheck
import { Plugin, usePlugin } from '@opencode/plugin/tui';
import { createSignal } from 'solid-js';
import { FlashPresetsRpc } from '../rpc.ts';
import { TUI_PLUGIN_ID } from '../shared/types.ts';

function currentSession(context: any): string | undefined { const r = context.ui.router.current(); if (r?.type === 'session' && r.sessionID) return r.sessionID; return undefined; }
function numInput(raw: string | undefined, min: number, max: number, integer = false): number | null | 'cancel' { if (raw === undefined) return 'cancel'; const t = raw.trim(); if (t === '' || t === 'none' || t === 'clear' || t === '继承') return null; const n = Number(t); if (!Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) throw new Error('请输入 ' + min + '–' + max + (integer ? ' 的整数' : ' 的数字') + '，或留空继承'); return n; }
function showError(context: any, e: any) { context.ui.toast.show({ title: 'Flash 预设', message: e?.message || String(e), variant: 'error', duration: 5000 }); }

async function editFeatures(context: any) {
  let rpc = context.client.rpc(FlashPresetsRpc);
  for (;;) {
    const snap = await rpc.getSettings({}); const s = snap.settings.features;
    const options: any[] = [
      { title: '计划模式：' + (s.planMode.enabled ? '启用' : '关闭'), value: 'planEnabled', category: '计划' },
      { title: '默认计划档位：' + s.planMode.defaultMode, value: 'planDefault', category: '计划' },
      { title: '交付门：' + (s.deliveryGate.enabled ? '启用（自动运行 verify）' : '关闭'), value: 'gateEnabled', category: '自动化' },
      { title: '交付门最大修复轮次：' + s.deliveryGate.maxRepairRounds, value: 'gateRounds', category: '自动化' },
      { title: '交付门超时（毫秒）：' + s.deliveryGate.timeoutMs, value: 'gateTimeout', category: '自动化' },
      { title: 'fl-bash：' + (s.flBash.enabled ? '启用' : '关闭') + (snap.platform.win32x64 ? '' : '（仅 Windows x64）'), value: 'bashEnabled', category: 'Shell' },
      { title: 'Flash 会话优先 fl-bash 并隐藏原生 shell：' + (s.flBash.preferOverNativeShell ? '是' : '否'), value: 'bashPrefer', category: 'Shell' },
      { title: 'fl-bash 超时（毫秒）：' + s.flBash.timeoutMs, value: 'bashTimeout', category: 'Shell' },
      { title: '本地效率统计：' + (s.telemetry.enabled ? '开' : '关'), value: 'telemetry', category: '观察' },
      { title: '恢复全部功能设置为默认值', value: 'reset', category: '重置' },
      { title: '返回', value: 'back', category: '完成' },
    ];
    let pick; try { pick = await context.ui.dialog.select({ title: 'Flash 预设 · 功能设置', options, actions: [] }); } catch (e) { showError(context, e); return; }
    if (!pick || pick === 'back') return;
    try {
      if (pick === 'reset') { if (!(await context.ui.dialog.confirm({ title: '恢复默认', message: '只清除面板保存的设置，不改环境变量或 OpenCode 原生压缩配置。继续？' }))) continue; const r = await rpc.resetSettings({}); if (r.ok === false) throw new Error(r.error?.message); context.ui.toast.show({ message: '已恢复默认设置', variant: 'success' }); continue; }
      let patch: any;
      if (pick === 'planEnabled') patch = { planMode: { enabled: !s.planMode.enabled } };
      else if (pick === 'planDefault') { const v = await context.ui.dialog.select({ title: '默认计划档位（仅初始化尚未选择的 Flash 会话）', current: s.planMode.defaultMode, options: [{ title: '关闭', value: 'off' }, { title: '轻量 light：只读并提交计划', value: 'light' }, { title: '研判 assess：先研判、澄清再计划', value: 'assess' }] }); if (!v) continue; patch = { planMode: { defaultMode: v } }; }
      else if (pick === 'gateEnabled') { if (!s.deliveryGate.enabled) { if (!(await context.ui.dialog.confirm({ title: '启用自动交付门？', message: '每轮结束会在 Server 用户权限下自动运行工作区的 verify.ps1（Windows 优先）或 verify.sh，不经过模型工具审批，也不是 DSH 沙箱。仅在信任该工作区脚本时开启。' }))) continue; } patch = { deliveryGate: { enabled: !s.deliveryGate.enabled } }; }
      else if (pick === 'gateRounds') { const raw = await context.ui.dialog.prompt({ title: '最大修复轮次（0–5）', value: String(s.deliveryGate.maxRepairRounds) }); if (raw === undefined) continue; patch = { deliveryGate: { maxRepairRounds: numInput(raw, 0, 5, true) ?? 0 } }; }
      else if (pick === 'gateTimeout') { const raw = await context.ui.dialog.prompt({ title: '交付门超时毫秒（1000–3600000）', value: String(s.deliveryGate.timeoutMs) }); if (raw === undefined) continue; const v = numInput(raw, 1000, 3600000, true); if (v === null || v === 'cancel') continue; patch = { deliveryGate: { timeoutMs: v } }; }
      else if (pick === 'bashEnabled') patch = { flBash: { enabled: !s.flBash.enabled } };
      else if (pick === 'bashPrefer') patch = { flBash: { preferOverNativeShell: !s.flBash.preferOverNativeShell } };
      else if (pick === 'bashTimeout') { const raw = await context.ui.dialog.prompt({ title: 'fl-bash 超时毫秒（1000–600000）', value: String(s.flBash.timeoutMs) }); if (raw === undefined) continue; const v = numInput(raw, 1000, 600000, true); if (v === null || v === 'cancel') continue; patch = { flBash: { timeoutMs: v } }; }
      else if (pick === 'telemetry') patch = { telemetry: { enabled: !s.telemetry.enabled } };
      if (patch) { const r = await rpc.updateFeatures({ patch }); if (r.ok === false) throw new Error(r.error?.message || '设置被拒绝'); context.ui.toast.show({ message: '设置已保存并热生效', variant: 'success', duration: 1600 }); }
    } catch (e) { showError(context, e); }
  }
}
async function editContext(context: any) {
  let rpc = context.client.rpc(FlashPresetsRpc); const workspace = (context.location ?? context.data.location.default()).directory;
  for (;;) {
    const r = await rpc.getContextConfig({ workspace }); if (!r.ok) { showError(context, new Error(r.error?.message || '无法读取全局配置')); return; } const c = r.config;
    const options = [
      { title: '已用上下文压缩阈值：' + (c.thresholdPercent === null ? '继承/非百分比' : c.thresholdPercent + '%'), description: '原生 buffer=' + String(c.buffer) + '；写入全局用户配置', value: 'threshold' },
      { title: '保留最近 Token（keep.tokens）：' + String(c.keepTokens ?? '继承'), value: 'keep' },
      { title: '自动压缩 auto：' + String(c.auto ?? '继承'), value: 'auto' },
      { title: '后台预生成摘要 background：' + String(c.background ?? '继承'), value: 'background' },
      { title: '工具输出上限 max_bytes：' + String(c.toolOutputMaxBytes ?? '继承'), value: 'bytes' },
      { title: '工具输出上限 max_lines：' + String(c.toolOutputMaxLines ?? '继承'), value: 'lines' },
      { title: '恢复插件接管前的压缩/工具输出原值', value: 'restore' },
      { title: '返回', value: 'back' },
    ];
    let pick; try { pick = await context.ui.dialog.select({ title: '原生全局上下文配置 · ' + r.path, options }); } catch (e) { showError(context, e); return; }
    if (!pick || pick === 'back') return;
    try {
      if (pick === 'restore') { if (!(await context.ui.dialog.confirm({ title: '恢复原始配置', message: '只回滚仍等于插件上次写入值的字段；外部改动会触发冲突并保留。继续？' }))) continue; const rr = await rpc.restoreContextConfig({}); if (!rr.ok) throw new Error(rr.error?.message); context.ui.toast.show({ message: '已恢复原始字段，等待 OpenCode 热加载', variant: 'success' }); continue; }
      const patch: any = {};
      if (pick === 'threshold') { const raw = await context.ui.dialog.prompt({ title: '达到多少已用上下文比例时开始压缩（10–95%，留空继承）', value: c.thresholdPercent === null ? '' : String(c.thresholdPercent) }); if (raw === undefined) continue; patch.thresholdPercent = numInput(raw, 10, 95); }
      else if (pick === 'keep') { const raw = await context.ui.dialog.prompt({ title: '保留最近 Token（0–500000，留空继承）', value: c.keepTokens === null ? '' : String(c.keepTokens) }); if (raw === undefined) continue; patch.keepTokens = numInput(raw, 0, 500000, true); }
      else if (pick === 'auto' || pick === 'background') { const v = await context.ui.dialog.select({ title: pick === 'auto' ? '自动压缩' : '后台预生成摘要', current: c[pick] === null ? 'inherit' : String(c[pick]), options: [{ title: '继承/清除该字段', value: 'inherit' }, { title: 'true 开启', value: 'true' }, { title: 'false 关闭', value: 'false' }] }); if (!v) continue; patch[pick] = v === 'inherit' ? null : v === 'true'; }
      else if (pick === 'bytes') { const raw = await context.ui.dialog.prompt({ title: 'tool_output.max_bytes（256–10485760，留空继承 OpenCode 默认）', value: c.toolOutputMaxBytes === null ? '' : String(c.toolOutputMaxBytes) }); if (raw === undefined) continue; patch.toolOutputMaxBytes = numInput(raw, 256, 10485760, true); }
      else if (pick === 'lines') { const raw = await context.ui.dialog.prompt({ title: 'tool_output.max_lines（1–200000，留空继承）', value: c.toolOutputMaxLines === null ? '' : String(c.toolOutputMaxLines) }); if (raw === undefined) continue; patch.toolOutputMaxLines = numInput(raw, 1, 200000, true); }
      const rr = await rpc.updateContextConfig({ workspace, patch }); if (!rr.ok) throw new Error(rr.error?.message + (rr.error?.code === 'conflict' ? '（外部修改冲突，未覆盖）' : '')); context.ui.toast.show({ title: rr.reloadPending ? '已写盘，等待 OpenCode 热加载' : '已写入', message: rr.warnings?.[0] || '', variant: 'success', duration: 3500 });
    } catch (e) { showError(context, e); }
  }
}
const TABS = ['overview', 'context', 'insights'] as const;
export default Plugin.define({
  id: TUI_PLUGIN_ID,
  async setup(context: any) {
    const rpc = context.client.rpc(FlashPresetsRpc);
    const theme = context.theme.text;
    const [tab, setTab] = createSignal<string>('overview');
    const [data, setData] = createSignal<any>({ loading: true });
    let refreshSeq = 0;
    async function refresh(which = tab()) {
      setTab(which); const seq = ++refreshSeq; setData({ loading: true, tab: which });
      try {
        if (which === 'overview') { const s = await rpc.getSettings({}); if (seq === refreshSeq) setData({ loading: false, tab: which, settings: s }); }
        else if (which === 'context') { const workspace = (context.location ?? context.data.location.default()).directory; const c = await rpc.getContextConfig({ workspace }); if (seq === refreshSeq) setData({ loading: false, tab: which, context: c }); }
        else { const sessionID = currentSession(context); const i = sessionID ? await rpc.getInsights({ sessionID }) : await rpc.getInsights({}); if (seq === refreshSeq) setData({ loading: false, tab: which, insights: i, sessionID }); }
      } catch (e: any) { if (seq === refreshSeq) setData({ loading: false, tab: which, error: e?.message || String(e) }); }
    }
    let returnTo: any = { type: 'home' };
    function leave() { context.ui.router.navigate(returnTo?.type === 'session' ? { type: 'session', sessionID: returnTo.sessionID } : returnTo?.type === 'home' ? { type: 'home' } : { type: 'home' }); }
    function open(which = tab()) { const cur: any = context.ui.router.current(); if (cur?.type === 'session') returnTo = { type: 'session', sessionID: cur.sessionID }; else returnTo = { type: 'home' }; context.ui.router.navigate({ type: 'plugin', name: 'flash-presets', data: { tab: which } }); void refresh(which); }
    context.keymap.layer(() => ({ mode: 'global', priority: 50, enabled: () => { const cur: any = context.ui.router.current(); return cur?.type === 'plugin' && cur?.name === 'flash-presets'; }, bindings: ['flash-presets.back', 'flash-presets.back-q'], commands: [{ id: 'flash-presets.back', title: 'Flash 预设：返回', group: 'Flash 预设', bind: 'escape', run: () => { leave(); } }, { id: 'flash-presets.back-q', title: 'Flash 预设：返回（q）', group: 'Flash 预设', bind: 'q', run: () => { leave(); } }] }));
    const unregister = context.ui.router.register({ name: 'flash-presets', render: ({ data: routeData }: any) => {
      const which = routeData?.tab || 'overview'; if (tab() !== which || data().loading && data().tab !== which) queueMicrotask(() => { void refresh(which); });
      const d = data();
      const line = (text: string, color = theme.base) => <text fg={color}>{text}</text>;
      return <box flexDirection="column" paddingLeft={2} paddingTop={1}>
        {line('Flash 预设 · OpenCode v2 设置与洞察', theme.strong)}
        {line('页签: 1 概览与功能设置  2 全局上下文  3 效率与验收    (按 /flash-settings、/flash-context 可交互修改；q 或 Esc 返回)')}
        {line('----------------------------------------------------------------------------------------', theme.weak)}
        {d.loading ? line('读取中…', theme.weak) : d.error ? line('错误: ' + d.error, '#ff6b6b') : which === 'overview' && d.settings ? <box flexDirection='column'>
          {line('生效设置（保存值 + 环境锁定 + 平台能力）')}
          {line('计划模式: ' + (d.settings.settings.features.planMode.enabled ? '启用' : '关闭') + '  默认档位: ' + d.settings.settings.features.planMode.defaultMode)}
          {line('交付门: ' + (d.settings.settings.features.deliveryGate.enabled ? '启用 ⚠ 自动运行 verify，Server 用户权限、无 DSH 沙箱' : '关闭（安全默认）') + '  修复轮次: ' + d.settings.settings.features.deliveryGate.maxRepairRounds + '  超时: ' + d.settings.settings.features.deliveryGate.timeoutMs + 'ms')}
          {line('fl-bash: ' + (d.settings.settings.features.flBash.enabled ? '启用' : '关闭') + (d.settings.platform.win32x64 ? '（Windows x64）' : '（当前平台不可用）') + '  优先于原生 shell: ' + (d.settings.settings.features.flBash.preferOverNativeShell ? '是' : '否') + '  前台超时: ' + d.settings.settings.features.flBash.timeoutMs + 'ms')}
          {line('本地效率/验收统计: ' + (d.settings.settings.features.telemetry.enabled ? '开' : '关') + '  — 仅读事件，不调用模型')}
          {line('锁定项: ' + (Object.entries(d.settings.locks).map(([k, v]) => k + '←' + v).join('; ') || '无'))}
          {d.settings.warnings.map((w: string) => line('⚠ ' + w, '#e0b341'))}
          {line('两个预设通过 OpenCode 原生代理选择器切换：精简·混合 v3.5 lean-v3.5 / balance。')}
          {line('本页是插件自己的功能设置；压缩属于 OpenCode 原生全局配置，不在本表中重复保存。')}
        </box> : which === 'context' && d.context ? <box flexDirection='column'>
          {d.context.ok ? <box flexDirection='column'>
            {line('目标: ' + d.context.path + '  （全局用户配置；不是按预设独立设置）')}
            {line('已用上下文达到阈值时压缩: ' + (d.context.config.thresholdPercent === null ? '继承/原生 token buffer=' + String(d.context.config.buffer) : d.context.config.thresholdPercent + '%（实际 buffer=' + String(d.context.config.buffer) + '）'))}
            {line('保留最近 Token keep.tokens: ' + String(d.context.config.keepTokens ?? '继承宿主默认'))}
            {line('自动压缩 auto: ' + String(d.context.config.auto ?? '继承') + '    后台预生成 background: ' + String(d.context.config.background ?? '继承'))}
            {line('工具输出原生上限: max_bytes=' + String(d.context.config.toolOutputMaxBytes ?? '继承') + '  max_lines=' + String(d.context.config.toolOutputMaxLines ?? '继承'))}
            {line('支持“还原接管前原值”；基线=' + (d.context.baseline ? '存在' : '无') + '。外部修改会被冲突检测保护。', theme.weak)}
            {d.context.warnings.map((w: string) => line('⚠ ' + w, '#e0b341'))}
          </box> : line('读取失败 [' + d.context.error.code + '] ' + d.context.error.message, '#ff6b6b')}
        </box> : which === 'insights' && d.insights ? <box flexDirection='column'>
          {line(d.sessionID ? '会话: ' + d.sessionID : '当前不在会话路由；请进入会话或把 Flash 洞察面板绑定到会话')}
          {d.insights.ok && d.insights.session ? <box flexDirection='column'>
            {line('模型请求: ' + d.insights.session.requests + '    输入: ' + d.insights.session.inputTokens + '    缓存读: ' + d.insights.session.cachedTokens + '    输出: ' + d.insights.session.outputTokens + '    推理: ' + d.insights.session.reasoningTokens)}
            {line('缓存占比: ' + (d.insights.session.cacheRatio === null ? '暂无数据' : (d.insights.session.cacheRatio * 100).toFixed(1) + '%'))}
            {line('压缩: 完成 ' + d.insights.session.compactions.completed + '，失败 ' + d.insights.session.compactions.failed + '（auto ' + d.insights.session.compactions.auto + ' / manual ' + d.insights.session.compactions.manual + '）')}
            {line('工具: ' + (Object.values(d.insights.session.tools).map((t: any) => t.name + ' ' + t.calls + '次/失败' + t.failures + '/' + Math.round(t.durationMs) + 'ms').join('  ') || '暂无'))}
            {line('交付门: 运行 ' + d.insights.session.gate.runs + '，失败 ' + d.insights.session.gate.failures + '，累计 ' + Math.round(d.insights.session.gate.durationMs) + 'ms    后台任务: ' + d.insights.session.backgroundJobs)}
            {line('验收证据: ' + (d.insights.evidence?.verified ? '命令已验证 exit 0' : d.insights.evidence?.modelFinished ? '模型已回复，但尚无已验证命令（不等于通过）' : '尚无证据'))}
            {d.insights.evidence?.attempts?.slice(-5).map((a: any) => line('  ' + new Date(a.at).toLocaleTimeString() + ' ' + a.trigger + ' ' + a.script + ' → ' + a.outcome + (a.exitCode === null ? '' : ' exit=' + a.exitCode) + ' ' + a.durationMs + 'ms', a.exitCode === 0 ? '#5fbf7f' : '#e0b341'))}
          </box> : line('暂无该会话统计。统计从插件启动后开始累计，不读取 DSH 日志。', theme.weak)}
          {d.insights.telemetry === false ? line('⚠ 本地统计已在设置中关闭', '#e0b341') : null}
        </box> : null}
        {line('----------------------------------------------------------------------------------------', theme.weak)}
        {line('/flash-settings 功能设置   /flash-context 原生上下文   /flash-insights 效率与验收   /flash-plan [light|assess|off|approve]   /flash-verify 立即验收', theme.weak)}
      </box>;
    } });
    context.keymap.layer(() => ({ mode: 'global', priority: 20, commands: [
      { id: 'flash-presets.open', title: 'Flash 预设：设置与洞察', group: 'Flash 预设', palette: true, slash: { name: 'flash-presets' }, run: () => open('overview') },
      { id: 'flash-presets.insights', title: 'Flash 预设：效率统计与验收证据', group: 'Flash 预设', palette: true, slash: { name: 'flash-insights' }, run: () => open('insights') },
      { id: 'flash-presets.settings', title: 'Flash 预设：功能设置', group: 'Flash 预设', palette: true, slash: { name: 'flash-settings' }, run: async () => { try { await editFeatures(context); void refresh('overview'); } catch (e) { showError(context, e); } } },
      { id: 'flash-presets.context', title: 'Flash 预设：原生全局上下文配置', group: 'Flash 预设', palette: true, slash: { name: 'flash-context' }, run: async () => { try { await editContext(context); void refresh('context'); } catch (e) { showError(context, e); } } },
      { id: 'flash-presets.plan', title: 'Flash 预设：切换/批准计划模式', group: 'Flash 预设', palette: true, slash: { name: 'flash-plan', arguments: true }, run: async (input: string | undefined) => {
        const sessionID = currentSession(context); if (!sessionID) { context.ui.toast.show({ title: 'Flash 计划', message: '请先进入一个 Flash 预设会话', variant: 'warning' }); return; }
        try { let action = (input || '').trim().toLowerCase(); if (!action) { action = await context.ui.dialog.select({ title: 'Flash 计划模式 · 当前会话', options: [{ title: '关闭计划叠加（保留原生 /plan）', value: 'off' }, { title: 'light：只读调研并提交可执行计划', value: 'light' }, { title: 'assess：先研判、澄清，再计划', value: 'assess' }, { title: '批准当前计划并继续执行', value: 'approve' }] }); if (!action) return; }
        if (action === 'approve') { if (!(await context.ui.dialog.confirm({ title: '批准计划？', message: '批准后离开只读计划阶段，并向当前会话追加一条继续执行请求。' }))) return; const r = await rpc.approvePlan({ sessionID }); if (!r.ok) throw new Error(r.error?.message || r.warning || '无法批准'); context.ui.toast.show({ title: '方案已批准', message: r.continued === false ? r.warning : '已允许编辑并继续执行', variant: r.continued === false ? 'warning' : 'success', duration: 3500 }); }
        else if (['off', 'light', 'assess'].includes(action)) { const r = await rpc.setPlanMode({ sessionID, mode: action }); if (!r.ok) throw new Error(r.error?.message || '切换失败'); context.ui.toast.show({ title: 'Flash 计划', message: '当前会话档位: ' + action, variant: 'success', duration: 2200 }); } else context.ui.toast.show({ message: '用法: /flash-plan light|assess|off|approve', variant: 'warning' });
        } catch (e) { showError(context, e); }
      } },
      { id: 'flash-presets.verify', title: 'Flash 预设：立即运行工作区验收', group: 'Flash 预设', palette: true, slash: { name: 'flash-verify' }, run: async () => { const sessionID = currentSession(context); if (!sessionID) { context.ui.toast.show({ message: '请先进入 Flash 预设会话', variant: 'warning' }); return; } try { if (!(await context.ui.dialog.confirm({ title: '运行验收脚本？', message: '将在 Server 用户权限下运行工作区的 verify 脚本，并把结果记入验收证据。' }))) return; context.ui.toast.show({ message: '正在运行验收…', duration: 1500 }); const r = await rpc.runGateNow({ sessionID }); if (r.attempt) context.ui.toast.show({ title: '验收结果', message: r.attempt.outcome + ' exit=' + String(r.attempt.exitCode) + ' ' + r.attempt.durationMs + 'ms', variant: r.ok ? 'success' : 'error', duration: 4500 }); else throw new Error(r.error || '无法运行'); void refresh('insights'); } catch (e) { showError(context, e); } } },
    ] }));
    return () => { unregister?.(); };
  },
});
