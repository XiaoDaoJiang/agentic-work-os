import { useEffect, useRef, useState, type DragEvent } from 'react';
import {
  materialExtensions,
  maxMaterialBytes,
  maxMaterialCount,
  validMaterialName,
  type WorkMode,
  type WorkResult,
} from '../../server/src/work-contract';

export type Material = { name: string; mimeType: string; size: number; key: string };
export type MaterialDraft = { files: Material[]; select: (files: Material[]) => void };

const contents = new Map<string, string>();
const byName = (name: string) => name.normalize().toLowerCase();

export function validMaterials(value: unknown): value is Material[] {
  return (
    Array.isArray(value) &&
    value.every(
      (file) =>
        file &&
        typeof file.name === 'string' &&
        typeof file.mimeType === 'string' &&
        typeof file.key === 'string' &&
        Number.isSafeInteger(file.size),
    )
  );
}

export function forgetUnused(files: Material[]) {
  const used = new Set(files.map((file) => file.key));
  for (const key of contents.keys()) if (!used.has(key)) contents.delete(key);
}

export function missingMaterials(files?: Material[]) {
  return files?.some((file) => !contents.has(file.key));
}

export function materialPayload(files?: Material[]) {
  if (!files?.length) return undefined;
  return files.map(({ name, mimeType, key }) => {
    const base64 = contents.get(key);
    if (base64 === undefined) throw new Error('请重新选择原材料，或移除后再提交。');
    return { name, mimeType, base64 };
  });
}

function fileProblem(selected: Material[], incoming: File[]) {
  const names = new Set(selected.map((file) => byName(file.name)));
  if (selected.length + incoming.length > maxMaterialCount) return '每次最多 8 份材料。';
  let total = selected.reduce((sum, file) => sum + file.size, 0);
  for (const file of incoming) {
    if (!validMaterialName(file.name)) return '不支持此文件名或格式，请选用文档、表格或图片。';
    if (names.has(byName(file.name))) return '存在同名材料，请先移除旧文件或改名。';
    names.add(byName(file.name));
    total += file.size;
  }
  if (total > maxMaterialBytes) return '材料总大小超出 8 MiB，请减少文件。';
}

async function readMaterial(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const key = file.name + ':' + btoa(String.fromCharCode(...digest));
  // Use the browser's native encoder instead of spreading each chunk into JS arguments.
  const native = bytes as Uint8Array & { toBase64?: () => string };
  const base64 = native.toBase64
    ? native.toBase64()
    : await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const url = String(reader.result);
          resolve(url.slice(url.indexOf(',') + 1));
        };
        reader.onerror = () => reject(reader.error);
        reader.onabort = () => reject(new Error('读取中止'));
        reader.readAsDataURL(new Blob([bytes]));
      });
  return {
    material: { name: file.name, mimeType: file.type || 'application/octet-stream', size: bytes.length, key },
    base64,
  };
}

export async function reuseFile(files: Material[], output: WorkResult['outputs'][number]) {
  const leaf = output.name.split(/[\\/]/).pop() || '成果';
  const name = !validMaterialName(leaf) && output.mimeType.startsWith('text/') ? leaf + '.txt' : leaf;
  const file = new File([Uint8Array.from(atob(output.base64), (c) => c.charCodeAt(0))], name, {
    type: output.mimeType,
  });
  const problem = fileProblem(files, [file]);
  if (problem) throw new Error('未添加到新工作。' + problem);
  const { material, base64 } = await readMaterial(file);
  contents.set(material.key, base64);
  return material;
}

export function useMaterials({ files, select }: MaterialDraft, mode: WorkMode, disabled: boolean) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const missing = missingMaterials(files);
  const demo = mode === 'demo' && files.length > 0;
  const incomplete = !!error || reading || missing;
  const blocked = incomplete || demo;
  const live = useRef(true);
  useEffect(
    () => () => {
      live.current = false;
    },
    [],
  );

  async function add(list: FileList) {
    if (disabled || reading || !list.length) return;
    const incoming = Array.from(list);
    const existing = files.filter(
      (file) => contents.has(file.key) || !incoming.some((f) => byName(f.name) === byName(file.name)),
    );
    const problem = fileProblem(existing, incoming);
    setError(problem ?? '');
    if (problem) return;
    setReading(true);
    try {
      const loaded = await Promise.all(incoming.map(readMaterial));
      if (!live.current) return;
      for (const { material, base64 } of loaded) contents.set(material.key, base64);
      const next = files.map(
        (file) => loaded.find((f) => byName(f.material.name) === byName(file.name))?.material ?? file,
      );
      for (const { material } of loaded) if (!next.includes(material)) next.push(material);
      select(next);
    } catch {
      setError('材料读取失败，请重新选择。');
    } finally {
      setReading(false);
    }
  }

  const drag = {
    onDragOver: (event: DragEvent) => {
      if (event.dataTransfer.types.includes('Files')) event.preventDefault();
    },
    onDrop: (event: DragEvent) => {
      if (event.dataTransfer.files.length) {
        event.preventDefault();
        void add(event.dataTransfer.files);
      }
    },
  };
  const picker = (
    <div className="material-picker">
      <input
        hidden
        ref={input}
        type="file"
        multiple
        disabled={disabled || reading}
        accept={materialExtensions.map((ext) => '.' + ext).join(',')}
        onChange={(event) => {
          if (event.target.files) void add(event.target.files);
          event.target.value = '';
        }}
      />
      <button
        type="button"
        className="plain-link"
        disabled={disabled || reading}
        title="选择或拖入文档、表格、图片。最多 8 份，共 8 MiB。"
        onClick={() => input.current?.click()}
      >
        添加材料
      </button>
      {files.length > 0 && (
        <div className="material-list">
          {files.map((file) => (
            <button
              key={file.name}
              className="material-item"
              type="button"
              aria-label={'移除 ' + file.name}
              disabled={disabled || reading}
              onClick={() => {
                select(files.filter((f) => f !== file));
                setError('');
              }}
            >
              {file.name}
              {!contents.has(file.key) && '（待重选）'} ×
            </button>
          ))}
        </div>
      )}
      <span className="material-status" role="status">
        {reading
          ? '正在读取材料…'
          : missing
            ? '请重新选择待重选的文件，或移除后再提交。'
            : demo
              ? '演示不读取材料，执行请选本机 Codex。'
              : files.length
                ? '本次提交会把这些材料交给本机 Codex。刷新后需重新选择。'
                : ''}
      </span>
      {error && (
        <span role="alert">
          {error}{' '}
          <button type="button" className="plain-link" onClick={() => setError('')}>
            取消添加
          </button>
        </span>
      )}
    </div>
  );
  return { drag, picker, blocked, incomplete };
}
