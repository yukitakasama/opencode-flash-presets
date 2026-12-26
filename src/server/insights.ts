import type { EvidenceLedger, GateAttempt, InsightsSnapshot, SessionInsights, ToolStat } from '../shared/types.ts';
const emptySession = (sessionID: string, now: number): SessionInsights => ({ sessionID, startedAt: now, updatedAt: now, requests: 0, inputTokens: 0, cachedTokens: 0, outputTokens: 0, reasoningTokens: 0, cacheRatio: null, tools: {}, compactions: { auto: 0, manual: 0, completed: 0, failed: 0 }, gate: { runs: 0, failures: 0, durationMs: 0 }, backgroundJobs: 0 });
const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0;
export class InsightsStore {
  sessions = new Map<string, SessionInsights>();
  evidence = new Map<string, EvidenceLedger>();
  private maxSessions: number;
  constructor(maxSessions = 100) { this.maxSessions = Math.max(1, maxSessions); }
  private session(sessionID: string, now: number): SessionInsights { let s = this.sessions.get(sessionID); if (!s) { s = emptySession(sessionID, now); this.sessions.set(sessionID, s); this.trim(); } return s; }
  private trim() { while (this.sessions.size > this.maxSessions) { let oldest: SessionInsights | undefined; for (const s of this.sessions.values()) if (!oldest || s.updatedAt < oldest.updatedAt) oldest = s; if (oldest) { this.sessions.delete(oldest.sessionID); this.evidence.delete(oldest.sessionID); } else break; } }
  recordRequest(sessionID: string, usage: unknown, now = Date.now()) {
    const s = this.session(sessionID, now); s.requests++; s.updatedAt = now;
    const u: any = usage && typeof usage === 'object' ? usage : {};
    s.inputTokens += num(u.inputTokens ?? u.input ?? u.promptTokens);
    s.cachedTokens += num(u.cachedTokens ?? u.cached ?? u.cacheRead ?? u.cache?.read);
    s.outputTokens += num(u.outputTokens ?? u.output ?? u.completionTokens);
    s.reasoningTokens += num(u.reasoningTokens ?? u.reasoning);
    s.cacheRatio = s.inputTokens + s.cachedTokens > 0 ? s.cachedTokens / (s.inputTokens + s.cachedTokens) : null;
  }
  recordTool(sessionID: string, name: string, durationMs: number, failed: boolean, now = Date.now()) {
    const s = this.session(sessionID, now); s.updatedAt = now; const t: ToolStat = s.tools[name] ??= { name, calls: 0, failures: 0, durationMs: 0 }; t.calls++; if (failed) t.failures++; t.durationMs += Math.max(0, Number.isFinite(durationMs) ? durationMs : 0);
  }
  recordCompaction(sessionID: string, reason: 'auto' | 'manual', status: 'completed' | 'failed', now = Date.now()) {
    const s = this.session(sessionID, now); s.updatedAt = now; s.compactions[reason]++; s.compactions[status]++;
  }
  startTurn(sessionID: string, now = Date.now()) { const s = this.session(sessionID, now); let e = this.evidence.get(sessionID); const turn = e ? e.turn + 1 : 1; e = { sessionID, turn, modelFinished: false, verified: false, attempts: [], updatedAt: now }; this.evidence.set(sessionID, e); return clone(e); }
  markModelFinished(sessionID: string, now = Date.now()) { const e = this.evidence.get(sessionID); if (e) { e.modelFinished = true; e.updatedAt = now; } }
  recordGate(sessionID: string, attempt: GateAttempt, now = Date.now()) {
    const s = this.session(sessionID, now); s.updatedAt = now; s.gate.runs++; s.gate.durationMs += Math.max(0, attempt.durationMs); if (attempt.outcome !== 'passed') s.gate.failures++;
    let e = this.evidence.get(sessionID); if (!e) e = this.startTurn(sessionID, now); e.attempts.push(attempt); if (e.attempts.length > 50) e.attempts.splice(0, e.attempts.length - 50); e.updatedAt = now;
    if (attempt.exitCode === 0 && attempt.outcome === 'passed') e.verified = true;
  }
  setBackground(sessionID: string, count: number, now = Date.now()) { const s = this.session(sessionID, now); s.updatedAt = now; s.backgroundJobs = Math.max(0, Math.floor(count)); }
  snapshot(sessionID?: string, now = Date.now()): InsightsSnapshot { const s = sessionID ? this.sessions.get(sessionID) : undefined; return { generatedAt: now, ...(sessionID ? { session: clone(s ?? emptySession(sessionID, now)) } : {}), evidence: sessionID ? clone(this.evidence.get(sessionID) ?? null) : null, sessions: this.sessions.size }; }
  toJSON() { return { version: 1, sessions: [...this.sessions.values()], evidence: [...this.evidence.values()] }; }
  load(raw: any) { if (!raw || raw.version !== 1 || !Array.isArray(raw.sessions)) return; for (const s of raw.sessions) if (typeof s?.sessionID === 'string') { const base = emptySession(s.sessionID, Date.now()); this.sessions.set(s.sessionID, { ...base, ...s, tools: s.tools && typeof s.tools === 'object' ? s.tools : {}, compactions: { ...base.compactions, ...(s.compactions ?? {}) }, gate: { ...base.gate, ...(s.gate ?? {}) } }); } for (const e of raw.evidence ?? []) if (typeof e?.sessionID === 'string' && Array.isArray(e.attempts)) this.evidence.set(e.sessionID, e); this.trim(); }
}
function clone<T>(v: T): T { return JSON.parse(JSON.stringify(v)); }
