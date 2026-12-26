export const PACKAGE_NAME = 'opencode-flash-presets';
export const PLUGIN_ID = 'flash-presets';
export const TUI_PLUGIN_ID = 'flash-presets.tui';
export const RPC_ID = 'flash-presets';
export const SETTINGS_VERSION = 1;
export const PRESETS = [
  { id: 'flash-lean-v3-5', name: '精简·混合 v3.5（lean-v3.5）', file: 'lean-v35.md', defaultThreshold: 0.25 },
  { id: 'flash-lean-v3-5-balance', name: '精简·混合 v3.5 balance', file: 'balance-v35.md', defaultThreshold: 0.35 },
] as const;
export type PresetId = (typeof PRESETS)[number]['id'];
export type PlanMode = 'off' | 'light' | 'assess';
export type DeliveryGateSettings = { enabled: boolean; maxRepairRounds: number; timeoutMs: number };
export type PlanModeSettings = { enabled: boolean; defaultMode: PlanMode };
export type FlBashSettings = { enabled: boolean; preferOverNativeShell: boolean; timeoutMs: number };
export type TelemetrySettings = { enabled: boolean };
export type FeatureSettings = { planMode: PlanModeSettings; deliveryGate: DeliveryGateSettings; flBash: FlBashSettings; telemetry: TelemetrySettings };
export type SettingsV1 = { schemaVersion: 1; features: FeatureSettings };
export type FeaturePatch = { planMode?: Partial<PlanModeSettings>; deliveryGate?: Partial<DeliveryGateSettings>; flBash?: Partial<FlBashSettings>; telemetry?: Partial<TelemetrySettings> };
export type EffectiveSettings = { settings: SettingsV1; locks: Record<string, string>; platform: { win32x64: boolean } };
export type ContextConfig = {
  thresholdPercent: number | null; buffer: string | number | null; auto: boolean | null; background: boolean | null; keepTokens: number | null;
  toolOutputMaxBytes: number | null; toolOutputMaxLines: number | null;
};
export type ContextConfigPatch = Partial<{ thresholdPercent: number | null; auto: boolean | null; background: boolean | null; keepTokens: number | null; toolOutputMaxBytes: number | null; toolOutputMaxLines: number | null }>;
export type ContextConfigError = { code: 'invalid' | 'invalid_json' | 'permission' | 'conflict' | 'not_found' | 'locked' | 'internal'; message: string; path?: string };
export type ContextConfigResult = { ok: true; config: ContextConfig; path: string; warnings: string[]; baseline: boolean; reloadPending?: boolean } | { ok: false; error: ContextConfigError };
export type PlanSession = { sessionID: string; mode: PlanMode; ready: boolean; approvedAt?: UxTime; explicit: boolean; initialized: boolean };
export type UxTime = number;
export type StoredSessionState = { mode: PlanMode; ready: boolean; explicit: boolean; updatedAt: number };
export type GateAttempt = { id: string; at: number; script: string; exitCode: number | null; durationMs: number; outcome: 'passed' | 'failed' | 'timed_out' | 'cancelled' | 'error'; outputTail?: string; round: number; trigger: 'auto' | 'manual' | 'observed' };
export type EvidenceLedger = { sessionID: string; turn: number; modelFinished: boolean; verified: boolean; attempts: GateAttempt[]; updatedAt: number };
export type ToolStat = { name: string; calls: number; failures: number; durationMs: number };
export type SessionInsights = { sessionID: string; startedAt: number; updatedAt: number; requests: number; inputTokens: number; cachedTokens: number; outputTokens: number; reasoningTokens: number; cacheRatio: number | null; tools: Record<string, ToolStat>; compactions: { auto: number; manual: number; completed: number; failed: number }; gate: { runs: number; failures: number; durationMs: number }; backgroundJobs: number };
export type InsightsSnapshot = { generatedAt: number; session?: SessionInsights; evidence: EvidenceLedger | null; sessions: number };