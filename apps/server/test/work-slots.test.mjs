import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Store } from '../dist/store.js';

const mock = () => ({ execution_mode: 'mock', scenario: 'success', request_id: randomUUID() });
const execution = { review_identity: 'fixture', base_revision: 'fixture' };
const decision = (pkg) => ({
  request_id: randomUUID(),
  decision: 'accept',
  package_id: pkg.id,
  package_sha256: pkg.sha256,
  note: '',
});
const begin = (store, id, key = randomUUID()) => store.startRealRun(id, key, execution);
function seal(store, run, hash) {
  const pkg = { id: run.id + '-change_package', sha256: hash.repeat(64) };
  for (const type of ['change_package', 'agent_log', 'verification_result', 'diff']) {
    store.db
      .prepare('INSERT INTO artifacts VALUES (?,?,?,?,?,?,?)')
      .run(run.id + '-' + type, run.id, type, type, pkg.sha256, 1, new Date().toISOString());
  }
  store.enterReview(
    run.id,
    pkg,
    { outcome: 'passed', exit_code: 0, version_match: 'match', reason: 'fixture' },
    { resource_state: 'safe' },
  );
  return pkg;
}

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'work-slots-'));
  const open = () => new Store(join(dir, 'local.sqlite'));
  let store = open();
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const tasks = ['A', 'B', 'C'].map(
    (goal) =>
      store.createTask({
        goal,
        definition_of_done: ['验收'],
        repository_path: '/fixture',
        verification_draft: { command: 'fixture', timeout_seconds: 30 },
      }).id,
  );
  return {
    store,
    tasks,
    reopen() {
      store.close();
      store = open();
      return store;
    },
  };
}

test('waiting reviews do not own the execution slot but still protect their own task and sealed decision', (t) => {
  const {
    store: s,
    tasks: [a, b, c],
    reopen,
  } = fixture(t);
  const first = begin(s, a).run;
  const one = seal(s, first, 'a');
  assert.equal(s.activity().busy, false);
  assert.equal(s.activeRun(), null);
  assert.throws(() => s.reservePreparation(a, randomUUID()), { code: 'ACTIVE_RUN' });
  assert.throws(() => s.startRun(a, mock()), { code: 'ACTIVE_RUN' });
  assert.throws(() => begin(s, a), { code: 'ACTIVE_RUN' });
  const key = randomUUID();
  s.reservePreparation(b, key);
  assert.throws(() => s.startRun(c, mock()), { code: 'RESOURCE_HELD' });
  const second = begin(s, b, key).run;
  assert.equal(begin(s, b, key).run.id, second.id);
  assert.throws(() => s.decideReview(first.id, decision(one)), { code: 'RESOURCE_HELD' });
  assert.equal(s.getReviewDecision(first.id), null);
  assert.equal(s.activeRun().id, second.id);
  const two = seal(s, second, 'b');
  const store = reopen();
  assert.equal(store.recoverInterrupted(), 0);
  assert.equal(store.activity().busy, false);
  for (const run of [first, second]) assert.equal(store.getRun(run.id).state, 'waiting_review');
  assert.throws(() => store.decideReview(first.id, decision(two)), /same Run/);
  assert.throws(() => store.decideReview(first.id, decision({ ...one, sha256: two.sha256 })), /same Run/);
  const ack = decision(two);
  store.decideReview(second.id, ack);
  assert.equal(store.decideReview(second.id, ack).replay, true);
  assert.equal(store.getReviewDecision(first.id), null);
  const other = store.startRun(c, mock()).run;
  assert.throws(() => store.reserveResourceCheck(first.id, randomUUID(), one.sha256), { code: 'ACTIVE_RUN' });
  assert.throws(() => store.decideReview(first.id, decision(one)), { code: 'ACTIVE_RUN' });
  assert.equal(store.getReviewDecision(first.id), null);
  store.finishRun(other.id, 'succeeded', 'complete', 'fixture');
  store.decideReview(first.id, decision(one));
  assert.equal(store.getTask(a).state, 'done');
  assert.equal(store.getTask(b).state, 'done');
  assert.equal(store.getReviewDecision(first.id).change_package_sha256, one.sha256);
  assert.equal(store.getReviewDecision(second.id).change_package_sha256, two.sha256);
});

test('unknown review locks survive restart and block new work in both directions', (t) => {
  const {
    store,
    tasks: [a, b],
    reopen,
  } = fixture(t);
  const run = begin(store, a).run;
  const one = seal(store, run, 'c');
  store.reserveResourceCheck(run.id, randomUUID(), one.sha256);
  assert.throws(() => store.startRun(b, mock()), { code: 'RESOURCE_HELD' });
  const next = reopen();
  assert.equal(next.recoverInterrupted(), 0);
  assert.equal(next.getRun(run.id).state, 'waiting_review');
  assert.equal(next.resourceLock().run_id, run.id);
  assert.throws(() => next.reservePreparation(b, randomUUID()), { code: 'RESOURCE_HELD' });
  assert.throws(() => next.decideReview(run.id, decision(one)), { code: 'RESOURCE_HELD' });
});
