// AI spend for the dashboard: reads the small daily counters the Turtle AI service writes (ai/src/handler.mjs) and the
// trial pool row. 1 credit = $0.001 of Bedrock cost, rounded up per request, so these are a slight over-count of the bill.
export const AI_APPS = ['ceevee', 'golden'];
export const AI_KINDS = ['trial', 'paid'];
const CREDIT_USD = 0.001;

const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);

// The keys to read: the last `days` days (newest first) for every app and kind, and this month's trial pool.
export function spendKeys(nowMs, days = 30) {
  const keys = [`trial-pool#${dayKey(nowMs).slice(0, 7)}`];
  for (let i = 0; i < days; i++) {
    const day = dayKey(nowMs - i * 86_400_000);
    for (const a of AI_APPS) for (const k of AI_KINDS) keys.push(`spend#${day}#${a}#${k}`);
  }
  return keys;
}

// Rows from the table -> what the page shows. Dollars are computed here so the page only formats.
export function spendSummary(rows, nowMs, days = 30) {
  const by = new Map(rows.map((r) => [r.pk, r]));
  const month = dayKey(nowMs).slice(0, 7);
  const out = { days: [], month: { credits: 0, usd: 0, byKind: { trial: 0, paid: 0 }, byApp: { ceevee: 0, golden: 0 } }, today: 0, pool: null };
  for (let i = 0; i < days; i++) {
    const day = dayKey(nowMs - i * 86_400_000);
    const cells = {}; let credits = 0; let calls = 0;
    for (const a of AI_APPS) for (const k of AI_KINDS) {
      const r = by.get(`spend#${day}#${a}#${k}`);
      const c = Math.max(0, Number(r?.credits) || 0); const n = Math.max(0, Number(r?.calls) || 0);
      cells[`${a}_${k}`] = { credits: c, calls: n, usd: +(c * CREDIT_USD).toFixed(4) };
      credits += c; calls += n;
      if (day.startsWith(month)) { out.month.credits += c; out.month.byKind[k] += c; out.month.byApp[a] += c; }
    }
    out.days.push({ day, credits, calls, usd: +(credits * CREDIT_USD).toFixed(4), cells });
  }
  out.today = out.days[0].usd;
  out.month.usd = +(out.month.credits * CREDIT_USD).toFixed(2);
  out.month.byKind = Object.fromEntries(Object.entries(out.month.byKind).map(([k, c]) => [k, +(c * CREDIT_USD).toFixed(2)]));
  out.month.byApp = Object.fromEntries(Object.entries(out.month.byApp).map(([k, c]) => [k, +(c * CREDIT_USD).toFixed(2)]));
  const pool = by.get(`trial-pool#${month}`);
  if (pool) {
    const used = Math.max(0, Number(pool.used) || 0); const capacity = Number(pool.capacity) || null;
    out.pool = { month, usedUsd: +(used * CREDIT_USD).toFixed(2), capUsd: capacity ? +(capacity * CREDIT_USD).toFixed(2) : null };
  }
  return out;
}
