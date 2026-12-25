import { useState } from 'react';
import type { ReactNode } from 'react';
import type { WorkResult } from '../../server/src/work-contract';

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

export type DownloadChoice = { kind: 'summary' | 'all' | 'copy' } | { kind: 'file'; name: string };
type Output = WorkResult['outputs'][number];

function bytes(base64: string) {
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
}

export async function saveResult(result: WorkResult, choice: DownloadChoice) {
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
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 15_000);
}

function FilePreview({ file }: { file: Output }) {
  const [failed, setFailed] = useState(false);
  const mime = (file.mimeType.split(';')[0] ?? '').trim().toLowerCase();
  if (!failed && imageTypes.has(mime)) {
    return (
      <img
        className="image-preview"
        src={`data:${mime};base64,${file.base64}`}
        alt={file.name}
        onError={() => setFailed(true)}
      />
    );
  }
  if (mime.startsWith('text/') || textExtension.test(file.name)) {
    if (file.base64.length > 400_000) return <p className="preview-message">文件较大，下载后查看全文。</p>;
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes(file.base64));
    } catch {
      return <p className="preview-message">无法读取文本，下载后可以在本地打开。</p>;
    }
    return /\.(md|markdown)$/i.test(file.name) || mime === 'text/markdown' ? (
      <RichText text={text} />
    ) : (
      <pre className="code-preview">
        <code>{text}</code>
      </pre>
    );
  }
  return <p className="preview-message">此文件可以下载后在本地打开。</p>;
}

export function ResultContent({ result, preferSummary }: { result: WorkResult; preferSummary: boolean }) {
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
      <div className="result-body">
        {file ? (
          <FilePreview key={file.name} file={file} />
        ) : result.summary.trim() ? (
          <RichText text={result.summary} />
        ) : (
          <p className="preview-message">请打开上方文件查看成果。</p>
        )}
      </div>
    </>
  );
}
