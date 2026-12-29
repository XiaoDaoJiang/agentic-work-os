import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, readdirSync, existsSync, constants, accessSync, statSync } from 'node:fs';
import { createRequire, isBuiltin } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join, dirname, relative, isAbsolute, delimiter } from 'node:path';
import { release } from 'node:os';
import { codexProfile } from './codex-adapter.js';

export function verificationProgram() {
    for (const dir of (process.env.PATH ?? '').split(delimiter)) {
        if (!isAbsolute(dir)) continue;
        try {
            const file = realpathSync(join(dir, process.platform === 'win32' ? 'git.exe' : 'git'));
            accessSync(file, constants.X_OK);
            if (statSync(file).isFile()) return file;
        } catch { continue; }
    }
    throw new Error('未找到可执行的 Git。');
}
export const runnerSupported = process.platform === 'win32' && process.arch === 'x64' && process.versions.node.startsWith('26.') && isBuiltin('node:ffi');

export const sourceRoot = fileURLToPath(new URL('../../../', import.meta.url));
export const g1Cases = ['normal', 'nonzero', 'cancel', 'timeout', 'exit-race', 'owner-crash', 'helper-crash', 'restart-lock', 'source-drift', 'workspace-drift', 'receipt-integrity', 'idempotency', 'request-protection', 'preparation-lock', 'post-run-git-failure', 'verification-boundary', 'capture-consistency', 'verification-pipeline'];
export const executionSources = [
    ...readdirSync(join(sourceRoot, 'apps/server/src')).filter(name => name.endsWith('.ts') && !name.endsWith('.d.ts')).sort().map(name => 'apps/server/src/' + name),
    ...readdirSync(join(sourceRoot, 'apps/server/runtime')).filter(name => name.endsWith('.mjs')).sort().map(name => 'apps/server/runtime/' + name),
    'tools/node-runner.mjs',
    'tools/windows-job.mjs',
    'tools/verify-g1.mjs',
    'tools/g1-owner.mjs',
    'tools/capture-version.mjs',
    'tools/verify-verification.mjs',
    'package.json',
    'apps/server/package.json',
    'package-lock.json',
    'tools/patch-codex-provider.mjs',
    'tools/check-package.mjs',
    'tools/verify-g2.mjs',
    'tools/test-review-recovery.mjs',
    'tools/test-review-boundaries.mjs',
    'apps/server/test/review-store.test.mjs',
    'apps/server/test/ignored-tracked-package.test.mjs',
    'apps/server/test/artifact-crash-worker.test.mjs',
    'apps/server/test/fixtures/artifact-db.mjs',
    'apps/server/test/fixtures/artifact-crash-worker.mjs',
    'apps/server/test/fixtures/artifact-reconciliation.mjs',
];
export function sha256File(path: string) { return createHash('sha256').update(readFileSync(path)).digest('hex'); }
function dependencySources() {
    const files = new Set<string>();
    const packages = new Set<string>();
    function collect(directory: string) {
        for (const entry of readdirSync(directory, { withFileTypes: true })) {
            const file = join(directory, entry.name);
            if (entry.isDirectory() && entry.name !== 'node_modules') collect(file);
            else if (entry.isFile() && /\.(?:[cm]?js|json|wasm)$/.test(entry.name)) files.add(file);
        }
    }
    function visit(name: string, from: string) {
        const candidate = createRequire(from).resolve.paths(name)?.map(directory => join(directory, name, 'package.json')).find(existsSync);
        if (!candidate) throw new Error('Missing execution dependency: ' + name);
        const manifestPath = realpathSync(candidate);
        if (packages.has(manifestPath)) return;
        const local = relative(sourceRoot, manifestPath);
        if (local.startsWith('..') || isAbsolute(local)) throw new Error('Execution dependency outside application: ' + name);
        packages.add(manifestPath);
        const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
        if (manifest.name !== name) throw new Error('Execution dependency identity mismatch: ' + name);
        collect(dirname(manifestPath));
        for (const dependency of Object.keys(manifest.dependencies ?? {})) visit(dependency, manifestPath);
    }
    // Hash installed runtime bytes as well as the lockfile; local package edits must close G1.
    const serverManifest = join(sourceRoot, 'apps/server/package.json');
    for (const name of Object.keys(JSON.parse(readFileSync(serverManifest, 'utf8')).dependencies ?? {})) visit(name, serverManifest);
    return [...files].map(file => relative(sourceRoot, file).replaceAll('\\', '/')).sort();
}
export function executionIdentity() {
    const files = [...executionSources, ...dependencySources(), ...executionSources.filter(name => name.startsWith('apps/server/src/') && name.endsWith('.ts')).map(name => name.replace('/src/', '/dist/').replace(/\.ts$/, '.js'))];
    return Object.fromEntries(files.map(name => [name, sha256File(join(sourceRoot, name))]));
}
export const g2Cases=['worktree-delivery','gate-off','same-capture-package','verification-nonzero','verification-timeout','version-drift','workspace-deleted-replay','sealed-corruption','decision-idempotency','decision-atomicity','waiting-restart','check-owner-loss','sealed-evidence-immutable','request-protection','cancel-seal','artifact-crash-recovery','ignored-tracked-package','delivery-recovery','review-boundary-failures'];
export interface ExecutionProfile {
    executable: string;
    helper: string;
    helper_revision: string;
    model: string;
    codex_version: string;
    evidence_path: string;
    source_identity: string;
    workspace_modes?: ('local' | 'worktree')[];
}
function matchesReview(path: string, identity: string, verified: Record<string, unknown>): boolean {
    try {
        const review = JSON.parse(readFileSync(path, 'utf8'));
        const common = ['platform', 'os_release', 'node', 'node_executable', 'node_executable_sha256',
            'executable_sha256', 'helper_sha256', 'verification_program_sha256', 'model'];
        return review.schema === 'fmvp-g2-v1' && review.activation === 'passed'
            && review.source_identity === identity && common.every(key => review[key] === verified[key])
            && g2Cases.every(name => review.cases?.[name] === 'passed');
    } catch {
        return false;
    }
}

export function readLocalAccess(evidencePath?: string, reviewPath?: string, expected?: ExecutionProfile) {
    if (!evidencePath || !runnerSupported)
        return null;
    try {
        const v = JSON.parse(readFileSync(evidencePath, 'utf8'));
        if (v.schema !== 'fmvp-g1-v1' || v.activation !== 'passed' || v.profile !== codexProfile.id || v.platform !== 'win32/x64'
            || v.node !== process.version || v.os_release !== release() || v.model !== 'gpt-6.1-sol' || !/^[a-f0-9]{40}$/.test(v.code_sha)
            || v.node_executable !== realpathSync(process.execPath) || v.node_executable_sha256 !== sha256File(process.execPath)
            || g1Cases.some(name => v.cases?.[name] !== 'passed')
            || JSON.stringify(v.sources) !== JSON.stringify(executionIdentity())
            || v.verification_program !== verificationProgram() || sha256File(v.verification_program) !== v.verification_program_sha256
            || v.helper !== realpathSync(join(sourceRoot,'tools/node-runner.mjs'))
            || sha256File(v.executable) !== v.executable_sha256 || sha256File(v.helper) !== v.helper_sha256)
            return null;
        const profile: ExecutionProfile = {
            executable: realpathSync(v.executable), helper: realpathSync(v.helper), helper_revision: v.helper_sha256,
            model: v.model, codex_version: v.codex_version, evidence_path: realpathSync(evidencePath),
            workspace_modes: (['local', 'worktree'] as const).filter(mode => v.cases?.['workspace-' + mode] === 'passed'),
            source_identity: createHash('sha256').update(JSON.stringify(v.sources)).digest('hex')
        };
        if (expected && JSON.stringify(profile) !== JSON.stringify(expected)) return null;
        const review = reviewPath && matchesReview(reviewPath, profile.source_identity, v) ? profile.source_identity : null;
        return { profile, review };
    }
    catch {
        return null;
    }
}
export function readExecutionProfile(evidencePath?: string) {
    return readLocalAccess(evidencePath)?.profile ?? null;
}
export function readReviewProfile(profile: ExecutionProfile | null, reviewPath?: string) {
    if (!profile || !reviewPath) return null;
    return readLocalAccess(profile.evidence_path, reviewPath, profile)?.review ?? null;
}
