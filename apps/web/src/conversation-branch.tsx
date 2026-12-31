import React from 'react';
import type { Conversation } from '../../server/src/work-contract';
import { post } from './studio-request';
import type { Routing } from './conversation-quotes';

export function useBranch(
  chat: Conversation,
  routing: Routing,
  created: (chat: Conversation) => void,
  closed?: () => void,
) {
  const dialog = React.useRef<HTMLDialogElement>(null);
  const [cut, setCut] = React.useState(0);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState('');
  const from = chat.branchFrom;
  const source = from && routing.chats.find((c) => c.id === from.id);
  async function confirm() {
    setPending(true);
    try {
      const branch = await post<Conversation>('/api/conversations', {
        action: 'branch',
        id: chat.id,
        turnId: chat.turns[cut - 1]!.id,
        revision: chat.revision,
      });
      dialog.current?.close();
      created(branch);
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setPending(false);
    }
  }
  return {
    start: (round: number) => {
      setCut(round);
      setError('');
      dialog.current?.showModal();
    },
    origin:
      from &&
      (source && source.turns[from.round - 1]?.id === from.turnId ? (
        <button
          onClick={() =>
            routing.transfer({
              target: from.id,
              locate: () => document.getElementById('turn-' + from.turnId)?.focus(),
            })
          }
        >
          回到原对话第 {from.round} 轮
        </button>
      ) : (
        <small>原对话第 {from.round} 轮不可用</small>
      )),
    preview: (
      <dialog
        ref={dialog}
        aria-label="分支预览"
        onCancel={(e) => {
          if (pending) e.preventDefault();
        }}
        onClose={(event) => {
          if (event.currentTarget.open) return;
          setCut(0);
          closed?.();
        }}
      >
        <h3>截至第 {cut} 轮</h3>
        <p>仅带入以下对话和成果，不带草稿和引用，不回退文件、不复制目录、不继承执行授权。</p>
        {cut > 0 &&
          chat.turns.slice(0, cut).map((turn, i) => (
            <div key={turn.id}>
              <strong>
                第 {i + 1} 轮{turn.interrupted && ' · 已中断'}
              </strong>
              <p>{turn.text}</p>
              <p>{turn.reply}</p>
              {turn.additionalReplies?.map((text, j) => (
                <p key={j}>{text}</p>
              ))}
              {turn.previews?.map((file) => (
                <p key={file.id}>
                  成果 · {file.name}（{file.mimeType}）
                </p>
              ))}
            </div>
          ))}
        {error && <p role="alert">{error}</p>}
        <button disabled={pending} onClick={() => dialog.current?.close()}>
          取消
        </button>
        <button disabled={pending} onClick={confirm}>
          创建分支
        </button>
      </dialog>
    ),
  };
}
