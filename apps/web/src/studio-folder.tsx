import type { DirectoryListing, TaskInput } from '../../server/src/contracts';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { post } from './studio-request';

interface FolderProps {
  path?: string;
  disabled?: boolean;
  icon?: ReactNode;
  onChoose: (path: string) => void;
}

function folderName(path: string) {
  return path.split(/[\\/]/).filter(Boolean).at(-1) || path;
}

export function FolderButton(props: FolderProps) {
  const { path, disabled, icon } = props;
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="plain-link folder-action"
        title={path}
        aria-label={path ? '更换工作目录' : '添加工作目录'}
        aria-haspopup="dialog"
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        {icon}
        <span>{path ? folderName(path) : '选择工作目录'}</span>
      </button>
      {open && createPortal(<FolderDialog {...props} onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

function FolderDialog({ path, disabled, icon, onChoose, onClose }: FolderProps & { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [address, setAddress] = useState(path ?? '');
  const [target, setTarget] = useState({ path });
  const [result, setResult] = useState<DirectoryListing | Error | null>(null);
  const listing = result instanceof Error ? null : result;

  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    post<DirectoryListing>('/api/work-directory', target, signal)
      .then((directory) => {
        if (signal.aborted) return;
        setResult(directory);
        setAddress(directory.path);
      })
      .catch((err) => {
        if (!signal.aborted) setResult(err instanceof Error ? err : new Error('无法打开目录，请重试。'));
      });
    return () => controller.abort();
  }, [target]);

  function browse(path?: string) {
    setResult(null);
    setAddress(path ?? '');
    setTarget({ path });
    input.current?.focus();
  }

  return (
    <dialog
      className="folder-dialog"
      ref={dialog}
      aria-label="选择工作目录"
      onClose={onClose}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <header>
        <h2>选择工作目录</h2>
        {listing && listing.roots.length > 1 && (
          <select aria-label="切换根目录" value="" onChange={(event) => browse(event.target.value)}>
            <option value="" disabled>
              切换根目录
            </option>
            {listing.roots.map((root) => (
              <option key={root}>{root}</option>
            ))}
          </select>
        )}
      </header>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (result && address.trim()) browse(address);
        }}
      >
        <button
          type="button"
          className="button button-secondary"
          disabled={!listing?.parent}
          onClick={() => listing?.parent && browse(listing.parent)}
        >
          上一级
        </button>
        <input
          ref={input}
          aria-label="目录路径"
          placeholder="粘贴绝对路径"
          autoComplete="off"
          spellCheck={false}
          value={address}
          title={address}
          readOnly={!result}
          onChange={(event) => setAddress(event.target.value)}
        />
        <button type="submit" className="button button-secondary" disabled={!result || !address.trim()}>
          前往
        </button>
      </form>
      <div className="folder-list" aria-busy={!result}>
        {!result && <p role="status">正在读取目录…</p>}
        {result instanceof Error && (
          <div role="alert">
            <p>{result.message}</p>
            <button type="button" className="button button-secondary" onClick={() => browse(target.path)}>
              重试
            </button>
            {target.path && (
              <button type="button" className="button button-quiet" onClick={() => browse()}>
                返回起始目录
              </button>
            )}
          </div>
        )}
        {listing?.limited && <p>仅显示部分目录，可粘贴完整路径前往。</p>}
        {listing?.entries.length === 0 && !listing.limited && <p>没有可浏览的子目录</p>}
        {listing?.entries.map((entry) => (
          <button key={entry.path} type="button" className="folder-entry" onClick={() => browse(entry.path)}>
            {icon}
            <span>{entry.name}</span>
          </button>
        ))}
      </div>
      <footer>
        <span role="status" title={listing?.path}>
          {listing && (address === listing.path ? folderName(listing.path) : '请先前往新路径')}
        </span>
        <button type="button" className="button button-quiet" onClick={() => dialog.current?.close()}>
          取消
        </button>
        <button
          type="button"
          className="button button-primary"
          disabled={disabled || !listing || address !== listing.path}
          onClick={() => {
            if (!listing) return;
            dialog.current?.close();
            onChoose(listing.path);
          }}
        >
          选择当前目录
        </button>
      </footer>
    </dialog>
  );
}

export function WorkspaceSelect({
  value,
  disabled,
  onSelect,
}: {
  value: TaskInput['workspace_mode'];
  disabled: boolean;
  onSelect: (mode: NonNullable<TaskInput['workspace_mode']>) => void;
}) {
  return (
    <select
      aria-label="执行位置"
      value={value ?? ''}
      disabled={disabled}
      onChange={(event) => {
        const next = event.target.value;
        if (next === 'local' || next === 'worktree') onSelect(next);
      }}
    >
      <option disabled value="">
        选择执行位置
      </option>
      <option value="local">Local · 原目录</option>
      <option value="worktree">Worktree · 独立工作树</option>
    </select>
  );
}
