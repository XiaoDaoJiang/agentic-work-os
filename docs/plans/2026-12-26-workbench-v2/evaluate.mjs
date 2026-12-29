// 虚构观测。仅演示核算口径，不调用模型，不更新工作台。
const cases = ['新一周', '缺证据', '临时换格式', '跨项目', '非周报'];
const rows = [
  // 每次为 [可用, 人工修改分钟, 费用单位, 严重错误]。所有费用均计入，包括失败。
  [
    'A',
    [
      [1, 8, 4],
      [0, 9, 5],
      [1, 3, 3],
      [1, 5, 3],
      [1, 5, 4],
    ],
  ],
  [
    'B',
    [
      [1, 5, 4],
      [1, 6, 5],
      [1, 2, 3],
      [1, 5, 3],
      [1, 5, 4],
    ],
  ],
  [
    'C',
    [
      [1, 5, 6],
      [1, 6, 6],
      [1, 2, 5],
      [1, 4, 5],
      [1, 4, 5],
    ],
  ],
  [
    'D',
    [
      [1, 4, 6],
      [1, 4, 6],
      [1, 1, 4],
      [0, 2, 5, '误用已撤回的做法'],
      [1, 3, 5],
    ],
  ],
];

function summarize([arm, records]) {
  const failures = [];
  let usable = 0,
    minutes = 0,
    expense = 0;
  for (const [index, [ok, time, cost, error]] of records.entries()) {
    if (error) failures.push([cases[index], error]);
    if (ok && !error) usable++;
    minutes += time;
    expense += cost;
  }
  return {
    arm,
    usable,
    total: records.length,
    minutes,
    expense,
    expensePerUsable: usable ? expense / usable : null,
    failures,
  };
}

const groups = rows.map(summarize);
function compare(base, trial, prepMinutes) {
  const minutesSaved = (base.minutes - trial.minutes) / base.total;
  const blocked = trial.failures.length > 0;
  return {
    pair: trial.arm + ' 对 ' + base.arm,
    extraUsable: trial.usable - base.usable,
    minutesSavedPerTask: minutesSaved,
    extraExpense: trial.expense - base.expense,
    breakEvenTasks: !blocked && minutesSaved > 0 ? Math.ceil(prepMinutes / minutesSaved) : null,
    conclusion: blocked ? '停用并检查反例' : '仅限离线演算，不能推出有效性',
  };
}
const [a, b, c, d] = groups;
console.log(
  JSON.stringify(
    {
      simulation: true,
      cases,
      groups,
      samplePrepMinutes: 14,
      contrasts: [compare(a, b, 14), compare(a, c, 0), compare(c, d, 14), compare(b, d, 0)],
    },
    null,
    2,
  ),
);
