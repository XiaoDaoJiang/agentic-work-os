import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { lstat, opendir, realpath } from 'node:fs/promises';
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { ApiError, type DirectoryListing } from './contracts.js';

function absolute(path: unknown): path is string {
  return (
    typeof path === 'string' &&
    path.length <= 2048 &&
    !/[\0\r\n]/.test(path) &&
    (process.platform === 'win32'
      ? /^[a-z]:[\\/]/i.test(path) && !path.slice(2).includes(':')
      : isAbsolute(path))
  );
}

export function workspaceRoots() {
  const roots = process.env.WORKOS_WORKSPACE_ROOTS?.split(delimiter) ?? [realpathSync(process.cwd())];
  if (!roots.every(absolute)) throw new Error('请为工作区指定本机绝对目录。');
  return roots.map((path) => resolve(path));
}

export function workspaceRootsId(roots: string[]) {
  return createHash('sha256').update(JSON.stringify(roots)).digest('hex');
}

function contains(root: string, path: string) {
  const part = relative(root, path);
  return part !== '..' && !part.startsWith('..' + sep) && !isAbsolute(part);
}

const denied = () =>
  new ApiError(
    403,
    'DIRECTORY_DENIED',
    '请在已开放的工作区内选择非隐藏目录，或启动时用 --root 指定其他目录。',
  );
const unavailable = () => new ApiError(400, 'DIRECTORY_UNAVAILABLE', '目录不可访问，请检查路径和读取权限。');

export class WorkspaceDirectories {
  constructor(
    private roots: string[],
    private dataDir: string,
  ) {}

  async check(path: string) {
    if (!absolute(path)) throw new ApiError(400, 'INVALID_INPUT', '请填写本机绝对目录。');
    const target = resolve(path);
    const root = this.roots.find((base) => contains(base, target));
    if (
      !root ||
      contains(this.dataDir, target) ||
      target.split(sep).some((part) => ['.git', '.workos'].includes(part.toLowerCase()))
    )
      throw denied();
    try {
      if (relative(await realpath(root), root)) throw denied();
      let current = root;
      for (const part of relative(root, target).split(sep).filter(Boolean)) {
        if (part.startsWith('.')) throw denied();
        current = join(current, part);
        if ((await lstat(current)).isSymbolicLink()) throw denied();
      }
      const actual = await realpath(target);
      if (relative(actual, target) || contains(this.dataDir, actual)) throw denied();
      return { path: actual, parent: relative(root, actual) ? dirname(actual) : null };
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw unavailable();
    }
  }

  async browse(body: unknown): Promise<DirectoryListing> {
    if (
      !body ||
      typeof body !== 'object' ||
      Array.isArray(body) ||
      Object.keys(body).some((key) => key !== 'path')
    )
      throw new ApiError(400, 'INVALID_INPUT', '仅接受目录路径。');
    if ('path' in body) return this.list(body.path);
    for (const [index, root] of this.roots.entries()) {
      try {
        return await this.list(root);
      } catch (error) {
        if (!(error instanceof ApiError) || index === this.roots.length - 1) throw error;
      }
    }
    throw unavailable();
  }

  private async list(requested: unknown): Promise<DirectoryListing> {
    if (typeof requested !== 'string') throw new ApiError(400, 'INVALID_INPUT', '请填写本机绝对目录。');
    const { path, parent } = await this.check(requested);
    const entries: DirectoryListing['entries'] = [];
    let limited = false;
    try {
      let seen = 0;
      for await (const item of await opendir(path)) {
        if (++seen > 5000 || entries.length >= 1000) {
          limited = true;
          break;
        }
        if (!item.isDirectory() || item.isSymbolicLink() || item.name.startsWith('.')) continue;
        const child = join(path, item.name);
        if (absolute(child) && !contains(this.dataDir, child)) entries.push({ name: item.name, path: child });
      }
    } catch {
      throw unavailable();
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
    return { roots: this.roots, path, parent, entries, limited };
  }
}
