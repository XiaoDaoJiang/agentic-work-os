import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { join, resolve, dirname, relative, isAbsolute } from 'node:path';
import { tmpdir } from 'node:os';
import { Store, acquireDatabaseMutex } from './store.js';
import { Conversations } from './conversations.js';
import { ApiError, parseReviewRequest, type Run } from './contracts.js';
import { MockExecutor } from './mock-executor.js';
import { codexDriver, codexProfile } from './codex-adapter.js';
import { readLocalAccess, readReviewProfile, executionIdentity, type ExecutionProfile } from './execution-profile.js';
import { WorkspaceDirectories, workspaceRoots, workspaceRootsId } from './directory-picker.js';
import { RealExecutor } from './real-executor.js';
import { parseVerificationSelection } from './verification.js';
import { WorkService, readMaterials } from './work-service.js';
import { WorkLinks } from './work-links.js';
import { workInstance } from './work-instance.js';
import { parseHandoffQuery } from './work-handoff.js';
import { demoResult, demoSteps, examples } from './work-examples.js';

function taskRevision(req: IncomingMessage) {
  const text = req.headers['x-workos-task-revision'];
  if (text === undefined) return;
  if (typeof text !== 'string' || !/^[1-9]\d*$/.test(text) || !Number.isSafeInteger(Number(text)))
    throw new ApiError(400, 'INVALID_INPUT', '请核对工作版本。');
  return Number(text);
}

const maxBodyBytes = 32 * 1024;
function readJson(req: IncomingMessage, limit = maxBodyBytes): Promise<unknown> {
  if (req.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    req.resume(); throw new ApiError(415, 'JSON_REQUIRED', '状态修改接口仅接受 application/json');
  }
  return new Promise((resolveBody, reject) => {
    let bytes = 0; const chunks: Buffer[] = []; let oversized = false;
    req.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > limit) {
        if (!oversized) { oversized = true; chunks.length = 0; reject(new ApiError(413, 'BODY_TOO_LARGE', limit === maxBodyBytes ? '请求体超过 32 KiB' : '材料过大，请将文件总量控制在 8 MiB 以内。')); }
      } else if (!oversized) chunks.push(chunk);
    });
    req.on('end', () => {
      if (oversized) return;
      try { resolveBody(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new ApiError(400, 'INVALID_JSON', '请求体不是有效 JSON')); }
    });
    req.on('error', reject);
    req.on('aborted', () => reject(new ApiError(400, 'ABORTED_REQUEST', '请求被中断')));
  });
}
function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(body));
}
export interface ApplicationOptions {
  workspaceRoots?: string[];
  annotate?: boolean;
  databasePath: string; port?: number; intervalMs?: number; staticDir?: string; g1EvidencePath?: string; g2EvidencePath?:string;
  diagnostic?: { fixtureRoot: string; profile: ExecutionProfile; review?:boolean };
}
export async function createApplication(options: ApplicationOptions) {
  const port = options.port ?? 4317;
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Port must be an integer from 0 through 65535');
  const interval = options.intervalMs ?? 650;
  if (!Number.isFinite(interval) || interval < 1 || interval > 60000) throw new Error('Invalid mock interval');
  const roots = options.workspaceRoots ?? workspaceRoots();
  const rootsId = workspaceRootsId(roots);
  const release = acquireDatabaseMutex(resolve(options.databasePath));
  let store: Store;
  try { store = new Store(resolve(options.databasePath)); } catch (error) { release(); throw error; }
  const executor = new MockExecutor(store, interval);
  let instance: string;
  try {
    instance = workInstance(options.databasePath);
    if (options.diagnostic) {
      const root = realpathSync(options.diagnostic.fixtureRoot);
      const temporary = relative(realpathSync(tmpdir()), root);
      const database = relative(root, resolve(options.databasePath));
      if (temporary.startsWith('..') || isAbsolute(temporary) || !temporary.startsWith('workos-g1-')
        || database.startsWith('..') || isAbsolute(database) || readFileSync(join(root, '.g1-disposable-fixture'), 'utf8') !== 'diagnostic-only\n') {
        throw new Error('Diagnostic execution requires an explicit disposable G1 fixture');
      }
    }
  } catch (error) { store.close(); release(); throw error; }
  const initial = readLocalAccess(options.g1EvidencePath, options.g2EvidencePath);
  const profile = initial?.profile ?? options.diagnostic?.profile;
  const reviewGate=()=>options.diagnostic?.review?createHash('sha256').update(JSON.stringify(executionIdentity())).digest('hex'):readReviewProfile(profile??null,options.g2EvidencePath);
  const dataDir = dirname(resolve(options.databasePath));
  const directories = new WorkspaceDirectories(roots, realpathSync(dataDir));
  const realExecutor = new RealExecutor(
    store, join(dataDir, 'runs'), profile ?? null, options.diagnostic?.fixtureRoot, reviewGate, directories, codexDriver,
  );
  const describeRun = (run: Run) => run.execution_mode === 'mock' ? run : {
    ...run, driverName: realExecutor.driverName(run.input_snapshot.execution?.profile_id),
  };
  const works = new WorkService(store, executor, realExecutor, {
    canRun: () => !!profile && !!reviewGate(),
    canReview: (run, check) => {
      const frozen = run.input_snapshot.execution?.review_identity;
      if (!frozen) return false;
      return frozen === (check === 'identity' && !options.diagnostic ? profile?.source_identity : reviewGate());
    },
    examples, demoResult, demoSteps
  });
  const conversations = new Conversations(store.db);
  const organization = works.organization;
  const links = new WorkLinks(works, organization);
  const capabilities = () => {
    const access = options.diagnostic
      ? { profile: options.diagnostic.profile, review: reviewGate() }
      : profile && readLocalAccess(options.g1EvidencePath, options.g2EvidencePath, profile);
    const current = access?.profile, review = !!access?.review;
    return {execution_mode:'mock',workspace_modes:options.diagnostic ? ['local','worktree'] : current?.workspace_modes ?? [],real_execution:!!current,verification_execution:!!current,accept:review,accepted_delivery:review,
      g1:options.diagnostic?'diagnostic_not_passed':current?'passed_current_profile':'closed',g2:options.diagnostic?.review?'diagnostic_not_passed':review?'passed_current_profile':'closed',
      codex_profile:current?{...codexProfile,available:true,reason:options.diagnostic?'一次性仓库诊断，尚未开放产品能力。':review?'当前执行环境已通过本机 G1 / G2；可显式验证、审核和下载封存交付物。':'当前执行环境已通过本机 G1；可显式选择本次验证，Review / Delivery 仍关闭。',model:current.model,version:current.codex_version}:codexProfile};
  };
  const token = randomBytes(32).toString('base64url');
  let closing = false; let closePromise: Promise<void> | undefined;
  const policy = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'"
    + (options.annotate ? "; style-src-elem 'self' 'unsafe-inline'" : '');
  const server = createServer({ requestTimeout: 10000, headersTimeout: 5000, maxHeaderSize: 16384 }, (req, res) => {
    res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', policy);
    void handle(req, res).catch(error => {
      if (res.destroyed || res.writableEnded) return;
      if (error instanceof ApiError) {
        send(res, error.status, { code: error.code, message: error.message, fields: error.fields, active_run_id: error.active_run_id });
      } else {
        // Do not return database paths, request input or internal errors to the client.
        console.error('Request failed; inspect local application state.');
        send(res, 500, { code: 'INTERNAL_ERROR', message: '本地服务发生错误；请重新读取状态后再操作' });
      }
    });
  });
  async function handle(req: IncomingMessage, res: ServerResponse) {
    if (closing) throw new ApiError(503, 'CLOSING', '服务正在关闭');
    const address = server.address();
    if (!address || typeof address === 'string') throw new ApiError(503, 'NOT_READY', '服务未就绪');
    const allowedHosts = [`127.0.0.1:${address.port}`, `localhost:${address.port}`];
    const host = req.headers.host;
    if (!host || !allowedHosts.includes(host)
      || !['127.0.0.1', '::ffff:127.0.0.1', '::1'].includes(req.socket.remoteAddress ?? '')) {
      throw new ApiError(403, 'LOCAL_ONLY', '拒绝非 loopback 或不受信任的 Host');
    }
    const origin = `http://${host}`;
    if ((req.headers.origin !== undefined && req.headers.origin !== origin)
      || (req.headers['sec-fetch-site'] !== undefined && !['same-origin', 'none'].includes(String(req.headers['sec-fetch-site'])))) {
      throw new ApiError(403, 'ORIGIN_DENIED', '拒绝跨源请求');
    }
    const method = req.method ?? 'GET';
    const mutating = !['GET', 'HEAD'].includes(method);
    if (mutating) {
      const supplied = req.headers['x-workos-session'];
      if (req.headers.origin !== origin || typeof supplied !== 'string'
        || Buffer.byteLength(supplied) !== Buffer.byteLength(token)
        || !timingSafeEqual(Buffer.from(supplied), Buffer.from(token))) {
        throw new ApiError(403, 'LOCAL_SESSION_REQUIRED', '需要同源 Origin 与当前本地会话令牌；服务重启后请刷新页面');
      }
    }
    const url = new URL(req.url ?? '/', origin); const path = url.pathname;
    if (path === '/api/conversation-depth') {
      if (method === 'GET') { send(res, 200, conversations.depthLimit()); return; }
      if (method === 'POST') { send(res, 200, conversations.depthLimit(await readJson(req))); return; }
    }
    if (method === 'GET' && path === '/api/conversations/demo-page') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end('<h1>演示服务在线</h1>');
      return;
    }
    if (method === 'GET' && path === '/api/conversations/progress') {
      const id = url.searchParams.get('id') ?? '';
      const chat = conversations.get(id);
      send(res, 200, String(chat.revision) === url.searchParams.get('revision') ? null : chat);
      return;
    }
    if (path === '/api/conversations') {
      if (method === 'GET') { send(res, 200, conversations.list()); return; }
      if (method === 'POST') { send(res, 200, conversations.change(await readJson(req))); return; }
    }
    if (method === 'POST' && path === '/api/work-directory') {
      send(res, 200, await directories.browse(await readJson(req)));
      return;
    }
    if (method === 'GET' && path === '/api/session') { send(res, 200, { session_token: token, ...capabilities() }); return; }
    if (method === 'GET' && path === '/api/capabilities') { send(res, 200, capabilities()); return; }
    if (method === 'GET' && path === '/api/resource-lock') { send(res, 200, store.resourceLock()); return; }
    if (method === 'GET' && path === '/api/activity') { send(res, 200, store.activity()); return; }
    if (method === 'GET' && path === '/api/health') { send(res, 200, { status: 'ok', execution_mode: 'mock', schema_version: store.schemaVersion(), instance, workspace_roots_id: rootsId, annotate: !!options.annotate }); return; }
    if (path === '/api/works' && method === 'GET') {
      const list = works.list();
      const current = list.works.find(w => w.id === list.activeWorkId);
      if (current) {
        const pending = realExecutor.interactions.view(current.latestRunId)?.requests.filter(r => r.state === 'pending');
        if (pending?.length) {
          const questions = pending.filter(r => r.kind === 'question').length;
          current.pendingRequests = {questions, permissions:pending.length-questions};
        }
      }
      send(res, 200, list); return;
    }
    if (path === '/api/work-organization' && method === 'GET') { send(res, 200, organization.list()); return; }
    if (path === '/api/work-goals' && method === 'GET') { send(res, 200, works.matchingGoals(url.searchParams.get('q') ?? '', url.searchParams.get('history') === '1')); return; }
    const workBodyLimit = 12 * 1024 * 1024;
    if (path === '/api/works' && method === 'POST') { send(res, 201, await works.create(await readJson(req, workBodyLimit))); return; }
    const submission = /^\/api\/work-submissions\/([^/]+)$/.exec(path);
    if (submission && method === 'GET') {
      if (url.search) throw new ApiError(400, 'INVALID_INPUT', '核对原提交只需请求 ID。');
      send(res, 200, works.textSubmission(submission[1]!)); return;
    }
    const link = /^\/api\/works\/([^/]+)\/link$/.exec(path);
    if (link && method === 'GET') {
      send(res, 200, links.status(link[1]!, url.searchParams.get('runId') ?? '')); return;
    }
    if (link && method === 'POST') {
      send(res, 200, await links.update(address.port,link[1]!,await readJson(req))); return;
    }
    if (path === '/api/agent-handoff' && method === 'GET') {
      const access = req.headers['x-workos-link'];
      const query = parseHandoffQuery(url.searchParams.getAll('arg'));
      if (!query || typeof access !== 'string') { send(res, 403, {status:'unavailable'}); return; }
      send(res, 200, await links.query(access,query,url.searchParams.get('directory'))); return;
    }
    const handoff = /^\/api\/works\/([^/]+)\/handoff$/.exec(path);
    if (handoff && (method === 'GET' || method === 'POST')) {
      const change = method === 'POST' ? await readJson(req) : undefined;
      const runId = method === 'GET' ? url.searchParams.get('runId') :
        change && typeof change === 'object' && 'runId' in change ? change.runId : null;
      if (typeof runId !== 'string') throw new ApiError(400,'INVALID_INPUT','请选择要交接的版本。');
      send(res, 200, await works.handoff(handoff[1]!, runId, change));
      return;
    }
    const workMatch = /^\/api\/works\/([^/]+)(?:\/([a-z]+))?$/.exec(path);
    if (method === 'GET' && (workMatch?.[2] === 'source' || workMatch?.[2] === 'trace')) {
      const attempts = url.searchParams.getAll('runId');
      const runId = attempts[0];
      const ambiguous = attempts.length !== url.searchParams.size || attempts.length > 1;
      if (workMatch[2] === 'source') {
        if (ambiguous || !runId?.trim()) throw new ApiError(400, 'INVALID_INPUT', '请指定唯一的原稿版本。');
        send(res, 200, works.textSource(workMatch[1]!, runId));
      } else {
        if (ambiguous || runId === '')
          throw new ApiError(400, 'INVALID_INPUT', '可指定一次尝试，或省略 runId 查看最近一次。');
        send(res, 200, works.trace(workMatch[1]!, runId));
      }
      return;
    }
    if (workMatch?.[2] === 'practices' && (method === 'GET' || method === 'POST')) {
      const id=workMatch[1]!;
      send(res,200,method==='GET'?works.practices.list(id):works.practices.update(id,await readJson(req)));return;
    }
    if (workMatch?.[2] === 'organization' && (method === 'GET' || method === 'POST')) {
      const id = workMatch[1]!;
      send(res, 200, method === 'GET' ? await organization.inspect(id) : await organization.update(id, await readJson(req)));
      return;
    }
    if (workMatch && !workMatch[2] && method === 'GET') {
      const detail=await works.detail(workMatch[1]!, url.searchParams.get('runId') ?? undefined);
      const interactions=realExecutor.interactions.view(detail.current.id);
      send(res, 200, interactions?{...detail,interactions}:detail); return;
    }
    if (workMatch?.[2]==='respond' && method==='POST') {
      send(res,200,realExecutor.interactions.respond(workMatch[1]!,await readJson(req)));return;
    }
    if (workMatch?.[2] && method === 'POST') {
      send(res, 200, await works.change(workMatch[1]!, workMatch[2], await readJson(req, workMatch[2] === 'revise' ? workBodyLimit : maxBodyBytes))); return;
    }
    if (mutating && (/^\/api\/(?:accepted-deliveries|deliveries|verification|execute)(?:\/|$)/.test(path)
      || /^\/api\/runs\/real$/.test(path) || /^\/api\/runs\/[^/]+\/(?:accept|deliveries|verification|execute)$/.test(path))) {
      throw new ApiError(403, 'CAPABILITY_DISABLED', '真实执行、Verification、Accept 和 Accepted Delivery 均未开放');
    }
    const engineeringRun = /^\/api\/runs\/([^/]+)/.exec(path);
    if (path.startsWith('/api/tasks/work_') || (engineeringRun && store.isWorkRun(engineeringRun[1]!))) {
      throw new ApiError(404, 'NOT_FOUND', '请在我的工作中打开。');
    }
    if (path === '/api/tasks' && method === 'GET') { send(res, 200, store.listTasks().filter(task=>!task.work)); return; }
    if (path === '/api/tasks' && method === 'POST') {
      const body = await readJson(req, workBodyLimit);
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError(400,'INVALID_INPUT','请提交工作要求');
      const {materials, ...task} = body as Record<string,unknown>;
      if (Buffer.byteLength(JSON.stringify(task)) > maxBodyBytes)
        throw new ApiError(413,'BODY_TOO_LARGE','工作要求超过 32 KiB');
      send(res, 201, store.createTask(task, readMaterials(materials).materials));
      return;
    }
    const taskMatch = /^\/api\/tasks\/([^/]+)$/.exec(path);
    if (taskMatch && method === 'GET') { send(res, 200, store.getTask(taskMatch[1]!)); return; }
    if (taskMatch && method === 'PATCH') { send(res, 200, store.updateTask(taskMatch[1]!, await readJson(req), taskRevision(req))); return; }
    const startMatch = /^\/api\/tasks\/([^/]+)\/runs$/.exec(path);
    if (startMatch && method === 'POST') {
      const input = await readJson(req);
      if (input && typeof input === 'object' && 'execution_mode' in input && input.execution_mode === 'real') {
        if (!profile || (!options.diagnostic && !readLocalAccess(options.g1EvidencePath, undefined, profile))) throw new ApiError(403, 'CAPABILITY_DISABLED', codexProfile.reason);
        if (Object.keys(input).some(key => !['execution_mode', 'request_id', 'verify', 'expected_task_revision'].includes(key)) || !('request_id' in input) || typeof input.request_id !== 'string') throw new ApiError(400, 'INVALID_INPUT', '真实执行输入字段不合法');
        const result = await realExecutor.start(startMatch[1]!, input.request_id, parseVerificationSelection(input as Record<string,unknown>), taskRevision(req));
        send(res, result.replay ? 200 : 201, { ...result, run: describeRun(result.run) }); return;
      }
      executor.assertHealthy();
      const result = store.startRun(startMatch[1]!, input, taskRevision(req));
      if (!result.replay) executor.start(result.run);
      send(res, result.replay ? 200 : 201, result); return;
    }
    if (path === '/api/runs' && method === 'GET') { send(res, 200, store.listRuns(url.searchParams.get('task_id') ?? undefined).filter(run=>!run.input_snapshot.task.work).map(describeRun)); return; }
    const runMatch = /^\/api\/runs\/([^/]+)$/.exec(path);
    if (runMatch && method === 'GET') { send(res, 200, describeRun(store.getRun(runMatch[1]!))); return; }
    const logMatch = /^\/api\/runs\/([^/]+)\/logs$/.exec(path);
    const evidenceMatch = /^\/api\/runs\/([^/]+)\/evidence$/.exec(path);
    if (evidenceMatch && method === 'GET') {send(res,200,store.getRunEvidence(evidenceMatch[1]!));return;}
    const factsMatch = /^\/api\/runs\/([^/]+)\/facts$/.exec(path);
    if (factsMatch && method === 'GET') { send(res, 200, store.getExecutionFacts(factsMatch[1]!)); return; }
    if (logMatch && method === 'GET') {
      const cursor = url.searchParams.get('after') ?? '0';
      if (!/^\d+$/.test(cursor) || !Number.isSafeInteger(Number(cursor))) throw new ApiError(400, 'INVALID_CURSOR', 'after 必须为非负安全整数');
      send(res, 200, store.getLogs(logMatch[1]!, Number(cursor))); return;
    }
    const reviewMatch=/^\/api\/runs\/([^/]+)\/review$/.exec(path);
    if(reviewMatch&&method==='GET'){send(res,200,await realExecutor.reviewContext(reviewMatch[1]!));return;}
    if(reviewMatch&&method==='POST'){const result=await realExecutor.review(reviewMatch[1]!,parseReviewRequest(await readJson(req)));send(res,result.replay?200:201,{...result,run:describeRun(result.run)});return;}
    const deliveryMatch=/^\/api\/runs\/([^/]+)\/(delivery|cleanup-workspace)$/.exec(path);
    if(deliveryMatch&&method==='POST'){
      if(!reviewGate())throw new ApiError(403,'CAPABILITY_DISABLED','当前 G2 未开放交付');
      await readJson(req);
      const cleanup = deliveryMatch[2] === 'cleanup-workspace';
      const result=await realExecutor.delivery(deliveryMatch[1]!,cleanup);
      if (cleanup) { send(res,200,{cleaned:true});return; }
      res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':`attachment; filename="${result.package.id}.json"`,'X-Content-SHA256':result.package.sha256});res.end(result.bytes);return;
    }
    const cancelMatch = /^\/api\/runs\/([^/]+)\/cancel$/.exec(path);
    if (cancelMatch && method === 'POST') {
      await readJson(req);
      const run = store.getRun(cancelMatch[1]!);
      if (run.execution_mode === 'real') {
        send(res, 200, describeRun(profile ? realExecutor.cancel(run.id) : run)); return;
      }
      send(res, 200, executor.cancel(run.id)); return;
    }
    const page = 'index.html';
    const assets: Record<string, [string, string]> = {
      '/': [page, 'text/html; charset=utf-8'], '/index.html': [page, 'text/html; charset=utf-8'],
      '/studio.js': ['studio.js', 'text/javascript; charset=utf-8'], '/studio.css': ['studio.css', 'text/css; charset=utf-8'],
    };
    const asset = assets[path];
    if (['GET', 'HEAD'].includes(method) && options.staticDir && asset) {
      const data = readFileSync(join(options.staticDir, asset[0]));
      res.writeHead(200, { 'Content-Type': asset[1] }); res.end(method === 'HEAD' ? undefined : data); return;
    }
    throw new ApiError(404, 'NOT_FOUND', '未找到此页面或工作。');
  }
  try {
    await new Promise<void>((resolveListen, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => { server.removeListener('error', reject); resolveListen(); });
    });
    store.recoverInterrupted();
  } catch (error) {
    server.close(); store.close(); release(); throw error;
  }
  const bound = server.address();
  if (!bound || typeof bound === 'string') throw new Error('Unexpected listen address');
  return {
    server, store, interactions:realExecutor.interactions, origin: `http://127.0.0.1:${bound.port}`,
    close(): Promise<void> {
      if (!closePromise) {
        closing = true; executor.close();
        closePromise = (async () => {
          await realExecutor?.close();
          await new Promise<void>((resolveClose, reject) => {
          server.close(error => {
            try { store.close(); release(); } catch (closeError) { reject(closeError); return; }
            if (error) reject(error); else resolveClose();
          });
          server.closeAllConnections();
          });
        })();
      }
      return closePromise;
    },
  };
}
