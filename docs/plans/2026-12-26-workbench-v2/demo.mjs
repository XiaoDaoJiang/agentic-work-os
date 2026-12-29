import { readFileSync } from 'node:fs';

const { works, results, snapshot, answers, trace, demoAccess } = JSON.parse(
  readFileSync(new URL('./example.json', import.meta.url), 'utf8'),
);
const [action, target, ...options] = process.argv.slice(2).filter((arg) => arg !== '--json');
const current = works.find((work) => work.id === snapshot.workId);
const visible = new Set(demoAccess.visibleTitles);
const allowed = new Set(demoAccess.readableResults);
const option = (key) => (options.includes(key) ? (options[options.indexOf(key) + 1] ?? null) : undefined);

function updates() {
  const changed = trace.filter(
    (event) => event.attemptId === snapshot.attemptId && event.workId === current.id,
  );
  const open = new Map();
  const responses = [];
  let reviewed;
  for (const event of changed) {
    if (event.kind.endsWith('.opened')) open.set(event.id, event.ref);
    if (event.kind.endsWith('.closed')) open.delete(event.replyTo);
    if (event.kind === 'question.closed' && event.outcome === 'answered') {
      const answer = answers.find((item) => item.id === event.ref && item.attemptId === snapshot.attemptId);
      if (answer) responses.push(answer);
    }
    if (event.kind === 'review.decided') reviewed = { result: event.resultRef, decision: event.outcome };
  }
  return { asOf: changed.at(-1)?.seq, pending: [...open.values()], responses, reviewed };
}

function query() {
  if (action === 'current' && target === '--shared') {
    const matches = works.filter((work) => visible.has(work.id) && work.folders.includes('设计稿'));
    return { status: 'ambiguous', choices: matches.map(({ id, title }) => ({ id, title })) };
  }
  if (action === 'current' && target === '--unbound') return { status: 'unbound' };
  if ((action === 'current' && !target) || (action === 'show' && target === current.id)) {
    return {
      status: 'ok',
      title: current.title,
      goal: current.goal,
      ...snapshot,
      updates: updates(),
      references: snapshot.references
        .filter((ref) => allowed.has(ref))
        .map((ref) => {
          const { id, title } = results.find((r) => r.id === ref);
          return { id, title };
        }),
    };
  }
  if (action === 'read') {
    const review = updates().reviewed;
    const accepted = review?.decision === 'accepted' && review.result === target;
    if (!allowed.has(target) || (!snapshot.references.includes(target) && !accepted))
      return { status: 'unavailable' };
    return { status: 'ok', result: results.find((r) => r.id === target) };
  }
  if (action === 'trace' && target === current.id) {
    if (
      options.length % 2 ||
      options.some((flag, i) => i % 2 === 0 && !['--attempt', '--after'].includes(flag))
    )
      return { status: 'invalid_query' };
    const attempt = option('--attempt') ?? snapshot.attemptId;
    if (attempt !== snapshot.attemptId) return { status: 'unavailable' };
    const after = Number(option('--after') ?? 0);
    if (!Number.isSafeInteger(after) || after < 0) return { status: 'invalid_cursor' };
    return {
      status: 'ok',
      workId: current.id,
      attemptId: attempt,
      events: trace.filter((event) => event.seq > after),
    };
  }
  if (action === 'show') return { status: 'unavailable' };
  return {
    status: 'read_only_demo',
    commands: [
      'current',
      'current --shared',
      'current --unbound',
      'show W-24',
      'read R-budget-v2',
      'trace W-24 --after 3',
    ],
  };
}
const result = query();
console.log(JSON.stringify(result, null, 2));
if (result.status !== 'ok') process.exitCode = 2;
