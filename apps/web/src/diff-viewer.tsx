import React, { useId, useMemo, useState } from 'react';

function readFile(text: string) {
  const header = text.split('\n', 1)[0]?.replace(/\r$/, '') ?? '';
  const rename = text.match(/^rename from (.+)\r?\nrename to (.+)$/m);
  const path = rename
    ? `${rename[1]} → ${rename[2]}`
    : (header.match(/^diff --git a\/(.+) b\/\1$/)?.[1] ?? header.replace(/^diff --git /, ''));
  const blocks: { style: string; text: string }[] = [];
  const changes: string[] = [];
  let inHunk = false;
  let added = 0;
  let removed = 0;
  for (const [line] of text.matchAll(/[^\n]*\n|[^\n]+$/g)) {
    let style = '';
    if (line.startsWith('@@ ')) {
      inHunk = true;
      style = 'diff-hunk';
    } else if (!inHunk) {
      if (line.startsWith('GIT binary patch') || line.startsWith('Binary files ')) {
        changes.push('二进制文件，请查看原始记录核对改动。');
        break;
      }
      if (line.startsWith('rename from ')) changes.push('重命名');
      if (line.startsWith('new file mode ')) changes.push('新增文件');
      if (line.startsWith('deleted file mode ')) changes.push('删除文件');
      if (line.startsWith('new mode ')) changes.push('文件权限已更改');
      continue;
    } else if (inHunk && line.startsWith('+')) {
      added++;
      style = 'diff-add';
    } else if (inHunk && line.startsWith('-')) {
      removed++;
      style = 'diff-remove';
    }
    const previous = blocks.at(-1);
    if (previous?.style === style) previous.text += line;
    else blocks.push({ style, text: line });
  }
  if (changes.length) blocks.unshift({ style: 'diff-hunk', text: changes.join(' · ') + '\n' });
  if (!blocks.length) blocks.push({ style: '', text: '文件属性有变化，请查看原始记录。' });
  return { path, blocks, added, removed, inHunk };
}

type DiffProps = { diff: string; label: string; review?: boolean };

export function DiffViewer({ diff, label, review }: DiffProps) {
  const name = useId();
  const [selected, select] = useState(0);
  const [raw, setRaw] = useState(false);
  const files = useMemo(
    () => (diff.startsWith('diff --git ') ? diff.split(/(?=^diff --git )/m).map(readFile) : []),
    [diff],
  );
  const current = files[selected] ?? files[0];
  const grouped = current && !raw;
  if (!diff)
    return (
      <p className="hint" data-testid={review ? 'review-diff' : undefined}>
        没有文件变更
      </p>
    );
  return (
    <section className="diff-viewer" aria-label={label}>
      <div className="section-heading">
        <h4>{label}</h4>
        {current && (
          <button type="button" className="link" onClick={() => setRaw(!raw)}>
            {raw ? '按文件查看' : '查看原始记录'}
          </button>
        )}
      </div>
      <div className={grouped ? 'diff-files' : undefined}>
        {grouped && (
          <fieldset>
            <legend>{files.length} 个文件</legend>
            {files.map((file, index) => (
              <label key={index}>
                <input type="radio" name={name} checked={file === current} onChange={() => select(index)} />
                <code>{file.path}</code>
                {file.inHunk && (
                  <small>
                    <span>+{file.added}</span> <span>−{file.removed}</span>
                  </small>
                )}
              </label>
            ))}
          </fieldset>
        )}
        <pre
          key={grouped ? selected : 'raw'}
          tabIndex={0}
          onFocus={(event) => event.currentTarget.scrollIntoView({ block: 'nearest' })}
          aria-label={grouped ? current.path : '原始改动记录'}
          className="review-diff"
          data-testid={review ? 'review-diff' : undefined}
        >
          {grouped
            ? current.blocks.map(({ text, style }, i) => (
                <span className={style} key={i}>
                  {text}
                </span>
              ))
            : diff}
        </pre>
      </div>
    </section>
  );
}
