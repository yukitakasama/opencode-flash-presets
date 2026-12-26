// src/tui/index.tsx
import { Plugin } from "@opencode/plugin/tui";
import { createSignal } from "solid-js";

// src/rpc.ts
import { Rpc } from "@opencode/plugin/rpc";

// src/shared/types.ts
var TUI_PLUGIN_ID = "flash-presets.tui";
var RPC_ID = "flash-presets";

// src/rpc.ts
var Obj = { type: "object", additionalProperties: true };
var empty = { type: "object", additionalProperties: false };
var sessionInput = { type: "object", properties: { sessionID: { type: "string" } }, required: ["sessionID"], additionalProperties: false };
var FlashPresetsRpc = Rpc.define({
  id: RPC_ID,
  methods: {
    getSettings: { input: empty, output: Obj, errors: { unavailable: Obj } },
    updateFeatures: { input: { type: "object", properties: { patch: Obj }, required: ["patch"], additionalProperties: false }, output: Obj, errors: { invalid: Obj, locked: Obj } },
    resetSettings: { input: empty, output: Obj },
    getContextConfig: { input: { type: "object", properties: { workspace: { type: "string" } }, additionalProperties: false }, output: Obj },
    updateContextConfig: { input: { type: "object", properties: { workspace: { type: "string" }, patch: Obj }, required: ["patch"], additionalProperties: false }, output: Obj },
    restoreContextConfig: { input: empty, output: Obj },
    getPlanMode: { input: sessionInput, output: Obj },
    setPlanMode: { input: { type: "object", properties: { sessionID: { type: "string" }, mode: { type: "string" } }, required: ["sessionID", "mode"], additionalProperties: false }, output: Obj },
    approvePlan: { input: sessionInput, output: Obj },
    getInsights: { input: { type: "object", properties: { sessionID: { type: "string" } }, additionalProperties: false }, output: Obj },
    runGateNow: { input: sessionInput, output: Obj }
  },
  events: {
    settingsChanged: { schema: Obj },
    contextChanged: { schema: Obj },
    planChanged: { schema: Obj },
    insightsChanged: { schema: Obj }
  }
});

// src/tui/index.tsx
import { jsx, jsxs } from "@opentui/solid/jsx-runtime";
function currentSession(context) {
  const r = context.ui.router.current();
  if (r?.type === "session" && r.sessionID) return r.sessionID;
  return void 0;
}
function numInput(raw, min, max, integer = false) {
  if (raw === void 0) return "cancel";
  const t = raw.trim();
  if (t === "" || t === "none" || t === "clear" || t === "\u7EE7\u627F") return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < min || n > max || integer && !Number.isInteger(n)) throw new Error("\u8BF7\u8F93\u5165 " + min + "\u2013" + max + (integer ? " \u7684\u6574\u6570" : " \u7684\u6570\u5B57") + "\uFF0C\u6216\u7559\u7A7A\u7EE7\u627F");
  return n;
}
function showError(context, e) {
  context.ui.toast.show({ title: "Flash \u9884\u8BBE", message: e?.message || String(e), variant: "error", duration: 5e3 });
}
async function editFeatures(context) {
  let rpc = context.client.rpc(FlashPresetsRpc);
  for (; ; ) {
    const snap = await rpc.getSettings({});
    const s = snap.settings.features;
    const options = [
      { title: "\u8BA1\u5212\u6A21\u5F0F\uFF1A" + (s.planMode.enabled ? "\u542F\u7528" : "\u5173\u95ED"), value: "planEnabled", category: "\u8BA1\u5212" },
      { title: "\u9ED8\u8BA4\u8BA1\u5212\u6863\u4F4D\uFF1A" + s.planMode.defaultMode, value: "planDefault", category: "\u8BA1\u5212" },
      { title: "\u4EA4\u4ED8\u95E8\uFF1A" + (s.deliveryGate.enabled ? "\u542F\u7528\uFF08\u81EA\u52A8\u8FD0\u884C verify\uFF09" : "\u5173\u95ED"), value: "gateEnabled", category: "\u81EA\u52A8\u5316" },
      { title: "\u4EA4\u4ED8\u95E8\u6700\u5927\u4FEE\u590D\u8F6E\u6B21\uFF1A" + s.deliveryGate.maxRepairRounds, value: "gateRounds", category: "\u81EA\u52A8\u5316" },
      { title: "\u4EA4\u4ED8\u95E8\u8D85\u65F6\uFF08\u6BEB\u79D2\uFF09\uFF1A" + s.deliveryGate.timeoutMs, value: "gateTimeout", category: "\u81EA\u52A8\u5316" },
      { title: "fl-bash\uFF1A" + (s.flBash.enabled ? "\u542F\u7528" : "\u5173\u95ED") + (snap.platform.win32x64 ? "" : "\uFF08\u4EC5 Windows x64\uFF09"), value: "bashEnabled", category: "Shell" },
      { title: "Flash \u4F1A\u8BDD\u4F18\u5148 fl-bash \u5E76\u9690\u85CF\u539F\u751F shell\uFF1A" + (s.flBash.preferOverNativeShell ? "\u662F" : "\u5426"), value: "bashPrefer", category: "Shell" },
      { title: "fl-bash \u8D85\u65F6\uFF08\u6BEB\u79D2\uFF09\uFF1A" + s.flBash.timeoutMs, value: "bashTimeout", category: "Shell" },
      { title: "\u672C\u5730\u6548\u7387\u7EDF\u8BA1\uFF1A" + (s.telemetry.enabled ? "\u5F00" : "\u5173"), value: "telemetry", category: "\u89C2\u5BDF" },
      { title: "\u6062\u590D\u5168\u90E8\u529F\u80FD\u8BBE\u7F6E\u4E3A\u9ED8\u8BA4\u503C", value: "reset", category: "\u91CD\u7F6E" },
      { title: "\u8FD4\u56DE", value: "back", category: "\u5B8C\u6210" }
    ];
    let pick;
    try {
      pick = await context.ui.dialog.select({ title: "Flash \u9884\u8BBE \xB7 \u529F\u80FD\u8BBE\u7F6E", options, actions: [] });
    } catch (e) {
      showError(context, e);
      return;
    }
    if (!pick || pick === "back") return;
    try {
      if (pick === "reset") {
        if (!await context.ui.dialog.confirm({ title: "\u6062\u590D\u9ED8\u8BA4", message: "\u53EA\u6E05\u9664\u9762\u677F\u4FDD\u5B58\u7684\u8BBE\u7F6E\uFF0C\u4E0D\u6539\u73AF\u5883\u53D8\u91CF\u6216 OpenCode \u539F\u751F\u538B\u7F29\u914D\u7F6E\u3002\u7EE7\u7EED\uFF1F" })) continue;
        const r = await rpc.resetSettings({});
        if (r.ok === false) throw new Error(r.error?.message);
        context.ui.toast.show({ message: "\u5DF2\u6062\u590D\u9ED8\u8BA4\u8BBE\u7F6E", variant: "success" });
        continue;
      }
      let patch;
      if (pick === "planEnabled") patch = { planMode: { enabled: !s.planMode.enabled } };
      else if (pick === "planDefault") {
        const v = await context.ui.dialog.select({ title: "\u9ED8\u8BA4\u8BA1\u5212\u6863\u4F4D\uFF08\u4EC5\u521D\u59CB\u5316\u5C1A\u672A\u9009\u62E9\u7684 Flash \u4F1A\u8BDD\uFF09", current: s.planMode.defaultMode, options: [{ title: "\u5173\u95ED", value: "off" }, { title: "\u8F7B\u91CF light\uFF1A\u53EA\u8BFB\u5E76\u63D0\u4EA4\u8BA1\u5212", value: "light" }, { title: "\u7814\u5224 assess\uFF1A\u5148\u7814\u5224\u3001\u6F84\u6E05\u518D\u8BA1\u5212", value: "assess" }] });
        if (!v) continue;
        patch = { planMode: { defaultMode: v } };
      } else if (pick === "gateEnabled") {
        if (!s.deliveryGate.enabled) {
          if (!await context.ui.dialog.confirm({ title: "\u542F\u7528\u81EA\u52A8\u4EA4\u4ED8\u95E8\uFF1F", message: "\u6BCF\u8F6E\u7ED3\u675F\u4F1A\u5728 Server \u7528\u6237\u6743\u9650\u4E0B\u81EA\u52A8\u8FD0\u884C\u5DE5\u4F5C\u533A\u7684 verify.ps1\uFF08Windows \u4F18\u5148\uFF09\u6216 verify.sh\uFF0C\u4E0D\u7ECF\u8FC7\u6A21\u578B\u5DE5\u5177\u5BA1\u6279\uFF0C\u4E5F\u4E0D\u662F DSH \u6C99\u7BB1\u3002\u4EC5\u5728\u4FE1\u4EFB\u8BE5\u5DE5\u4F5C\u533A\u811A\u672C\u65F6\u5F00\u542F\u3002" })) continue;
        }
        patch = { deliveryGate: { enabled: !s.deliveryGate.enabled } };
      } else if (pick === "gateRounds") {
        const raw = await context.ui.dialog.prompt({ title: "\u6700\u5927\u4FEE\u590D\u8F6E\u6B21\uFF080\u20135\uFF09", value: String(s.deliveryGate.maxRepairRounds) });
        if (raw === void 0) continue;
        patch = { deliveryGate: { maxRepairRounds: numInput(raw, 0, 5, true) ?? 0 } };
      } else if (pick === "gateTimeout") {
        const raw = await context.ui.dialog.prompt({ title: "\u4EA4\u4ED8\u95E8\u8D85\u65F6\u6BEB\u79D2\uFF081000\u20133600000\uFF09", value: String(s.deliveryGate.timeoutMs) });
        if (raw === void 0) continue;
        const v = numInput(raw, 1e3, 36e5, true);
        if (v === null || v === "cancel") continue;
        patch = { deliveryGate: { timeoutMs: v } };
      } else if (pick === "bashEnabled") patch = { flBash: { enabled: !s.flBash.enabled } };
      else if (pick === "bashPrefer") patch = { flBash: { preferOverNativeShell: !s.flBash.preferOverNativeShell } };
      else if (pick === "bashTimeout") {
        const raw = await context.ui.dialog.prompt({ title: "fl-bash \u8D85\u65F6\u6BEB\u79D2\uFF081000\u2013600000\uFF09", value: String(s.flBash.timeoutMs) });
        if (raw === void 0) continue;
        const v = numInput(raw, 1e3, 6e5, true);
        if (v === null || v === "cancel") continue;
        patch = { flBash: { timeoutMs: v } };
      } else if (pick === "telemetry") patch = { telemetry: { enabled: !s.telemetry.enabled } };
      if (patch) {
        const r = await rpc.updateFeatures({ patch });
        if (r.ok === false) throw new Error(r.error?.message || "\u8BBE\u7F6E\u88AB\u62D2\u7EDD");
        context.ui.toast.show({ message: "\u8BBE\u7F6E\u5DF2\u4FDD\u5B58\u5E76\u70ED\u751F\u6548", variant: "success", duration: 1600 });
      }
    } catch (e) {
      showError(context, e);
    }
  }
}
async function editContext(context) {
  let rpc = context.client.rpc(FlashPresetsRpc);
  const workspace = (context.location ?? context.data.location.default()).directory;
  for (; ; ) {
    const r = await rpc.getContextConfig({ workspace });
    if (!r.ok) {
      showError(context, new Error(r.error?.message || "\u65E0\u6CD5\u8BFB\u53D6\u5168\u5C40\u914D\u7F6E"));
      return;
    }
    const c = r.config;
    const options = [
      { title: "\u5DF2\u7528\u4E0A\u4E0B\u6587\u538B\u7F29\u9608\u503C\uFF1A" + (c.thresholdPercent === null ? "\u7EE7\u627F/\u975E\u767E\u5206\u6BD4" : c.thresholdPercent + "%"), description: "\u539F\u751F buffer=" + String(c.buffer) + "\uFF1B\u5199\u5165\u5168\u5C40\u7528\u6237\u914D\u7F6E", value: "threshold" },
      { title: "\u4FDD\u7559\u6700\u8FD1 Token\uFF08keep.tokens\uFF09\uFF1A" + String(c.keepTokens ?? "\u7EE7\u627F"), value: "keep" },
      { title: "\u81EA\u52A8\u538B\u7F29 auto\uFF1A" + String(c.auto ?? "\u7EE7\u627F"), value: "auto" },
      { title: "\u540E\u53F0\u9884\u751F\u6210\u6458\u8981 background\uFF1A" + String(c.background ?? "\u7EE7\u627F"), value: "background" },
      { title: "\u5DE5\u5177\u8F93\u51FA\u4E0A\u9650 max_bytes\uFF1A" + String(c.toolOutputMaxBytes ?? "\u7EE7\u627F"), value: "bytes" },
      { title: "\u5DE5\u5177\u8F93\u51FA\u4E0A\u9650 max_lines\uFF1A" + String(c.toolOutputMaxLines ?? "\u7EE7\u627F"), value: "lines" },
      { title: "\u6062\u590D\u63D2\u4EF6\u63A5\u7BA1\u524D\u7684\u538B\u7F29/\u5DE5\u5177\u8F93\u51FA\u539F\u503C", value: "restore" },
      { title: "\u8FD4\u56DE", value: "back" }
    ];
    let pick;
    try {
      pick = await context.ui.dialog.select({ title: "\u539F\u751F\u5168\u5C40\u4E0A\u4E0B\u6587\u914D\u7F6E \xB7 " + r.path, options });
    } catch (e) {
      showError(context, e);
      return;
    }
    if (!pick || pick === "back") return;
    try {
      if (pick === "restore") {
        if (!await context.ui.dialog.confirm({ title: "\u6062\u590D\u539F\u59CB\u914D\u7F6E", message: "\u53EA\u56DE\u6EDA\u4ECD\u7B49\u4E8E\u63D2\u4EF6\u4E0A\u6B21\u5199\u5165\u503C\u7684\u5B57\u6BB5\uFF1B\u5916\u90E8\u6539\u52A8\u4F1A\u89E6\u53D1\u51B2\u7A81\u5E76\u4FDD\u7559\u3002\u7EE7\u7EED\uFF1F" })) continue;
        const rr2 = await rpc.restoreContextConfig({});
        if (!rr2.ok) throw new Error(rr2.error?.message);
        context.ui.toast.show({ message: "\u5DF2\u6062\u590D\u539F\u59CB\u5B57\u6BB5\uFF0C\u7B49\u5F85 OpenCode \u70ED\u52A0\u8F7D", variant: "success" });
        continue;
      }
      const patch = {};
      if (pick === "threshold") {
        const raw = await context.ui.dialog.prompt({ title: "\u8FBE\u5230\u591A\u5C11\u5DF2\u7528\u4E0A\u4E0B\u6587\u6BD4\u4F8B\u65F6\u5F00\u59CB\u538B\u7F29\uFF0810\u201395%\uFF0C\u7559\u7A7A\u7EE7\u627F\uFF09", value: c.thresholdPercent === null ? "" : String(c.thresholdPercent) });
        if (raw === void 0) continue;
        patch.thresholdPercent = numInput(raw, 10, 95);
      } else if (pick === "keep") {
        const raw = await context.ui.dialog.prompt({ title: "\u4FDD\u7559\u6700\u8FD1 Token\uFF080\u2013500000\uFF0C\u7559\u7A7A\u7EE7\u627F\uFF09", value: c.keepTokens === null ? "" : String(c.keepTokens) });
        if (raw === void 0) continue;
        patch.keepTokens = numInput(raw, 0, 5e5, true);
      } else if (pick === "auto" || pick === "background") {
        const v = await context.ui.dialog.select({ title: pick === "auto" ? "\u81EA\u52A8\u538B\u7F29" : "\u540E\u53F0\u9884\u751F\u6210\u6458\u8981", current: c[pick] === null ? "inherit" : String(c[pick]), options: [{ title: "\u7EE7\u627F/\u6E05\u9664\u8BE5\u5B57\u6BB5", value: "inherit" }, { title: "true \u5F00\u542F", value: "true" }, { title: "false \u5173\u95ED", value: "false" }] });
        if (!v) continue;
        patch[pick] = v === "inherit" ? null : v === "true";
      } else if (pick === "bytes") {
        const raw = await context.ui.dialog.prompt({ title: "tool_output.max_bytes\uFF08256\u201310485760\uFF0C\u7559\u7A7A\u7EE7\u627F OpenCode \u9ED8\u8BA4\uFF09", value: c.toolOutputMaxBytes === null ? "" : String(c.toolOutputMaxBytes) });
        if (raw === void 0) continue;
        patch.toolOutputMaxBytes = numInput(raw, 256, 10485760, true);
      } else if (pick === "lines") {
        const raw = await context.ui.dialog.prompt({ title: "tool_output.max_lines\uFF081\u2013200000\uFF0C\u7559\u7A7A\u7EE7\u627F\uFF09", value: c.toolOutputMaxLines === null ? "" : String(c.toolOutputMaxLines) });
        if (raw === void 0) continue;
        patch.toolOutputMaxLines = numInput(raw, 1, 2e5, true);
      }
      const rr = await rpc.updateContextConfig({ workspace, patch });
      if (!rr.ok) throw new Error(rr.error?.message + (rr.error?.code === "conflict" ? "\uFF08\u5916\u90E8\u4FEE\u6539\u51B2\u7A81\uFF0C\u672A\u8986\u76D6\uFF09" : ""));
      context.ui.toast.show({ title: rr.reloadPending ? "\u5DF2\u5199\u76D8\uFF0C\u7B49\u5F85 OpenCode \u70ED\u52A0\u8F7D" : "\u5DF2\u5199\u5165", message: rr.warnings?.[0] || "", variant: "success", duration: 3500 });
    } catch (e) {
      showError(context, e);
    }
  }
}
var index_default = Plugin.define({
  id: TUI_PLUGIN_ID,
  async setup(context) {
    const rpc = context.client.rpc(FlashPresetsRpc);
    const theme = context.theme.text;
    const [tab, setTab] = createSignal("overview");
    const [data, setData] = createSignal({ loading: true });
    let refreshSeq = 0;
    async function refresh(which = tab()) {
      setTab(which);
      const seq = ++refreshSeq;
      setData({ loading: true, tab: which });
      try {
        if (which === "overview") {
          const s = await rpc.getSettings({});
          if (seq === refreshSeq) setData({ loading: false, tab: which, settings: s });
        } else if (which === "context") {
          const workspace = (context.location ?? context.data.location.default()).directory;
          const c = await rpc.getContextConfig({ workspace });
          if (seq === refreshSeq) setData({ loading: false, tab: which, context: c });
        } else {
          const sessionID = currentSession(context);
          const i = sessionID ? await rpc.getInsights({ sessionID }) : await rpc.getInsights({});
          if (seq === refreshSeq) setData({ loading: false, tab: which, insights: i, sessionID });
        }
      } catch (e) {
        if (seq === refreshSeq) setData({ loading: false, tab: which, error: e?.message || String(e) });
      }
    }
    let returnTo = { type: "home" };
    function leave() {
      context.ui.router.navigate(returnTo?.type === "session" ? { type: "session", sessionID: returnTo.sessionID } : returnTo?.type === "home" ? { type: "home" } : { type: "home" });
    }
    function open(which = tab()) {
      const cur = context.ui.router.current();
      if (cur?.type === "session") returnTo = { type: "session", sessionID: cur.sessionID };
      else returnTo = { type: "home" };
      context.ui.router.navigate({ type: "plugin", name: "flash-presets", data: { tab: which } });
      void refresh(which);
    }
    context.keymap.layer(() => ({ mode: "global", priority: 50, enabled: () => {
      const cur = context.ui.router.current();
      return cur?.type === "plugin" && cur?.name === "flash-presets";
    }, bindings: ["flash-presets.back", "flash-presets.back-q"], commands: [{ id: "flash-presets.back", title: "Flash \u9884\u8BBE\uFF1A\u8FD4\u56DE", group: "Flash \u9884\u8BBE", bind: "escape", run: () => {
      leave();
    } }, { id: "flash-presets.back-q", title: "Flash \u9884\u8BBE\uFF1A\u8FD4\u56DE\uFF08q\uFF09", group: "Flash \u9884\u8BBE", bind: "q", run: () => {
      leave();
    } }] }));
    const unregister = context.ui.router.register({ name: "flash-presets", render: ({ data: routeData }) => {
      const which = routeData?.tab || "overview";
      if (tab() !== which || data().loading && data().tab !== which) queueMicrotask(() => {
        void refresh(which);
      });
      const d = data();
      const line = (text, color = theme.base) => /* @__PURE__ */ jsx("text", { fg: color, children: text });
      return /* @__PURE__ */ jsxs("box", { flexDirection: "column", paddingLeft: 2, paddingTop: 1, children: [
        line("Flash \u9884\u8BBE \xB7 OpenCode v2 \u8BBE\u7F6E\u4E0E\u6D1E\u5BDF", theme.strong),
        line("\u9875\u7B7E: 1 \u6982\u89C8\u4E0E\u529F\u80FD\u8BBE\u7F6E  2 \u5168\u5C40\u4E0A\u4E0B\u6587  3 \u6548\u7387\u4E0E\u9A8C\u6536    (\u6309 /flash-settings\u3001/flash-context \u53EF\u4EA4\u4E92\u4FEE\u6539\uFF1Bq \u6216 Esc \u8FD4\u56DE)"),
        line("----------------------------------------------------------------------------------------", theme.weak),
        d.loading ? line("\u8BFB\u53D6\u4E2D\u2026", theme.weak) : d.error ? line("\u9519\u8BEF: " + d.error, "#ff6b6b") : which === "overview" && d.settings ? /* @__PURE__ */ jsxs("box", { flexDirection: "column", children: [
          line("\u751F\u6548\u8BBE\u7F6E\uFF08\u4FDD\u5B58\u503C + \u73AF\u5883\u9501\u5B9A + \u5E73\u53F0\u80FD\u529B\uFF09"),
          line("\u8BA1\u5212\u6A21\u5F0F: " + (d.settings.settings.features.planMode.enabled ? "\u542F\u7528" : "\u5173\u95ED") + "  \u9ED8\u8BA4\u6863\u4F4D: " + d.settings.settings.features.planMode.defaultMode),
          line("\u4EA4\u4ED8\u95E8: " + (d.settings.settings.features.deliveryGate.enabled ? "\u542F\u7528 \u26A0 \u81EA\u52A8\u8FD0\u884C verify\uFF0CServer \u7528\u6237\u6743\u9650\u3001\u65E0 DSH \u6C99\u7BB1" : "\u5173\u95ED\uFF08\u5B89\u5168\u9ED8\u8BA4\uFF09") + "  \u4FEE\u590D\u8F6E\u6B21: " + d.settings.settings.features.deliveryGate.maxRepairRounds + "  \u8D85\u65F6: " + d.settings.settings.features.deliveryGate.timeoutMs + "ms"),
          line("fl-bash: " + (d.settings.settings.features.flBash.enabled ? "\u542F\u7528" : "\u5173\u95ED") + (d.settings.platform.win32x64 ? "\uFF08Windows x64\uFF09" : "\uFF08\u5F53\u524D\u5E73\u53F0\u4E0D\u53EF\u7528\uFF09") + "  \u4F18\u5148\u4E8E\u539F\u751F shell: " + (d.settings.settings.features.flBash.preferOverNativeShell ? "\u662F" : "\u5426") + "  \u524D\u53F0\u8D85\u65F6: " + d.settings.settings.features.flBash.timeoutMs + "ms"),
          line("\u672C\u5730\u6548\u7387/\u9A8C\u6536\u7EDF\u8BA1: " + (d.settings.settings.features.telemetry.enabled ? "\u5F00" : "\u5173") + "  \u2014 \u4EC5\u8BFB\u4E8B\u4EF6\uFF0C\u4E0D\u8C03\u7528\u6A21\u578B"),
          line("\u9501\u5B9A\u9879: " + (Object.entries(d.settings.locks).map(([k, v]) => k + "\u2190" + v).join("; ") || "\u65E0")),
          d.settings.warnings.map((w) => line("\u26A0 " + w, "#e0b341")),
          line("\u4E24\u4E2A\u9884\u8BBE\u901A\u8FC7 OpenCode \u539F\u751F\u4EE3\u7406\u9009\u62E9\u5668\u5207\u6362\uFF1A\u7CBE\u7B80\xB7\u6DF7\u5408 v3.5 lean-v3.5 / balance\u3002"),
          line("\u672C\u9875\u662F\u63D2\u4EF6\u81EA\u5DF1\u7684\u529F\u80FD\u8BBE\u7F6E\uFF1B\u538B\u7F29\u5C5E\u4E8E OpenCode \u539F\u751F\u5168\u5C40\u914D\u7F6E\uFF0C\u4E0D\u5728\u672C\u8868\u4E2D\u91CD\u590D\u4FDD\u5B58\u3002")
        ] }) : which === "context" && d.context ? /* @__PURE__ */ jsx("box", { flexDirection: "column", children: d.context.ok ? /* @__PURE__ */ jsxs("box", { flexDirection: "column", children: [
          line("\u76EE\u6807: " + d.context.path + "  \uFF08\u5168\u5C40\u7528\u6237\u914D\u7F6E\uFF1B\u4E0D\u662F\u6309\u9884\u8BBE\u72EC\u7ACB\u8BBE\u7F6E\uFF09"),
          line("\u5DF2\u7528\u4E0A\u4E0B\u6587\u8FBE\u5230\u9608\u503C\u65F6\u538B\u7F29: " + (d.context.config.thresholdPercent === null ? "\u7EE7\u627F/\u539F\u751F token buffer=" + String(d.context.config.buffer) : d.context.config.thresholdPercent + "%\uFF08\u5B9E\u9645 buffer=" + String(d.context.config.buffer) + "\uFF09")),
          line("\u4FDD\u7559\u6700\u8FD1 Token keep.tokens: " + String(d.context.config.keepTokens ?? "\u7EE7\u627F\u5BBF\u4E3B\u9ED8\u8BA4")),
          line("\u81EA\u52A8\u538B\u7F29 auto: " + String(d.context.config.auto ?? "\u7EE7\u627F") + "    \u540E\u53F0\u9884\u751F\u6210 background: " + String(d.context.config.background ?? "\u7EE7\u627F")),
          line("\u5DE5\u5177\u8F93\u51FA\u539F\u751F\u4E0A\u9650: max_bytes=" + String(d.context.config.toolOutputMaxBytes ?? "\u7EE7\u627F") + "  max_lines=" + String(d.context.config.toolOutputMaxLines ?? "\u7EE7\u627F")),
          line("\u652F\u6301\u201C\u8FD8\u539F\u63A5\u7BA1\u524D\u539F\u503C\u201D\uFF1B\u57FA\u7EBF=" + (d.context.baseline ? "\u5B58\u5728" : "\u65E0") + "\u3002\u5916\u90E8\u4FEE\u6539\u4F1A\u88AB\u51B2\u7A81\u68C0\u6D4B\u4FDD\u62A4\u3002", theme.weak),
          d.context.warnings.map((w) => line("\u26A0 " + w, "#e0b341"))
        ] }) : line("\u8BFB\u53D6\u5931\u8D25 [" + d.context.error.code + "] " + d.context.error.message, "#ff6b6b") }) : which === "insights" && d.insights ? /* @__PURE__ */ jsxs("box", { flexDirection: "column", children: [
          line(d.sessionID ? "\u4F1A\u8BDD: " + d.sessionID : "\u5F53\u524D\u4E0D\u5728\u4F1A\u8BDD\u8DEF\u7531\uFF1B\u8BF7\u8FDB\u5165\u4F1A\u8BDD\u6216\u628A Flash \u6D1E\u5BDF\u9762\u677F\u7ED1\u5B9A\u5230\u4F1A\u8BDD"),
          d.insights.ok && d.insights.session ? /* @__PURE__ */ jsxs("box", { flexDirection: "column", children: [
            line("\u6A21\u578B\u8BF7\u6C42: " + d.insights.session.requests + "    \u8F93\u5165: " + d.insights.session.inputTokens + "    \u7F13\u5B58\u8BFB: " + d.insights.session.cachedTokens + "    \u8F93\u51FA: " + d.insights.session.outputTokens + "    \u63A8\u7406: " + d.insights.session.reasoningTokens),
            line("\u7F13\u5B58\u5360\u6BD4: " + (d.insights.session.cacheRatio === null ? "\u6682\u65E0\u6570\u636E" : (d.insights.session.cacheRatio * 100).toFixed(1) + "%")),
            line("\u538B\u7F29: \u5B8C\u6210 " + d.insights.session.compactions.completed + "\uFF0C\u5931\u8D25 " + d.insights.session.compactions.failed + "\uFF08auto " + d.insights.session.compactions.auto + " / manual " + d.insights.session.compactions.manual + "\uFF09"),
            line("\u5DE5\u5177: " + (Object.values(d.insights.session.tools).map((t) => t.name + " " + t.calls + "\u6B21/\u5931\u8D25" + t.failures + "/" + Math.round(t.durationMs) + "ms").join("  ") || "\u6682\u65E0")),
            line("\u4EA4\u4ED8\u95E8: \u8FD0\u884C " + d.insights.session.gate.runs + "\uFF0C\u5931\u8D25 " + d.insights.session.gate.failures + "\uFF0C\u7D2F\u8BA1 " + Math.round(d.insights.session.gate.durationMs) + "ms    \u540E\u53F0\u4EFB\u52A1: " + d.insights.session.backgroundJobs),
            line("\u9A8C\u6536\u8BC1\u636E: " + (d.insights.evidence?.verified ? "\u547D\u4EE4\u5DF2\u9A8C\u8BC1 exit 0" : d.insights.evidence?.modelFinished ? "\u6A21\u578B\u5DF2\u56DE\u590D\uFF0C\u4F46\u5C1A\u65E0\u5DF2\u9A8C\u8BC1\u547D\u4EE4\uFF08\u4E0D\u7B49\u4E8E\u901A\u8FC7\uFF09" : "\u5C1A\u65E0\u8BC1\u636E")),
            d.insights.evidence?.attempts?.slice(-5).map((a) => line("  " + new Date(a.at).toLocaleTimeString() + " " + a.trigger + " " + a.script + " \u2192 " + a.outcome + (a.exitCode === null ? "" : " exit=" + a.exitCode) + " " + a.durationMs + "ms", a.exitCode === 0 ? "#5fbf7f" : "#e0b341"))
          ] }) : line("\u6682\u65E0\u8BE5\u4F1A\u8BDD\u7EDF\u8BA1\u3002\u7EDF\u8BA1\u4ECE\u63D2\u4EF6\u542F\u52A8\u540E\u5F00\u59CB\u7D2F\u8BA1\uFF0C\u4E0D\u8BFB\u53D6 DSH \u65E5\u5FD7\u3002", theme.weak),
          d.insights.telemetry === false ? line("\u26A0 \u672C\u5730\u7EDF\u8BA1\u5DF2\u5728\u8BBE\u7F6E\u4E2D\u5173\u95ED", "#e0b341") : null
        ] }) : null,
        line("----------------------------------------------------------------------------------------", theme.weak),
        line("/flash-settings \u529F\u80FD\u8BBE\u7F6E   /flash-context \u539F\u751F\u4E0A\u4E0B\u6587   /flash-insights \u6548\u7387\u4E0E\u9A8C\u6536   /flash-plan [light|assess|off|approve]   /flash-verify \u7ACB\u5373\u9A8C\u6536", theme.weak)
      ] });
    } });
    context.keymap.layer(() => ({ mode: "global", priority: 20, commands: [
      { id: "flash-presets.open", title: "Flash \u9884\u8BBE\uFF1A\u8BBE\u7F6E\u4E0E\u6D1E\u5BDF", group: "Flash \u9884\u8BBE", palette: true, slash: { name: "flash-presets" }, run: () => open("overview") },
      { id: "flash-presets.insights", title: "Flash \u9884\u8BBE\uFF1A\u6548\u7387\u7EDF\u8BA1\u4E0E\u9A8C\u6536\u8BC1\u636E", group: "Flash \u9884\u8BBE", palette: true, slash: { name: "flash-insights" }, run: () => open("insights") },
      { id: "flash-presets.settings", title: "Flash \u9884\u8BBE\uFF1A\u529F\u80FD\u8BBE\u7F6E", group: "Flash \u9884\u8BBE", palette: true, slash: { name: "flash-settings" }, run: async () => {
        try {
          await editFeatures(context);
          void refresh("overview");
        } catch (e) {
          showError(context, e);
        }
      } },
      { id: "flash-presets.context", title: "Flash \u9884\u8BBE\uFF1A\u539F\u751F\u5168\u5C40\u4E0A\u4E0B\u6587\u914D\u7F6E", group: "Flash \u9884\u8BBE", palette: true, slash: { name: "flash-context" }, run: async () => {
        try {
          await editContext(context);
          void refresh("context");
        } catch (e) {
          showError(context, e);
        }
      } },
      { id: "flash-presets.plan", title: "Flash \u9884\u8BBE\uFF1A\u5207\u6362/\u6279\u51C6\u8BA1\u5212\u6A21\u5F0F", group: "Flash \u9884\u8BBE", palette: true, slash: { name: "flash-plan", arguments: true }, run: async (input) => {
        const sessionID = currentSession(context);
        if (!sessionID) {
          context.ui.toast.show({ title: "Flash \u8BA1\u5212", message: "\u8BF7\u5148\u8FDB\u5165\u4E00\u4E2A Flash \u9884\u8BBE\u4F1A\u8BDD", variant: "warning" });
          return;
        }
        try {
          let action = (input || "").trim().toLowerCase();
          if (!action) {
            action = await context.ui.dialog.select({ title: "Flash \u8BA1\u5212\u6A21\u5F0F \xB7 \u5F53\u524D\u4F1A\u8BDD", options: [{ title: "\u5173\u95ED\u8BA1\u5212\u53E0\u52A0\uFF08\u4FDD\u7559\u539F\u751F /plan\uFF09", value: "off" }, { title: "light\uFF1A\u53EA\u8BFB\u8C03\u7814\u5E76\u63D0\u4EA4\u53EF\u6267\u884C\u8BA1\u5212", value: "light" }, { title: "assess\uFF1A\u5148\u7814\u5224\u3001\u6F84\u6E05\uFF0C\u518D\u8BA1\u5212", value: "assess" }, { title: "\u6279\u51C6\u5F53\u524D\u8BA1\u5212\u5E76\u7EE7\u7EED\u6267\u884C", value: "approve" }] });
            if (!action) return;
          }
          if (action === "approve") {
            if (!await context.ui.dialog.confirm({ title: "\u6279\u51C6\u8BA1\u5212\uFF1F", message: "\u6279\u51C6\u540E\u79BB\u5F00\u53EA\u8BFB\u8BA1\u5212\u9636\u6BB5\uFF0C\u5E76\u5411\u5F53\u524D\u4F1A\u8BDD\u8FFD\u52A0\u4E00\u6761\u7EE7\u7EED\u6267\u884C\u8BF7\u6C42\u3002" })) return;
            const r = await rpc.approvePlan({ sessionID });
            if (!r.ok) throw new Error(r.error?.message || r.warning || "\u65E0\u6CD5\u6279\u51C6");
            context.ui.toast.show({ title: "\u65B9\u6848\u5DF2\u6279\u51C6", message: r.continued === false ? r.warning : "\u5DF2\u5141\u8BB8\u7F16\u8F91\u5E76\u7EE7\u7EED\u6267\u884C", variant: r.continued === false ? "warning" : "success", duration: 3500 });
          } else if (["off", "light", "assess"].includes(action)) {
            const r = await rpc.setPlanMode({ sessionID, mode: action });
            if (!r.ok) throw new Error(r.error?.message || "\u5207\u6362\u5931\u8D25");
            context.ui.toast.show({ title: "Flash \u8BA1\u5212", message: "\u5F53\u524D\u4F1A\u8BDD\u6863\u4F4D: " + action, variant: "success", duration: 2200 });
          } else context.ui.toast.show({ message: "\u7528\u6CD5: /flash-plan light|assess|off|approve", variant: "warning" });
        } catch (e) {
          showError(context, e);
        }
      } },
      { id: "flash-presets.verify", title: "Flash \u9884\u8BBE\uFF1A\u7ACB\u5373\u8FD0\u884C\u5DE5\u4F5C\u533A\u9A8C\u6536", group: "Flash \u9884\u8BBE", palette: true, slash: { name: "flash-verify" }, run: async () => {
        const sessionID = currentSession(context);
        if (!sessionID) {
          context.ui.toast.show({ message: "\u8BF7\u5148\u8FDB\u5165 Flash \u9884\u8BBE\u4F1A\u8BDD", variant: "warning" });
          return;
        }
        try {
          if (!await context.ui.dialog.confirm({ title: "\u8FD0\u884C\u9A8C\u6536\u811A\u672C\uFF1F", message: "\u5C06\u5728 Server \u7528\u6237\u6743\u9650\u4E0B\u8FD0\u884C\u5DE5\u4F5C\u533A\u7684 verify \u811A\u672C\uFF0C\u5E76\u628A\u7ED3\u679C\u8BB0\u5165\u9A8C\u6536\u8BC1\u636E\u3002" })) return;
          context.ui.toast.show({ message: "\u6B63\u5728\u8FD0\u884C\u9A8C\u6536\u2026", duration: 1500 });
          const r = await rpc.runGateNow({ sessionID });
          if (r.attempt) context.ui.toast.show({ title: "\u9A8C\u6536\u7ED3\u679C", message: r.attempt.outcome + " exit=" + String(r.attempt.exitCode) + " " + r.attempt.durationMs + "ms", variant: r.ok ? "success" : "error", duration: 4500 });
          else throw new Error(r.error || "\u65E0\u6CD5\u8FD0\u884C");
          void refresh("insights");
        } catch (e) {
          showError(context, e);
        }
      } }
    ] }));
    return () => {
      unregister?.();
    };
  }
});
export {
  index_default as default
};
//# sourceMappingURL=tui.js.map
