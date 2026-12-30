import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spendKeys, spendSummary } from '../src/ai-spend.mjs';

const NOW = Date.parse('2026-12-25T10:00:00Z');

test('keys cover every day, app and kind plus the month pool', () => {
  const keys = spendKeys(NOW, 3);
  assert.equal(keys.length, 1 + 3 * 4);
  assert.ok(keys.includes('trial-pool#2026-12'));
  assert.ok(keys.includes('spend#2026-12-23#golden#paid'));
});

test('summary turns credits into dollars, splits the month and reads the pool', () => {
  const rows = [
    { pk: 'spend#2026-12-25#ceevee#trial', credits: 500, calls: 40 },
    { pk: 'spend#2026-12-24#ceevee#paid', credits: 1500, calls: 10 },
    { pk: 'spend#2026-11-30#golden#paid', credits: 9999, calls: 1 },
    { pk: 'trial-pool#2026-12', used: 500, capacity: 50000 },
  ];
  const s = spendSummary(rows, NOW, 30);
  assert.equal(s.today, 0.5);
  assert.equal(s.month.usd, 2);
  assert.deepEqual(s.month.byKind, { trial: 0.5, paid: 1.5 });
  assert.deepEqual(s.month.byApp, { ceevee: 2, golden: 0 });
  assert.deepEqual(s.pool, { month: '2026-12', usedUsd: 0.5, capUsd: 50 });
  assert.equal(s.days[0].cells.ceevee_trial.calls, 40);
  assert.equal(s.days.length, 30);
});

test('no rows means zeros and no pool', () => {
  const s = spendSummary([], NOW, 7);
  assert.equal(s.month.usd, 0);
  assert.equal(s.pool, null);
});
