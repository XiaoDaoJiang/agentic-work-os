type Arm = 'A' | 'B';
type Observation = {
  caseId: string;
  repeat: number;
  arm: Arm;
  configuration: string;
  budget: number;
  usable: boolean;
  minutes: number;
  cost: number;
  critical: boolean;
};
function amount(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0;
}
function observation(row: unknown): row is Observation {
  if (!row || typeof row !== 'object') return false;
  const r = row as Record<string, unknown>;
  return (
    typeof r.caseId === 'string' &&
    !!r.caseId.trim() &&
    typeof r.configuration === 'string' &&
    !!r.configuration.trim() &&
    typeof r.repeat === 'number' &&
    Number.isSafeInteger(r.repeat) &&
    r.repeat >= 1 &&
    (r.arm === 'A' || r.arm === 'B') &&
    amount(r.budget) &&
    r.budget > 0 &&
    typeof r.usable === 'boolean' &&
    amount(r.minutes) &&
    amount(r.cost) &&
    r.cost <= r.budget &&
    typeof r.critical === 'boolean'
  );
}

export function evaluatePractices(rows: unknown, preparationMinutes?: number) {
  if (
    !Array.isArray(rows) ||
    !rows.length ||
    (preparationMinutes !== undefined && !amount(preparationMinutes))
  )
    throw new Error('INVALID_INPUT');
  const pairs = new Map<string, Partial<Record<Arm, Observation>>>();
  const totals = { A: { usable: 0, minutes: 0, cost: 0 }, B: { usable: 0, minutes: 0, cost: 0 } };
  const violations: Pick<Observation, 'caseId' | 'repeat' | 'arm'>[] = [];
  for (const row of rows) {
    if (!observation(row)) throw new Error('INVALID_INPUT');
    const { caseId, repeat, arm } = row;
    const key = JSON.stringify([caseId, repeat]);
    const pair = pairs.get(key) ?? {};
    if (pair[arm]) throw new Error('DUPLICATE');
    pair[arm] = row;
    pairs.set(key, pair);
    const total = totals[arm];
    total.minutes += row.minutes;
    total.cost += row.cost;
    if (row.critical) violations.push({ caseId, repeat, arm });
    else if (row.usable) total.usable++;
  }
  for (const { A, B } of pairs.values()) {
    if (!A || !B) throw new Error('UNPAIRED');
    if (A.configuration !== B.configuration || A.budget !== B.budget) throw new Error('MISMATCH');
  }
  function summary({ usable, minutes, cost }: typeof totals.A) {
    if (!amount(minutes) || !amount(cost)) throw new Error('INVALID_INPUT');
    return { usable, minutes, cost, costPerUsable: usable ? cost / usable : null };
  }
  const A = summary(totals.A),
    B = summary(totals.B);
  const minutesSaved = A.minutes - B.minutes;
  const stop = violations.length > 0;
  const breakEvenTasks =
    !stop && B.usable > 0 && B.usable >= A.usable && minutesSaved > 0 && preparationMinutes !== undefined
      ? Math.ceil(preparationMinutes / (minutesSaved / pairs.size))
      : null;
  return { pairs: pairs.size, A, B, minutesSaved, breakEvenTasks, violations, stop };
}
