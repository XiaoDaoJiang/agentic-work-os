import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, writeFile, rm, lstat } from 'node:fs/promises';

const exec = promisify(execFile);
const limit = 8 * 1024 * 1024;
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const nullPath = process.platform === 'win32' ? 'NUL' : '/dev/null';
const safeEnv = () => ({
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('GIT_'))),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: nullPath,
  GIT_TERMINAL_PROMPT: '0',
  GIT_ATTR_NOSYSTEM: '1',
});
function decode(bytes) {
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}
function checkedPath(value) {
  if (
    !value ||
    value.includes('\\') ||
    [...value].some((char) => char < ' ') ||
    path.posix.isAbsolute(value) ||
    value.split('/').some((x) => x === '..' || x === '.git' || !x)
  )
    throw new Error('unsupported Git path');
  return value;
}
export async function captureWorkspaceVersion({
  workspace,
  baseRevision,
  gitExecutable = 'git',
  trackedPaths = [],
}) {
  if (!workspace || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(baseRevision))
    throw new Error('workspace and full baseRevision required');
  const directory = await mkdtemp(path.join(os.tmpdir(), 'awos-git-index-'));
  const env = { ...safeEnv(), GIT_INDEX_FILE: path.join(directory, 'index') };
  const git = async (args, actualIndex = false, input) => {
    const command = exec(
      gitExecutable,
      [
        '-c',
        'core.hooksPath=' + nullPath,
        '-c',
        'core.fsmonitor=false',
        '-c',
        'core.autocrlf=false',
        '-c',
        'core.attributesFile=' + nullPath,
        ...args,
      ],
      {
        cwd: path.resolve(workspace),
        env: actualIndex ? safeEnv() : env,
        encoding: 'buffer',
        windowsHide: true,
        timeout: 30000,
        maxBuffer: limit + (input === undefined ? 0 : 10000 * 96),
      },
    );
    let inputError;
    if (input !== undefined)
      command.child.stdin
        .on('error', (error) => {
          inputError = error;
        })
        .end(input);
    const { stdout } = await command;
    if (inputError) throw inputError;
    return stdout;
  };
  const text = async (args) => decode(await git(args)).trim();
  const headRevision = await text(['rev-parse', 'HEAD']);
  const head = async () => {
    if ((await text(['rev-parse', 'HEAD'])) !== headRevision)
      throw new Error('workspace HEAD changed during capture');
  };
  const indexModes = async () => {
    const modes = Object.create(null);
    for (const record of decode(await git(['ls-files', '--stage', '-z'], true))
      .split('\0')
      .filter(Boolean)) {
      const tab = record.indexOf('\t');
      const [mode, , stage] = record.slice(0, tab).split(' ');
      const file = checkedPath(record.slice(tab + 1));
      if (stage !== '0') throw new Error('unmerged index unsupported');
      modes[file] = mode;
    }
    return modes;
  };
  let actualModes;
  const inspect = async () => {
    await head();
    const records = [
      ...new Set([
        ...decode(await git(['ls-files', '--cached', '--others', '--exclude-standard', '-z']))
          .split('\0')
          .filter(Boolean),
        ...Object.keys(actualModes),
        ...trackedPaths,
      ]),
    ];
    const recordPaths = new Set(records);
    const attributes = async (file) => {
      const stat = await lstat(path.join(workspace, file)).catch((error) => {
        if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
        throw error;
      });
      if (stat && (!recordPaths.has(file) || !stat.isFile() || stat.isSymbolicLink()))
        throw new Error('attributes file must be captured as an ordinary file');
    };
    await attributes('.gitattributes');
    const result = Object.create(null);
    let size = 0;
    for (const file of [...new Set(records)].sort()) {
      checkedPath(file);
      const parts = file.split('/');
      for (let i = 1; i < parts.length; i++) {
        const parent = path.join(workspace, ...parts.slice(0, i));
        const stat = await lstat(parent).catch((error) => {
          if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
          throw error;
        });
        if (!stat) break;
        if (stat.isSymbolicLink()) throw new Error('reparse unsupported');
        if (!stat.isDirectory()) break;
        await attributes([...parts.slice(0, i), '.gitattributes'].join('/'));
        if (await lstat(path.join(parent, '.git')).catch(() => null))
          throw new Error('nested repository unsupported');
      }
      const stat = await lstat(path.join(workspace, ...parts)).catch((error) => {
        if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
        throw error;
      });
      if (!stat) continue;
      if (stat.isDirectory()) continue;
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('only ordinary files supported');
      if (stat.size > limit || records.length > 10000) throw new Error('capture size limit exceeded');
      const bytes = await readFile(path.join(workspace, ...parts));
      size += bytes.length;
      if (size > limit) throw new Error('capture size limit exceeded');
      result[file] = { sha256: sha(bytes), size: bytes.length };
    }
    return result;
  };
  try {
    await head();
    const gitDir = await text(['rev-parse', '--absolute-git-dir']);
    if (await lstat(path.join(gitDir, 'info', 'attributes')).catch(() => null))
      throw new Error('info attributes unsupported');
    const config = await text(['config', '--local', '--list']);
    if (
      /^(?:filter\.|include\.|includeif\.|extensions\.worktreeconfig=|core\.(?:autocrlf=(?!false)|eol=|attributesfile=))/im.test(
        config,
      )
    )
      throw new Error('local content conversion/filter/include unsupported');
    actualModes = await indexModes();
    await git(['read-tree', headRevision]);
    const before = await inspect();
    await git(['add', '-A', '--', '.']);
    // Agent force-adds remain tracked even when ignore rules exclude new files.
    const tracked = [...new Set([...Object.keys(actualModes), ...trackedPaths])].filter(
      (file) => before[file],
    );
    if (tracked.length) {
      const paths = path.join(directory, 'tracked-paths');
      await writeFile(paths, tracked.join('\0') + '\0');
      await git(['--literal-pathspecs', 'add', '-f', '--pathspec-from-file=' + paths, '--pathspec-file-nul']);
    }
    const resultTreeHash = await text(['write-tree']);
    const objectFormat = await text(['rev-parse', '--show-object-format']);
    if (!['sha1', 'sha256'].includes(objectFormat)) throw new Error('unsupported object format');
    const tree = decode(await git(['ls-tree', '-r', '-z', resultTreeHash]))
      .split('\0')
      .filter(Boolean);
    const batch = tree.length
      ? await git(
          ['cat-file', '--batch'],
          false,
          tree.map((record) => record.slice(0, record.indexOf('\t')).split(' ')[2]).join('\n') + '\n',
        )
      : Buffer.alloc(0);
    let offset = 0,
      total = 0;
    const blobs = new Map();
    for (const record of tree) {
      const tab = record.indexOf('\t');
      const [mode, type, oid] = record.slice(0, tab).split(' ');
      const file = checkedPath(record.slice(tab + 1));
      if (!['100644', '100755'].includes(mode) || type !== 'blob')
        throw new Error('unsupported Git file mode');
      if (actualModes[file] && actualModes[file] !== mode)
        throw new Error('staged Git mode differs from captured workspace mode');
      const end = batch.indexOf(10, offset);
      if (end < 0 || end - offset > 95) throw new Error('invalid Git blob batch header');
      const header = decode(batch.subarray(offset, end)).match(
        /^([a-f0-9]{40}|[a-f0-9]{64}) blob (0|[1-9][0-9]{0,6})$/,
      );
      const size = Number(header?.[2]);
      if (!header || header[1] !== oid || !Number.isSafeInteger(size) || size > limit)
        throw new Error('invalid Git blob batch header');
      offset = end + 1;
      const bytes = batch.subarray(offset, offset + size);
      if (bytes.length !== size || batch[offset + size] !== 10)
        throw new Error('invalid Git blob batch payload');
      offset += size + 1;
      total += size;
      if (total > limit) throw new Error('capture size limit exceeded');
      if (!before[file] || sha(bytes) !== before[file].sha256)
        throw new Error('captured bytes changed or content conversion detected');
      blobs.set(file, { mode, bytes });
    }
    if (offset !== batch.length) throw new Error('unexpected Git blob batch trailing bytes');
    const names = decode(
      await git(['diff', '--name-status', '-z', '--no-renames', baseRevision, resultTreeHash, '--']),
    )
      .split('\0')
      .filter(Boolean);
    const entries = [];
    for (let i = 0; i < names.length; i += 2) {
      const status = names[i],
        file = checkedPath(names[i + 1]);
      if (status === 'D') entries.push({ op: 'delete', path: file });
      else if (['A', 'M', 'T'].includes(status)) {
        const { mode, bytes } = blobs.get(file);
        entries.push({ op: 'upsert', path: file, mode, size: bytes.length, sha256: sha(bytes), bytes });
      } else throw new Error('unsupported Git change status');
    }
    const diff = decode(
      await git([
        'diff',
        '--binary',
        '--no-ext-diff',
        '--no-textconv',
        '--no-renames',
        baseRevision,
        resultTreeHash,
        '--',
      ]),
    );
    if (
      JSON.stringify(actualModes) !== JSON.stringify(await indexModes()) ||
      JSON.stringify(before) !== JSON.stringify(await inspect())
    )
      throw new Error('workspace changed during capture');
    const manifest = entries.map(({ bytes: _bytes, ...entry }) => entry);
    return {
      baseRevision,
      headRevision,
      objectFormat,
      resultTreeHash,
      manifestSha256: sha(JSON.stringify(manifest)),
      entries,
      diff,
      ignoredPolicy: 'Git ignored untracked files excluded; tracked files always included',
    };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
