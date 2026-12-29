import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';

export function workInstance(databasePath: string) {
  const installation = realpathSync.native(import.meta.dirname);
  const database = realpathSync.native(databasePath);
  return createHash('sha256')
    .update(JSON.stringify(['workbench-v1', installation, database]))
    .digest('hex');
}
