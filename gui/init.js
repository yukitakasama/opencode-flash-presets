'use strict';
// OpenCode Desktop GUI half (experimental plugin API, contract 1.22).
// All authoritative state lives in the Server part and is reached only through RPC.
const plugin = require('@opencode/plugin');
const ui = require('@opencode/ui');

module.exports = plugin.defineWindow((ctx) => {
  const Server = ctx.GetService('Server');
  const revision = ctx.CreateSignal();
  let settings = null;
  let context = null;
  let insights = null;
  let error = '';
  let busy = false;
  let page = 'overview';
  let selectedSession = '';
  let thresholdDraft = 25;

  async function rpc(method, input) {
    const res = await Server.RpcAsync('flash-presets', method, input || {});
    if (!res || !res.ok) throw new Error((res && (res.error || res.status)) || 'RPC 不可用');
    return res.json;
  }
  async function refresh() {
    try {
      error = '';
      settings = await rpc('getSettings');
      context = await rpc('getContextConfig', {});
      if (context && context.ok && context.config.thresholdPercent !== null) thresholdDraft = context.config.thresholdPercent;
      if (selectedSession) insights = await rpc('getInsights', { sessionID: selectedSession });
    } catch (e) { error = e && e.message ? e.message : String(e); }
    revision.Fire();
  }
  async function mutate(method, input) {
    if (busy) return; busy = true; error = '';
    try { const r = await rpc(method, input); if (r && r.ok === false) error = (r.error && r.error.message) || '操作失败'; }
    catch (e) { error = e && e.message ? e.message : String(e); }
    busy = false; await refresh();
  }
  function label(text, color) { return ui.text(text, color ? { color } : undefined); }
  // view.Handler is owned by the host render call; activeView is refreshed before controls are built.
  let activeView = null;
  function button(text, onPress) { return ui.button({ text, size: 'small', onPress: act(onPress) }); }
  function act(fn) { return activeView.Handler(fn); }

  function controls() {
    if (!settings) return [label(error || '正在读取 Server 设置…', error ? 'status-danger' : 'text-weak')];
    const f = settings.settings.features;
    const c = context && context.ok ? context.config : null;
    const rows = [];
    rows.push(ui.tabs({ key: 'flash-tabs', value: page, variant: 'underline', items: [
      { id: 'overview', label: '预设与自动化' }, { id: 'context', label: '全局上下文（OpenCode 原生）' }, { id: 'insights', label: '效率与验收' },
    ], onChange: activeView.Handler((ev) => { page = ev.value || 'overview'; revision.Fire(); }) }));
    if (error) rows.push(ui.frame({ direction: 'column', pad: 10, fill: 'surface-1', border: 'status-danger', borderWidth: 1 }, [label(error, 'status-danger')]));
    if (page === 'overview') {
      rows.push(label('两套提示预设通过 OpenCode 自己的代理选择器选择；此页只管理插件功能开关，热生效并持久化在 Server 的插件存储中。', 'text-weak'));
      rows.push(ui.settingsList({ key: 'plan-list' }, [
        ui.settingsRow({ id: 'plan-enabled', title: '计划模式', description: '开启 light / assess 只读计划阶段与显式批准；不替代或禁用原生 Plan 代理。' }, button(f.planMode.enabled ? '已启用' : '已关闭', () => mutate('updateFeatures', { patch: { planMode: { enabled: !f.planMode.enabled } } }))),
        ui.settingsRow({ id: 'plan-default', title: '默认计划档位', description: '只初始化尚未选择档位的 Flash 会话；off 为安全默认。' }, button(f.planMode.defaultMode, () => { const order = ['off', 'light', 'assess']; const next = order[(order.indexOf(f.planMode.defaultMode) + 1) % order.length]; if (!busy) { busy = true; rpc('updateFeatures', { patch: { planMode: { defaultMode: next } } }).catch((e) => { error = String(e); }).finally(() => { busy = false; refresh(); }); revision.Fire(); } })),
      ]));
      rows.push(ui.settingsList({ key: 'gate-list' }, [
        ui.settingsRow({ id: 'gate-enabled', title: '自动交付门', description: '⚠ 启用后每轮结束会在 Server 用户权限下自动运行工作区 verify.ps1（Windows 优先）或 verify.sh，不经过模型工具审批，也没有 DSH 沙箱。' }, button(f.deliveryGate.enabled ? '已启用' : '关闭（默认）', () => mutate('updateFeatures', { patch: { deliveryGate: { enabled: !f.deliveryGate.enabled } } }))),
        ui.settingsRow({ id: 'gate-rounds', title: '最大修复回灌轮次', description: '当前 ' + f.deliveryGate.maxRepairRounds + '；失败日志有界，耗尽后停止自动继续。' }, ui.row({ gap: 6 }, [button('−', () => mutate('updateFeatures', { patch: { deliveryGate: { maxRepairRounds: Math.max(0, f.deliveryGate.maxRepairRounds - 1) } } })), button('+', () => mutate('updateFeatures', { patch: { deliveryGate: { maxRepairRounds: Math.min(5, f.deliveryGate.maxRepairRounds + 1) } } }))])),
        ui.settingsRow({ id: 'gate-timeout', title: '交付门超时（毫秒）', description: '当前 ' + f.deliveryGate.timeoutMs + '；超时会终止脚本进程树并记录 failed/timed_out 证据。' }, ui.row({ gap: 6 }, [button('−1 分钟', () => mutate('updateFeatures', { patch: { deliveryGate: { timeoutMs: Math.max(1000, f.deliveryGate.timeoutMs - 60000) } } })), button('+1 分钟', () => mutate('updateFeatures', { patch: { deliveryGate: { timeoutMs: Math.min(3600000, f.deliveryGate.timeoutMs + 60000) } } }))])),
      ]));
      rows.push(ui.settingsList({ key: 'bash-list' }, [
        ui.settingsRow({ id: 'fl-enabled', title: 'Windows x64 fl-bash', description: settings.platform.win32x64 ? '随包引擎 1.1.7；仅对两个 Flash 代理暴露，使用 OpenCode shell 权限检查，不提供 DSH 沙箱或零弹窗承诺。' : '当前 Server 平台不支持（仅 Windows x64 注册）。' }, button(f.flBash.enabled ? '已启用' : '已关闭', () => mutate('updateFeatures', { patch: { flBash: { enabled: !f.flBash.enabled } } }), settings.platform.win32x64 ? undefined : 'neutral')),
        ui.settingsRow({ id: 'fl-prefer', title: 'Flash 会话隐藏原生 shell', description: '仅当 fl-bash 可用且已启用时影响两个 Flash 代理；其他代理仍可看到原生 shell。后台作业不跨 Server 重启存活。' }, button(f.flBash.preferOverNativeShell ? '优先 fl-bash' : '保留两者', () => mutate('updateFeatures', { patch: { flBash: { preferOverNativeShell: !f.flBash.preferOverNativeShell } } }))),
        ui.settingsRow({ id: 'fl-timeout', title: 'fl-bash 前台超时（毫秒）', description: '当前 ' + f.flBash.timeoutMs + '；单次调用可在 1000–600000 范围内覆盖。' }, ui.row({ gap: 6 }, [button('−10 秒', () => mutate('updateFeatures', { patch: { flBash: { timeoutMs: Math.max(1000, f.flBash.timeoutMs - 10000) } } })), button('+10 秒', () => mutate('updateFeatures', { patch: { flBash: { timeoutMs: Math.min(600000, f.flBash.timeoutMs + 10000) } } }))])),
      ]));
      rows.push(ui.settingsList({ key: 'obs-list' }, [
        ui.settingsRow({ id: 'telemetry', title: '本地效率与验收统计', description: '只读公开事件和插件自己的验收记录；不调用模型、不读取 DSH 日志，不上传。关闭后停止累计新数据。' }, button(f.telemetry.enabled ? '观察中' : '已关闭', () => mutate('updateFeatures', { patch: { telemetry: { enabled: !f.telemetry.enabled } } }))),
      ]));
      rows.push(label('生效锁定（环境变量或平台）：' + (Object.entries(settings.locks).map(([k, v]) => k + ' ← ' + v).join('；') || '无'), 'text-weak'));
      rows.push(button('恢复全部功能设置为默认值', () => mutate('resetSettings', {})));
      (settings.warnings || []).forEach((w) => rows.push(label('⚠ ' + w, 'status-warning')));
    } else if (page === 'context') {
      if (!context) rows.push(label('正在读取原生配置…', 'text-weak'));
      else if (!context.ok) rows.push(label('配置不可用 [' + context.error.code + '] ' + context.error.message, 'status-danger'));
      else {
        rows.push(label('目标：' + context.path + '。这里直接管理 OpenCode 原生全局 compaction / tool_output，不再是 DSH 的每预设独立阈值。', 'text-weak'));
        rows.push(label('已用上下文达到 ' + (c.thresholdPercent === null ? '未知比例（原生 buffer=' + String(c.buffer) + '）' : c.thresholdPercent + '%') + ' 时触发；写入的是原生剩余空间 buffer=' + String(c.buffer) + '。实际触发还受模型窗口、宿主保留量和更高优先级配置影响。'));
        rows.push(ui.settingsRow({ id: 'threshold', title: '开始压缩的已用上下文阈值', description: '10%–95%，步长 1%，写入全局用户配置。拖动时只预览，提交（committed）时才落盘。' },
          ui.slider({ key: 'threshold-slider', label: '已用阈值（%）', value: Number.isFinite(thresholdDraft) ? thresholdDraft : 25, min: 10, max: 95, step: 1, showValue: true, onChange: activeView.Handler((ev) => { if (typeof ev.numberValue === 'number') thresholdDraft = ev.numberValue; if (ev.committed) void mutate('updateContextConfig', { patch: { thresholdPercent: thresholdDraft } }); else revision.Fire(); }) })));
        rows.push(ui.settingsList({ key: 'native-list' }, [
          ui.settingsRow({ id: 'auto', title: '自动压缩 auto', description: '当前：' + String(c.auto ?? '继承').replace('null', '继承') + '。清除字段会继承 OpenCode 默认。' }, button('切换为 ' + (c.auto === true ? 'false' : c.auto === false ? '继承' : 'true'), () => mutate('updateContextConfig', { patch: { auto: c.auto === true ? false : c.auto === false ? null : true } }))),
          ui.settingsRow({ id: 'background', title: '后台预生成摘要 background', description: '当前：' + String(c.background ?? '继承').replace('null', '继承') + '。后台摘要即使未被采用也可能消耗 Token。' }, button('切换为 ' + (c.background === true ? 'false' : c.background === false ? '继承' : 'true'), () => mutate('updateContextConfig', { patch: { background: c.background === true ? false : c.background === false ? null : true } }))),
          ui.settingsRow({ id: 'keep', title: '保留最近 Token keep.tokens', description: '当前：' + (c.keepTokens === null ? '继承宿主' : c.keepTokens + ' tokens') + '。由 OpenCode 原生摘要逻辑使用，非预设绑定。' }, ui.row({ gap: 6 }, [button('−1000', () => mutate('updateContextConfig', { patch: { keepTokens: Math.max(0, (c.keepTokens ?? 15000) - 1000) } })), button('+1000', () => mutate('updateContextConfig', { patch: { keepTokens: Math.min(500000, (c.keepTokens ?? 15000) + 1000) } })), button('继承', () => mutate('updateContextConfig', { patch: { keepTokens: null } }))])),
          ui.settingsRow({ id: 'tool-bytes', title: '工具输出 max_bytes', description: '当前：' + (c.toolOutputMaxBytes === null ? '继承 OpenCode（默认 50 KiB）' : c.toolOutputMaxBytes + ' bytes') + '。原生首尾近似均分并落盘；不是 DSH 的 8192/4096/1024 字符裁切器。' }, ui.row({ gap: 6 }, [button('−1024', () => mutate('updateContextConfig', { patch: { toolOutputMaxBytes: Math.max(256, (c.toolOutputMaxBytes ?? 51200) - 1024) } })), button('+1024', () => mutate('updateContextConfig', { patch: { toolOutputMaxBytes: Math.min(10485760, (c.toolOutputMaxBytes ?? 51200) + 1024) } })), button('继承', () => mutate('updateContextConfig', { patch: { toolOutputMaxBytes: null } }))])),
          ui.settingsRow({ id: 'tool-lines', title: '工具输出 max_lines', description: '当前：' + (c.toolOutputMaxLines === null ? '继承 OpenCode（默认 2000）' : c.toolOutputMaxLines + ' 行') + '。' }, ui.row({ gap: 6 }, [button('−100', () => mutate('updateContextConfig', { patch: { toolOutputMaxLines: Math.max(1, (c.toolOutputMaxLines ?? 2000) - 100) } })), button('+100', () => mutate('updateContextConfig', { patch: { toolOutputMaxLines: Math.min(200000, (c.toolOutputMaxLines ?? 2000) + 100) } })), button('继承', () => mutate('updateContextConfig', { patch: { toolOutputMaxLines: null } }))])),
        ]));
        rows.push(button(context.baseline ? '恢复插件接管前的原始字段' : '尚无接管基线', () => { if (!busy && context.baseline) { busy = true; rpc('restoreContextConfig', {}).then((r) => { if (r && r.ok === false) error = r.error.message; }).catch((e) => { error = String(e); }).finally(() => { busy = false; refresh(); }); } }, context.baseline ? undefined : 'neutral'));
        (context.warnings || []).forEach((w) => rows.push(label('⚠ ' + w, 'status-warning')));
      }
    } else {
      rows.push(label('选择会话以查看效率与验收证据。统计从插件加载后开始累计；模型回复不等于验证通过，只有 exit 0 的验收或受观察 verify 命令才记为已验证。', 'text-weak'));
      if (insights && insights.ok && insights.session) {
        const s = insights.session;
        rows.push(ui.settingsList({ key: 'stats-list' }, [
          ui.settingsRow({ id: 'tokens', title: 'Token 构成', description: '输入 ' + s.inputTokens + ' · 缓存读 ' + s.cachedTokens + ' · 输出 ' + s.outputTokens + ' · 推理 ' + s.reasoningTokens + ' · 请求 ' + s.requests + ' · 缓存占比 ' + (s.cacheRatio === null ? '暂无数据' : (s.cacheRatio * 100).toFixed(1) + '%') }),
          ui.settingsRow({ id: 'compaction', title: '压缩', description: '完成 ' + s.compactions.completed + ' · 失败 ' + s.compactions.failed + ' · auto ' + s.compactions.auto + ' · manual ' + s.compactions.manual }),
          ui.settingsRow({ id: 'tools', title: '工具耗时', description: Object.values(s.tools).map((t) => t.name + ': ' + t.calls + ' 次，失败 ' + t.failures + '，累计 ' + Math.round(t.durationMs) + 'ms').join('；') || '暂无工具数据' }),
          ui.settingsRow({ id: 'gate', title: '交付门与后台', description: '验收运行 ' + s.gate.runs + ' · 失败 ' + s.gate.failures + ' · 累计 ' + Math.round(s.gate.durationMs) + 'ms · 后台任务 ' + s.backgroundJobs }),
        ]));
        rows.push(label(insights.evidence && insights.evidence.verified ? '验收状态：命令已验证（exit 0）' : insights.evidence && insights.evidence.modelFinished ? '验收状态：模型已结束回复，但尚无已验证命令 —— 不等于完成' : '验收状态：尚无命令证据', insights.evidence && insights.evidence.verified ? 'status-success' : 'status-warning'));
        const attempts = insights.evidence && insights.evidence.attempts ? insights.evidence.attempts.slice(-6) : [];
        attempts.forEach((a) => rows.push(label(new Date(a.at).toLocaleTimeString() + '  ' + a.trigger + '  ' + a.script + ' → ' + a.outcome + '  exit=' + String(a.exitCode) + '  ' + a.durationMs + 'ms', a.exitCode === 0 ? 'status-success' : 'status-warning')));
        rows.push(button('立即运行工作区验收', () => mutate('runGateNow', { sessionID: selectedSession })));
      } else rows.push(label('尚未选择会话；打开某个会话的 Flash 效率面板即可读取其统计。', 'text-weak'));
    }
    rows.push(button('刷新', () => { void refresh(); }));
    return rows;
  }

  ctx.AddSettingsPage({
    id: 'flash-presets', title: 'Flash 预设', description: 'OpenCode 适配：预设规则、原生全局上下文、计划/交付门/fl-bash 与效率证据',
    render: (view) => { activeView = view; return view.Memo('flash-presets-settings', String(revision.Version()) + ':' + String(busy) + ':' + page, () => ui.col({ key: 'flash-presets-settings', w: 'full', pad: 16, gap: 12 }, controls())); },
  });

  ctx.AddPanel({
    id: 'flash-insights', title: 'Flash 效率与验收', description: '本会话 Token、工具耗时、压缩与 exit 0 验收证据', order: 50,
    render: (view, props) => {
      activeView = view;
      if (props.sessionId && props.sessionId !== selectedSession) { selectedSession = props.sessionId; page = 'insights'; void refresh(); }
      return view.Memo('flash-insights', String(revision.Version()) + ':' + String(props.sessionId) + ':' + String(busy), () => ui.col({ w: 'full', pad: 16, gap: 12 }, controls()));
    },
  });

  void refresh();
});