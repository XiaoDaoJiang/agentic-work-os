import { useEffect, useState } from 'react';
import {
  practiceLimit,
  type PracticeList,
  type PracticeRating,
  type TextSource,
  type WorkAttempt,
  type WorkMode,
  type WorkPractice,
} from '../../server/src/work-contract';
import './studio-practices.css';

type Command =
  | { action: 'save'; runId: string; text: string }
  | { action: 'disable'; practiceId: string }
  | { action: 'rate'; runId: string; rating: PracticeRating };
type Selection = Pick<WorkPractice, 'id' | 'sourceWorkId' | 'mode'>;
export type PracticeDrafts = Record<string, Selection>;
export interface PracticeTools {
  selected?: Selection;
  choose: (value?: WorkPractice) => void;
  begin: (value: WorkPractice) => void;
  request: (workId: string, command?: Command) => Promise<PracticeList>;
  refresh: () => void;
}
export function validPracticeDrafts(raw: unknown): raw is PracticeDrafts {
  return (
    !!raw &&
    typeof raw === 'object' &&
    !Array.isArray(raw) &&
    Object.values(raw).every(
      (ref) =>
        ref &&
        typeof ref.id === 'string' &&
        typeof ref.sourceWorkId === 'string' &&
        ['codex', 'demo'].includes(ref.mode),
    )
  );
}

function source(value: WorkPractice) {
  return (
    '「' +
    value.title +
    '」第 ' +
    value.version +
    ' 次 · ' +
    (value.project || '仅此工作') +
    (value.mode === 'demo' ? ' · 演示' : '')
  );
}

export function selectedPractice(list: PracticeList, selected: Selection) {
  return list.choices.find(
    (v) => v.id === selected.id && v.sourceWorkId === selected.sourceWorkId && v.mode === selected.mode,
  );
}

export function practiceConflict(practice?: WorkPractice, material?: TextSource | null) {
  return !!practice && !!material && practice.project !== material.project;
}

interface PracticeProps {
  workId?: string;
  tools: PracticeTools;
  disabled: boolean;
  saveRun?: string;
  mode: WorkMode;
}

export function Practices(props: PracticeProps) {
  return usePractices(props).picker;
}

export function usePractices({ workId, tools, disabled, saveRun, mode }: PracticeProps) {
  const [opened, open] = useState(false);
  const [data, set] = useState<PracticeList>();
  const [pending, setPending] = useState(false);
  const [text, edit] = useState('');
  const [error, fail] = useState('');
  const [message, say] = useState('');
  const { selected, request } = tools;
  const id = workId ?? selected?.sourceWorkId;
  const active = opened || (!saveRun && !!selected);
  const blocked = disabled || pending;
  useEffect(() => {
    if (!id || !active) return;
    let live = true;
    request(id).then(
      (info) => {
        if (live) set(info);
      },
      () => {
        if (live) fail('暂时无法读取做法，请重新打开。');
      },
    );
    return () => {
      live = false;
    };
  }, [active, id, request]);
  async function update(command: Command) {
    if (!id || blocked) return;
    setPending(true);
    fail('');
    say('');
    try {
      set(await request(id, command));
      if (command.action === 'save') {
        edit('');
        say('已保存，只有明确选择才会使用。');
      } else say('已停用，已有成果保留。');
    } catch (err) {
      fail(
        (command.action === 'save' ? '保存失败。' : '停用失败。') +
          (err instanceof Error && !(err instanceof TypeError) ? err.message : '请检查连接后重试。'),
      );
    } finally {
      setPending(false);
    }
  }
  if (!id) return { picker: null, current: undefined };
  const chosen = saveRun ? undefined : selected;
  const current = chosen && data && selectedPractice(data, chosen);
  const choices = chosen
    ? current
      ? [current]
      : []
    : data?.choices.filter((v) => !saveRun || v.sourceWorkId === workId);
  const picker = (
    <section className="practice-tools">
      {!chosen && (
        <button
          type="button"
          className="plain-link"
          disabled={blocked}
          aria-expanded={opened}
          onClick={() => {
            set(undefined);
            fail('');
            say('');
            open(!opened);
          }}
        >
          {saveRun ? '下次也这样做' : '参考已有做法'}
        </button>
      )}
      {active && (
        <div className="practice-open">
          {data && saveRun && (
            <>
              <label>
                保存一句做法
                <textarea
                  aria-label="保存一句做法"
                  rows={3}
                  value={text}
                  disabled={blocked}
                  onChange={(e) => edit(e.target.value)}
                  placeholder="例如，每项结论附依据，缺资料时写待确认。"
                />
              </label>
              <p>
                {data.project ? '仅限「' + data.project + '」项目' : '未设置项目，仅限本工作'}
                。省略个人信息和当次数字。
                {text.length > practiceLimit ? '请精简至 ' + practiceLimit + ' 字。' : ''}
              </p>
              <button
                type="button"
                disabled={blocked || !text.trim() || text.length > practiceLimit}
                className="button button-secondary"
                onClick={() => update({ action: 'save', runId: saveRun, text })}
              >
                保存做法
              </button>
            </>
          )}
          {chosen && (
            <div className="practice-bar">
              <strong>仅本次参考</strong>
              <button
                type="button"
                className="plain-link"
                disabled={blocked}
                onClick={() => {
                  tools.choose();
                  open(false);
                }}
              >
                移除做法
              </button>
            </div>
          )}
          {error ? <p role="alert">{error}</p> : !data ? <p role="status">正在核对做法…</p> : null}
          {message && <p role="status">{message}</p>}
          {chosen && chosen.mode !== mode && (
            <p>请切换到{chosen.mode === 'demo' ? '演示' : '本机 Codex'}，或移除做法。</p>
          )}
          {data && !saveRun && choices?.length === 0 && (
            <p>
              {chosen
                ? '这条做法已不可用，请移除后继续。'
                : '这里还没有可用的做法。确认成果后，可在「下次也这样做」里保存。'}
            </p>
          )}
          {choices?.map((item) => (
            <div key={item.id} className="practice-entry">
              <div>{item.text}</div>
              <small>{source(item)}</small>
              {mode === 'demo' && <p>演示只记录引用，不调用模型。</p>}
              {saveRun ? (
                <div className="practice-bar practice-manage">
                  {item.project && (
                    <button
                      type="button"
                      disabled={blocked}
                      className="plain-link"
                      onClick={() => tools.begin(item)}
                    >
                      用这条做法新建
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={blocked}
                    className="plain-link practice-disable"
                    onClick={() => update({ action: 'disable', practiceId: item.id })}
                  >
                    停用
                  </button>
                </div>
              ) : (
                !chosen && (
                  <button
                    type="button"
                    disabled={blocked}
                    className="plain-link"
                    onClick={() => tools.choose(item)}
                  >
                    仅本次引用
                  </button>
                )
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
  return { picker, current };
}
const ratings: Record<PracticeRating, string> = { helpful: '有用', neutral: '没帮助', harmful: '有害' };
export function PracticeFeedback({
  workId,
  attempt,
  tools,
  disabled,
  canRate,
}: {
  workId: string;
  attempt: WorkAttempt;
  tools: PracticeTools;
  disabled: boolean;
  canRate: boolean;
}) {
  const [pending, setPending] = useState(false);
  const [error, fail] = useState('');
  const { practice, rating } = attempt;
  if (!practice) return null;
  async function rate(value: PracticeRating) {
    if (disabled || pending || !canRate) return;
    setPending(true);
    fail('');
    try {
      await tools.request(workId, { action: 'rate', runId: attempt.id, rating: value });
      tools.refresh();
    } catch {
      fail('评价未保存，请稍后重试。');
    } finally {
      setPending(false);
    }
  }
  return (
    <section className="practice-tools practice-open">
      <strong>本次引用的做法</strong>
      <p>{practice.text}</p>
      <small>{source(practice)}</small>
      {practice.mode === 'demo' && <p>演示只记录引用，不代表做法有效。</p>}
      {canRate ? (
        <>
          <div className="practice-bar">
            {(Object.keys(ratings) as PracticeRating[]).map((value) => (
              <button
                key={value}
                type="button"
                className="button button-quiet"
                aria-pressed={rating === value}
                disabled={disabled || pending}
                onClick={() => rate(value)}
              >
                {ratings[value]}
              </button>
            ))}
          </div>
          <p>评价不改变验收决定。选择「有害」将停用这条做法。</p>
        </>
      ) : (
        rating && <p>评价 · {ratings[rating]}</p>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
