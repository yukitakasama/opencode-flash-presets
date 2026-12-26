// src/rpc.ts
import { Rpc } from "@opencode/plugin/rpc";

// src/shared/types.ts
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
export {
  FlashPresetsRpc
};
//# sourceMappingURL=rpc.js.map
