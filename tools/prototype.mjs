// Throwaway PC Web host. Keep production data and execution profiles out of this preview.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.WORKOS_PORT = '4326';
process.env.WORKOS_DATA_DIR = mkdtempSync(join(tmpdir(), 'AWOS-PROTOTYPE-'));
process.env.WORKOS_WORKSPACE_ROOTS = process.env.WORKOS_DATA_DIR;
delete process.env.WORKOS_G1_EVIDENCE;
delete process.env.WORKOS_G2_EVIDENCE;
await import('../apps/server/dist/main.js');
