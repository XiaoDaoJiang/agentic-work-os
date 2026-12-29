import { useId, useRef, useState } from 'react';
import type { WorkInteraction, WorkInteractionsView, WorkReply } from '../../server/src/work-contract';
import './studio-interactions.css';

export type Respond = (reply: WorkReply) => Promise<void>;

function RequestForm({
  request,
  runId,
  disabled,
  respond,
}: {
  request: WorkInteraction;
  runId: string;
  disabled: boolean;
  respond: Respond;
}) {
  const uid = useId();
  const [answers, setAnswers] = useState<string[]>([]);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const permission = request.kind === 'permission';
  const ready = permission || request.questions.every((_, i) => answers[i]?.trim());
  const waiting = request.state === 'pending' && !sent;
  const title = permission ? '操作许可' : '补充信息';
  async function submit() {
    if (!waiting || !ready || disabled) return;
    setSent(true);
    setError('');
    try {
      const target = { id: request.id, runId };
      await respond(permission ? { ...target, decision: 'decline' } : { ...target, answers });
      setAnswers([]);
    } catch {
      setError('未确认送达。请检查连接，并核对此请求后再试。');
      setSent(false);
    }
  }
  function update(i: number, text: string) {
    const next = answers.slice();
    next[i] = text;
    setAnswers(next);
  }
  return (
    <form
      aria-label={title}
      className="agent-prompt"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="agent-prompt-title">
        <strong>{title}</strong>
        {waiting ? (
          <span>{request.blocking ? '正在等待你处理' : '无需等待此答复'}</span>
        ) : (
          <span role="status">
            {request.state === 'confirmed'
              ? permission
                ? '已确认拒绝'
                : '已收到答复'
              : request.state === 'expired'
                ? '请求已失效'
                : '已提交，等待执行端确认'}
          </span>
        )}
      </div>
      {waiting && (
        <>
          {permission ? (
            <p>
              执行端请求{request.operation === 'file' ? '更改文件' : '执行命令'}
              。本次不能扩大权限，拒绝请求不会退回成果。
            </p>
          ) : (
            request.questions.map((q, i) => {
              const id = uid + '-' + i,
                options = q.options.map((item, j) => (
                  <option key={j} value={item}>
                    {item}
                  </option>
                ));
              return (
                <div key={id}>
                  <label htmlFor={id}>{q.text}</label>
                  {q.allowText ? (
                    <>
                      <input
                        id={id}
                        autoComplete="off"
                        disabled={disabled}
                        value={answers[i] ?? ''}
                        onChange={(e) => update(i, e.target.value)}
                        list={options.length ? id + '-choices' : undefined}
                      />
                      {options.length > 0 && <datalist id={id + '-choices'}>{options}</datalist>}
                    </>
                  ) : (
                    <select
                      id={id}
                      value={answers[i] ?? ''}
                      disabled={disabled}
                      onChange={(e) => update(i, e.target.value)}
                    >
                      <option value="" disabled>
                        请选择
                      </option>
                      {options}
                    </select>
                  )}
                </div>
              );
            })
          )}
          {error && <p role="alert">{error}</p>}
          <button
            type="submit"
            className={permission ? 'button button-secondary' : 'button button-primary'}
            disabled={disabled || !ready}
          >
            {permission ? '拒绝这次请求' : '发送答复'}
          </button>
        </>
      )}
    </form>
  );
}

export function InteractionPanel({
  view,
  runId,
  respond,
  disabled,
  onLastSubmit,
}: {
  view: WorkInteractionsView;
  runId: string;
  respond: Respond;
  disabled: boolean;
  onLastSubmit?: () => void;
}) {
  return (
    <section
      aria-label="本次互动"
      className="agent-requests"
      onSubmit={({ target, currentTarget }) => {
        if (!(target instanceof HTMLFormElement) || !target.contains(document.activeElement)) return;
        const next = currentTarget.querySelector<HTMLElement>(
          'form:not(:focus-within) :is(input, select, button):enabled',
        );
        if (next) next.focus();
        else if (onLastSubmit) onLastSubmit();
        else currentTarget.querySelector('summary')?.focus();
      }}
    >
      {view.requests.map((item) => (
        <RequestForm
          key={item.id}
          request={item}
          runId={runId}
          disabled={disabled || (item.kind === 'question' && !view.capabilities.ask)}
          respond={respond}
        />
      ))}
      <details className="request-panel">
        <summary>本次执行范围</summary>
        <p>
          只有独立副本可写，不能联网。自动审核和完整访问不可用。
          {view.capabilities.ask ? '可回答执行端发来的提问。' : '当前无法接收提问。'}补充草稿留给下一版。
        </p>
      </details>
    </section>
  );
}

const example: WorkInteractionsView = {
  capabilities: {
    access: 'workspace-write',
    network: false,
    approval: 'never',
    reviewer: 'none',
    ask: true,
    steer: false,
  },
  requests: [
    {
      id: 'venue',
      kind: 'question',
      state: 'pending',
      blocking: true,
      questions: [{ text: '雨天去哪里？', options: ['一楼活动室', '改期再办'], allowText: false }],
    },
    { id: 'file', kind: 'permission', state: 'pending', blocking: true, operation: 'file' },
  ],
};

export function TryQuestions() {
  const [sample, setSample] = useState<WorkInteractionsView>();
  const button = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  function toggle() {
    setSample(sample ? undefined : example);
    requestAnimationFrame(() => {
      (sample ? button : close).current?.focus();
    });
  }
  const finished = sample?.requests.every((q) => q.state === 'confirmed');
  return sample ? (
    <section
      className="try-questions"
      aria-label="提问演示"
      onKeyDown={(e) => {
        if (e.key === 'Escape') toggle();
      }}
    >
      <div className="agent-prompt-title">
        <strong>提问演示 · 不调用模型，不修改文件</strong>
        <button ref={close} type="button" className="plain-link" onClick={toggle}>
          关闭演示
        </button>
      </div>
      <InteractionPanel
        view={sample}
        runId="demo"
        disabled={false}
        onLastSubmit={() => close.current?.focus()}
        respond={async (reply) => {
          setSample({
            ...sample,
            requests: sample.requests.map((q) => (q.id === reply.id ? { ...q, state: 'confirmed' } : q)),
          });
        }}
      />
      {finished && <p role="status">演示结束。答复提供信息，拒绝只针对这次操作，二者都不代表验收。</p>}
    </section>
  ) : (
    <button type="button" ref={button} className="plain-link try-questions" onClick={toggle}>
      试用提问
    </button>
  );
}
