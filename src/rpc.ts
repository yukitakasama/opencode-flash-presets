import { Rpc } from '@opencode/plugin/rpc';
import { RPC_ID } from './shared/types.ts';
const Obj = { type: 'object', additionalProperties: true } as const;
const empty = { type: 'object', additionalProperties: false } as const;
const sessionInput = { type: 'object', properties: { sessionID: { type: 'string' } }, required: ['sessionID'], additionalProperties: false } as const;
export const FlashPresetsRpc = Rpc.define({
  id: RPC_ID,
  methods: {
    getSettings: { input: empty, output: Obj, errors: { unavailable: Obj } },
    updateFeatures: { input: { type: 'object', properties: { patch: Obj }, required: ['patch'], additionalProperties: false }, output: Obj, errors: { invalid: Obj, locked: Obj } },
    resetSettings: { input: empty, output: Obj },
    getContextConfig: { input: { type: 'object', properties: { workspace: { type: 'string' } }, additionalProperties: false }, output: Obj },
    updateContextConfig: { input: { type: 'object', properties: { workspace: { type: 'string' }, patch: Obj }, required: ['patch'], additionalProperties: false }, output: Obj },
    restoreContextConfig: { input: empty, output: Obj },
    getPlanMode: { input: sessionInput, output: Obj },
    setPlanMode: { input: { type: 'object', properties: { sessionID: { type: 'string' }, mode: { type: 'string' } }, required: ['sessionID', 'mode'], additionalProperties: false }, output: Obj },
    approvePlan: { input: sessionInput, output: Obj },
    getInsights: { input: { type: 'object', properties: { sessionID: { type: 'string' } }, additionalProperties: false }, output: Obj },
    runGateNow: { input: sessionInput, output: Obj },
  },
  events: {
    settingsChanged: { schema: Obj }, contextChanged: { schema: Obj }, planChanged: { schema: Obj }, insightsChanged: { schema: Obj },
  },
} as any);
export type FlashPresetsRpcDefinition = typeof FlashPresetsRpc;
export type SettingsSnapshot = { settings: any; locks: Record<string,string>; platform: { win32x64: boolean }; warnings: string[] };