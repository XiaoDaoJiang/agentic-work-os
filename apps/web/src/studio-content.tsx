import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { WorkAttempt, WorkResult } from '../../server/src/work-contract';

const imageTypes = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/svg+xml',
  'image/avif',
]);
const textExtension =
  /\.(md|markdown|txt|csv|tsv|log|html?|css|js|mjs|ts|tsx|json|ya?ml|xml|toml|ini|py|java|sql|sh|ps1|vue|rs|go|rb|c|cpp|h)$/i;
const inlinePattern =
  /(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\n]+\*|(?<!!)\[[^[\]\n]+\]\(https?:\/\/[^\s()]+\))/g;

function inline(text: string): ReactNode {
  return text.split(inlinePattern).map((part, index) => {
    if (index % 2 === 0) return part;
    if (part.startsWith('`')) return <code key={index}>{part.slice(1, -1)}</code>;
    if (part.startsWith('**') || part.startsWith('__'))
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    if (part.startsWith('*')) return <em key={index}>{part.slice(1, -1)}</em>;
    const end = part.indexOf('](');
    return (
      <a key={index} href={part.slice(end + 2, -1)} target="_blank" rel="noreferrer">
        {part.slice(1, end)}
      </a>
    );
  });
}

const headingPattern = /^(#{1,6})\s+(.+)$/;
const listPattern = /^(?:\s*([-*+])\s+|\s*(\d+)\.\s+)(.*)$/;
const fencePattern = /^ {0,3}(`{3,}|~{3,})\s*([\w+-]*)/;
const dividerPattern = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const tableSeparator = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/;

function tableCells(line: string) {
  return line
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((cell) => cell.trim());
}

function isTable(lines: string[], index: number) {
  return (lines[index] ?? '').includes('|') && tableSeparator.test(lines[index + 1] ?? '');
}

function RichText({ text }: { text: string }) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let index = 0;
  while (index < lines.length) {
    const key = index;
    const line = lines[index++] ?? '';
    if (!line.trim()) continue;
    const fence = fencePattern.exec(line);
    const heading = headingPattern.exec(line);
    const list = listPattern.exec(line);
    if (fence) {
      const code: string[] = [];
      while (index < lines.length && !lines[index]?.trimStart().startsWith(fence[1] ?? '')) {
        code.push(lines[index++] ?? '');
      }
      index++;
      blocks.push(
        <pre key={key} className="code-preview">
          {fence[2] && <span className="code-language">{fence[2]}</span>}
          <code>{code.join('\n')}</code>
        </pre>,
      );
    } else if (heading) {
      const Heading = heading[1]?.length === 1 ? 'h3' : 'h4';
      blocks.push(<Heading key={key}>{inline(heading[2] ?? '')}</Heading>);
    } else if (dividerPattern.test(line)) {
      blocks.push(<hr key={key} />);
    } else if (isTable(lines, key)) {
      index++;
      const rows: string[][] = [];
      while (index < lines.length && lines[index]?.includes('|') && lines[index]?.trim())
        rows.push(tableCells(lines[index++] ?? ''));
      blocks.push(
        <div className="table-scroll" key={key}>
          <table>
            <thead>
              <tr>
                {tableCells(line).map((cell, i) => (
                  <th key={i} scope="col">
                    {inline(cell)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i}>
                  {row.map((cell, k) => (
                    <td key={k}>{inline(cell)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
    } else if (list) {
      const List = list[2] ? 'ol' : 'ul';
      const items = [list[3] ?? ''];
      while (index < lines.length) {
        const next = listPattern.exec(lines[index] ?? '');
        if (!next || Boolean(next[2]) !== Boolean(list[2])) break;
        items.push(next[3] ?? '');
        index++;
      }
      blocks.push(
        <List key={key}>
          {items.map((item, i) => (
            <li key={i}>{inline(item)}</li>
          ))}
        </List>,
      );
    } else if (line.startsWith('>')) {
      const quote = [line.replace(/^>\s?/, '')];
      while (lines[index]?.startsWith('>')) quote.push((lines[index++] ?? '').replace(/^>\s?/, ''));
      blocks.push(<blockquote key={key}>{inline(quote.join('\n'))}</blockquote>);
    } else {
      const paragraph = [line];
      while (index < lines.length) {
        const next = lines[index] ?? '';
        if (
          !next.trim() ||
          headingPattern.test(next) ||
          listPattern.test(next) ||
          fencePattern.test(next) ||
          dividerPattern.test(next) ||
          next.startsWith('>') ||
          isTable(lines, index)
        )
          break;
        paragraph.push(next);
        index++;
      }
      blocks.push(<p key={key}>{inline(paragraph.join('\n'))}</p>);
    }
  }
  return <div className="rich-text">{blocks}</div>;
}

export type DownloadChoice =
  | { kind: 'summary' | 'all' | 'copy' }
  | { kind: 'file'; name: string }
  | { kind: 'reuse'; name?: string };
type Output = WorkResult['outputs'][number];

function bytes(base64: string) {
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
}

export async function saveResult(result: WorkResult, choice: Exclude<DownloadChoice, { kind: 'reuse' }>) {
  if (choice.kind === 'copy') {
    try {
      await navigator.clipboard.writeText(result.summary);
    } catch {
      throw new Error('浏览器无法复制正文，请选择文字复制或下载总结。');
    }
    return;
  }
  let file: Blob;
  let name: string;
  if (choice.kind === 'file') {
    const output = result.outputs.find((item) => item.name === choice.name);
    if (!output) throw new Error('这份文件已无法下载。');
    file = new Blob([bytes(output.base64)], { type: 'application/octet-stream' });
    name = output.name.split(/[\\/]/).pop() || '成果文件';
  } else if (choice.kind === 'summary') {
    file = new Blob([result.summary], { type: 'text/markdown;charset=utf-8' });
    name = '成果总结.md';
  } else {
    file = new Blob([JSON.stringify(result, null, 2)], { type: 'application/json;charset=utf-8' });
    name = '完整结果.json';
  }
  downloadBlob(file, name);
}

export function downloadBlob(file: Blob, name: string) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 15_000);
}

function ImagePreview({ file, mime }: { file: Output; mime: string }) {
  const [failed, setFailed] = useState(false);
  if (!failed) {
    return (
      <img
        className="image-preview"
        src={`data:${mime};base64,${file.base64}`}
        alt={file.name}
        onError={() => setFailed(true)}
      />
    );
  }
  return <p className="preview-message">无法预览图片，下载后可以在本地打开。</p>;
}

function preview(result: WorkResult, file: Output | undefined) {
  if (!file)
    return result.summary.trim()
      ? { text: <RichText text={result.summary} /> }
      : { message: '请打开上方文件查看成果。' };
  const mime = (file.mimeType.split(';')[0] ?? '').trim().toLowerCase();
  if (imageTypes.has(mime)) return { image: <ImagePreview file={file} mime={mime} /> };
  if (mime.startsWith('text/') || textExtension.test(file.name)) {
    if (file.base64.length > 400_000) return { message: '文件较大，下载后查看全文。' };
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes(file.base64));
    } catch {
      return { message: '无法读取文本，下载后可以在本地打开。' };
    }
    return {
      text:
        /\.(md|markdown)$/i.test(file.name) || mime === 'text/markdown' ? (
          <RichText text={text} />
        ) : (
          <pre className="code-preview">
            <code>{text}</code>
          </pre>
        ),
    };
  }
  return { message: '此文件可以下载后在本地打开。' };
}

type Passage = { excerpt: string; position: string };
export type ResultReference =
  | { name: string; excerpt?: never; position?: never }
  | (Passage & { name?: string });
type Quote = (source: ResultReference) => void;

function selectedPassage(body: HTMLElement | null): Passage | undefined {
  const selection = document.getSelection();
  if (!body || !selection?.rangeCount || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  if (!body.contains(range.commonAncestorContainer)) return;
  const excerpt = selection.toString();
  if (!excerpt.trim()) return;
  const before = document.createRange();
  before.selectNodeContents(body);
  before.setEnd(range.startContainer, range.startOffset);
  const offset = Array.from(before.toString()).length;
  const end = offset + Array.from(range.toString()).length;
  return { excerpt, position: `显示文本第 ${offset + 1} 至 ${end} 字` };
}

function Preview({
  result,
  file,
  onQuote,
  busy,
}: {
  result: WorkResult;
  file?: Output;
  onQuote?: Quote;
  busy: boolean;
}) {
  const body = useRef<HTMLDivElement>(null);
  const [passage, setPassage] = useState<Passage>();
  const content = useMemo(() => preview(result, file), [result, file]);
  const selectable = !!content.text && !!onQuote;
  useEffect(() => {
    if (!selectable) return;
    function readSelection() {
      setPassage(selectedPassage(body.current));
    }
    document.addEventListener('selectionchange', readSelection);
    return () => document.removeEventListener('selectionchange', readSelection);
  }, [selectable]);

  return (
    <>
      <div
        ref={body}
        className="result-body"
        tabIndex={selectable ? 0 : undefined}
        aria-keyshortcuts={selectable ? 'Control+A Meta+A' : undefined}
        onKeyDown={(event) => {
          if (
            selectable &&
            event.target === event.currentTarget &&
            (event.ctrlKey || event.metaKey) &&
            event.key.toLowerCase() === 'a'
          ) {
            event.preventDefault();
            document.getSelection()?.selectAllChildren(event.currentTarget);
          }
        }}
      >
        {content.text ?? content.image ?? <p className="preview-message">{content.message}</p>}
      </div>
      {onQuote && (selectable || file) && (
        <div
          className={passage ? 'quote-actions selected' : 'quote-actions'}
          role="group"
          aria-label="引用到修改要求"
        >
          {selectable && (
            <button
              type="button"
              className="button button-quiet"
              disabled={busy || !passage}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => passage && onQuote({ name: file?.name, ...passage })}
            >
              引用选段
            </button>
          )}
          {file && (
            <button
              type="button"
              className="button button-quiet"
              disabled={busy}
              title={'将文件名添加到修改要求 · ' + file.name}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onQuote({ name: file.name })}
            >
              引用文件
            </button>
          )}
          <span>
            {passage
              ? passage.position + '「' + passage.excerpt + '」'
              : selectable
                ? '选中文字后，可引用到修改要求'
                : '将文件名添加到修改要求'}
          </span>
        </div>
      )}
    </>
  );
}

export function ResultContent({
  result,
  preferSummary,
  onQuote,
  onReuse,
  busy,
}: {
  result: WorkResult;
  preferSummary: boolean;
  onQuote?: Quote;
  onReuse?: (name?: string) => void;
  busy: boolean;
}) {
  const [index, setIndex] = useState(() =>
    preferSummary ? -1 : result.outputs.findIndex((output) => imageTypes.has(output.mimeType)),
  );
  const file = result.outputs[index];
  return (
    <>
      {result.outputs.length > 0 && (
        <div className="file-tabs" role="group" aria-label="成果文件">
          <button type="button" aria-pressed={index < 0} onClick={() => setIndex(-1)}>
            总结
          </button>
          {result.outputs.map((output, i) => (
            <button
              key={output.name}
              type="button"
              aria-pressed={i === index}
              title={output.name}
              onClick={() => setIndex(i)}
            >
              {output.name}
            </button>
          ))}
        </div>
      )}
      <Preview
        key={`${onQuote ? 'edit' : 'read'}-${file?.name ?? ''}`}
        file={file}
        result={result}
        onQuote={onQuote}
        busy={busy}
      />
      {onReuse && (file || result.summary.trim()) && (
        <div className="quote-actions">
          <button
            type="button"
            className="button button-quiet"
            disabled={busy}
            onClick={() => onReuse(file?.name)}
          >
            引用到新工作
          </button>
          <span>{file ? '将此文件添加到新草稿' : '将这版文字作为新工作的材料'}，不会自动发送</span>
        </div>
      )}
    </>
  );
}

function fileChanges(before: WorkResult, after: WorkResult) {
  const previous = new Map(before.outputs.map((file) => [file.name, file]));
  const current = new Set(after.outputs.map((file) => file.name));
  const added = after.outputs.filter((file) => !previous.has(file.name));
  const modified = after.outputs.filter((file) => {
    const old = previous.get(file.name);
    return old && (old.base64 !== file.base64 || old.mimeType !== file.mimeType);
  });
  const removed = before.outputs.filter((file) => !current.has(file.name));
  return [
    ...added.map((file) => ({ name: file.name, change: '新增' })),
    ...modified.map((file) => ({ name: file.name, change: '修改' })),
    ...removed.map((file) => ({ name: file.name, change: '移除' })),
  ];
}

function changedLines(before: string, after: string) {
  const oldLines = before.replace(/\r\n?/g, '\n').split('\n');
  const newLines = after.replace(/\r\n?/g, '\n').split('\n');
  let start = 0;
  let oldEnd = oldLines.length;
  let newEnd = newLines.length;
  while (start < oldEnd && start < newEnd && oldLines[start] === newLines[start]) start++;
  if (start === oldEnd && start === newEnd) return;
  while (oldEnd > start && newEnd > start && oldLines[oldEnd - 1] === newLines[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }
  return [oldLines.slice(start, oldEnd).join('\n'), newLines.slice(start, newEnd).join('\n')];
}

export function ResultComparison({
  previous,
  current,
}: {
  previous: { attempt: WorkAttempt; version: number; label: string; result: WorkResult | null };
  current: { attempt: WorkAttempt; version: number; label: string; result: WorkResult };
}) {
  const snippets = previous.result
    ? changedLines(previous.result.summary, current.result.summary)
    : undefined;
  const files = previous.result ? fileChanges(previous.result, current.result) : [];
  return (
    <>
      {previous.result && (
        <div className="comparison-changes">
          <p>{snippets ? '正文有变化' : '正文相同'}</p>
          {files.length > 0 ? (
            <ul aria-label="文件变化">
              {files.map(({ name, change }) => (
                <li key={name}>
                  <strong>{change}</strong>
                  <span>{name}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p>{current.result.outputs.length ? '文件相同' : '两版都没有文件'}</p>
          )}
        </div>
      )}
      <div className="comparison-columns">
        {[previous, current].map(({ attempt, version, label }, index) => (
          <div className="comparison-version" key={attempt.id}>
            <h3>
              第 {version} 次 · {label}
            </h3>
            <p className="comparison-label">本次要求</p>
            <p className="comparison-text">{attempt.instruction}</p>
            {snippets && (
              <>
                <p className="comparison-label">正文片段</p>
                <RichText text={snippets[index]?.trim() || '本版没有对应片段。'} />
              </>
            )}
          </div>
        ))}
      </div>
      {!previous.result && (
        <p className="comparison-message" role="status">
          {previous.label}没有可读成果，可以查看它的要求。
        </p>
      )}
    </>
  );
}
