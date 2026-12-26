import type { PlanMode, PlanSession } from '../shared/types.ts';
export type PlanResult = { ok: true; session: PlanSession } | { ok: false; error: { code: string; message: string } };
const modes = new Set<PlanMode>(['off', 'light', 'assess']);
export class PlanController {
  sessions = new Map<string, PlanSession>();
  errors: string[] = [];
  constructor(private persist?: (value: Record<string, PlanSession>) => Promise<void> | void) {}
  private async save() { try { await this.persist?.(Object.fromEntries(this.sessions)); } catch (e: any) { this.errors.push(e?.message || String(e)); } }
  load(raw: any) { if (!raw || typeof raw !== 'object') return; for (const [id, row] of Object.entries(raw as Record<string, any>)) { if (typeof id !== 'string' || !row || !modes.has(row.mode)) continue; this.sessions.set(id, { sessionID: id, mode: row.mode, ready: !!row.ready, explicit: !!row.explicit, initialized: true }); } this.trim(); }
  private trim(limit = 500) { while (this.sessions.size > limit) { const first = this.sessions.keys().next().value; if (typeof first !== 'string') break; this.sessions.delete(first); } }
  async initialize(sessionID: string, defaultMode: PlanMode, enabled = true): Promise<PlanSession> {
    let s = this.sessions.get(sessionID); if (s) return s;
    s = { sessionID, mode: enabled ? defaultMode : 'off', ready: false, explicit: false, initialized: true }; this.sessions.set(sessionID, s); this.trim(); await this.save(); return s;
  }
  get(sessionID: string): PlanSession | undefined { return this.sessions.get(sessionID); }
  activeMode(sessionID: string): PlanMode { return this.sessions.get(sessionID)?.mode ?? 'off'; }
  isPlanning(sessionID: string): boolean { const m = this.activeMode(sessionID); return m === 'light' || m === 'assess'; }
  async set(sessionID: string, mode: PlanMode): Promise<PlanResult> {
    if (typeof sessionID !== 'string' || !sessionID) return fail('invalid_session', '缺少会话'); if (!modes.has(mode)) return fail('invalid_mode', '计划档位必须是 off、light 或 assess');
    const s = this.sessions.get(sessionID) ?? { sessionID, mode: 'off', ready: false, explicit: false, initialized: true }; s.mode = mode; s.ready = false; s.explicit = true; s.approvedAt = undefined; this.sessions.set(sessionID, s); await this.save(); return { ok: true, session: { ...s } };
  }
  async modelIdle(sessionID: string): Promise<boolean> { const s = this.sessions.get(sessionID); if (!s || (s.mode !== 'light' && s.mode !== 'assess') || s.ready) return false; s.ready = true; await this.save(); return true; }
  async approve(sessionID: string, now = Date.now()): Promise<PlanResult> {
    const s = this.sessions.get(sessionID); if (!s) return fail('not_planned', '当前会话没有计划状态'); if (!this.isPlanning(sessionID)) return fail('not_planned', '当前不在 Flash 计划阶段'); if (!s.ready) return fail('not_ready', '模型尚未完成一轮计划，不能批准'); s.mode = 'off'; s.ready = false; s.explicit = true; s.approvedAt = now; await this.save(); return { ok: true, session: { ...s } };
  }
}
const fail = (code: string, message: string): PlanResult => ({ ok: false, error: { code, message } });
