import React from 'react';
import {DiffViewer} from './diff-viewer';
import type {ExecutionStage, Phase, ReviewContext, CodeRun as Run, RunEvidence, VerificationResult} from '../../server/src/contracts';

export const phaseLabels: Record<Phase, string> = {
  prepare: '准备', agent: '执行', test: '验证', review: '人工审核', complete: '交付',
};
export const views = ['概览', '变更', '验证', '输出', '交付'] as const;
export type EvidenceView = typeof views[number];

export function hasHumanReview(run: Run) {
  return run.state === 'waiting_review' || run.state === 'completed';
}

export function canReadPackageRecord(run: Run) {
  return hasHumanReview(run) || (run.state !== 'running' && !!run.input_snapshot.execution?.review_identity);
}

export function initialView(run: Run): EvidenceView {
  if (hasHumanReview(run)) return '变更';
  if (run.execution_mode === 'mock' || run.state === 'running') return '输出';
  if (run.state === 'failed' && (run.phase === 'agent' || !run.input_snapshot.verification)) return '输出';
  if (run.state !== 'interrupted' && run.input_snapshot.verification) return '验证';
  return '概览';
}

const outcomes: Record<VerificationResult['outcome'], string> = {
  passed: '命令通过', failed: '命令失败', error: '验证执行或捕获错误', timeout: '已确认超时', cancelled: '已取消', interrupted: '资源未知',
};
const versions: Record<VerificationResult['version_match'], string> = {
  match: '验证前后捕获版本一致', changed: '验证期间版本发生变化，最终版本未被同一结果证明', unknown: '最终版本关系尚未确认',
};

const failureReasons: Partial<Record<string, {title: string; stage?: ExecutionStage}>> = {
  agent_not_successful: {title: 'Agent 执行未成功', stage: 'agent'},
  agent_nonzero: {title: 'Agent 返回非零退出码', stage: 'agent'},
  agent_timeout: {title: 'Agent 执行超时', stage: 'agent'},
  workspace_drift: {title: '项目或执行副本已发生变化，请核对后再试'},
  package_check_failed: {title: '封包重放检查未通过'},
  initial_capture_error: {title: '验证前版本捕获失败', stage: 'capture-before'},
  final_capture_error: {title: '验证后版本捕获失败', stage: 'capture-after'},
};

export function FailureEvidence({run, evidence, stale}: {run: Run; evidence: RunEvidence | null; stale: boolean}) {
  const reason = run.terminal_reason;
  const failure = reason ? failureReasons[reason] : undefined;
  const result = evidence?.verification;
  const commandExit = reason === 'verification_command_exit';
  const stage = commandExit ? 'verification' : failure?.stage;
  const rows = stage ? evidence?.output.filter(row => row.stage === stage) : undefined;
  const stream = rows?.some(row => row.stream === 'stderr' && row.text) ? 'stderr' : 'stdout';
  const output = rows?.filter(row => row.stream === stream).map(row => row.text).join('');
  return <section className="failure-evidence error" aria-label="失败原因">
    <h3>{failure?.title ?? (commandExit && result ? result.outcome !== 'passed' ? outcomes[result.outcome] : versions[result.version_match] : '本次运行失败')}</h3>
    <p>运行结束原因 · <code>{reason ?? '未记录'}</code></p>
    {output && <><small>{stale ? '上次读取的相关输出' : '相关阶段输出'} · {stage} {stream}</small><pre>{output}</pre></>}
  </section>;
}

export function VerificationSummary({run, evidence, stale, main}: {
  run: Run; evidence: RunEvidence | null; stale: boolean; main?: boolean;
}) {
  const frozen = run.input_snapshot.verification;
  if (!frozen) return <p className="hint">{run.execution_mode === 'mock' ? '演示没有真实验证结果。' : '本次未选择验证。'}</p>;
  const result = evidence?.verification;
  if (run.input_snapshot.task.workspace_mode === 'worktree' && !run.input_snapshot.verification_selection?.verify)
    return <p className="hint" data-testid={main ? 'verification-result' : undefined}>
      {stale ? '暂时无法核对文件版本。' : !result ? '正在核对交付文件。' : result.outcome !== 'passed' ? '文件清单核对未完成。' : result.version_match === 'match' ? '交付文件版本一致。' : '交付文件版本不一致。'}
      任务检查情况请查看执行输出。
    </p>;
  return <>
    <p className="evidence-input">本次命令 <code>{frozen.requested_command}</code></p>
    {stale && <p className="warning">验证证据暂不可更新，当前结果无法确认。</p>}
    {result ? <dl className="evidence-fields" data-testid={main ? 'verification-result' : undefined}>
      <dt>命令结果</dt><dd>{result.reason === 'agent_not_successful' || result.reason === 'initial_capture_error' ? '验证命令未启动' : outcomes[result.outcome]}</dd>
      <dt>退出码</dt><dd>{result.exit_code ?? '未取得'}</dd>
      <dt>版本关系</dt><dd className={result.version_match !== 'match' ? 'version-risk' : undefined}>{versions[result.version_match]}</dd>
    </dl> : !stale && <p>{!evidence ? '正在读取验证证据…' : run.state === 'running' ? '等待验证结果' : '验证结果尚未形成'}</p>}
  </>;
}

export function Captures({evidence}: {evidence: RunEvidence | null}) {
  if (!evidence) return null;
  if (!evidence.captures.length) return <p className="hint">本次运行尚无版本捕获。</p>;
  return <>{evidence.captures.map(({point, version}) => {
    const label = point === 'before' ? '验证前' : '验证后';
    return <details className="capture" key={point}>
      <summary>{label}捕获 · {label}文件改动 · {version.entries.length} 个变更</summary>
      <dl className="evidence-fields">
        <dt>基线版本</dt><dd><code>{version.baseRevision}</code></dd>
        <dt>HEAD</dt><dd><code>{version.headRevision}</code></dd>
        <dt>树版本</dt><dd><code>{version.resultTreeHash}</code></dd>
        <dt>清单 SHA-256</dt><dd><code>{version.manifestSha256}</code></dd>
        <dt>忽略规则</dt><dd>{version.ignoredPolicy}</dd>
      </dl>
      <div className="capture-content">
        <div><h4>捕获文件</h4>{version.entries.length ? <ul className="capture-files">{version.entries.map(entry =>
          <li key={entry.path}><small>{entry.op === 'delete' ? '删除' : '写入'}</small> <code>{entry.path}</code></li>
        )}</ul> : <p>文件清单为空</p>}</div>
        <DiffViewer diff={version.diff} label={`${label}文件改动`}/>
      </div>
    </details>;
  })}</>;
}

export function VerificationOutput({evidence, sealed, readable = true}: {
  evidence: RunEvidence | null; sealed?: boolean; readable?: boolean;
}) {
  return <>{(['stdout', 'stderr'] as const).map(stream =>
    <details key={stream}><summary>{sealed ? '封存验证' : '验证'} {stream}</summary>
      <pre>{!readable ? '封存证据不可用' : !evidence ? '尚未读取输出' :
        evidence.output.filter(row => row.stage === 'verification' && row.stream === stream).map(row => row.text).join('') || '尚无输出'}</pre>
    </details>
  )}</>;
}

export function PackageIdentity({context}: {context: ReviewContext | null}) {
  return context?.package ? <dl className="evidence-fields">
    <dt>封包 ID</dt><dd><code>{context.package.id}</code></dd>
    <dt>SHA-256</dt><dd><code>{context.package.sha256}</code></dd>
  </dl> : <p className="hint">尚未取得封包身份。</p>;
}

export function UnreviewedPackage({run, context, unavailable}: {
  run: Run; context: ReviewContext | null; unavailable: boolean;
}) {
  if (!canReadPackageRecord(run)) {
    return <p className="hint">{run.input_snapshot.execution?.review_identity
      ? '尚无人工决定。运行结束后可查看封包记录。' : '尚无人工决定。尚无封存交付物。'}</p>;
  }
  if (unavailable || !context) {
    return <>
      <p className={unavailable ? 'warning' : 'hint'}>{unavailable ? '当前封包记录无法确认。' : '正在读取封包记录…'}</p>
      {context?.package && <><p>上次读取的封包身份</p><PackageIdentity context={context}/></>}
    </>;
  }
  if (!context.package) return <p className="hint">尚无人工决定。尚无封存交付物。</p>;
  return <>
    <p>{run.terminal_reason === 'package_check_failed'
      ? '变更包已封存，重放检查未通过，未进入人工审核。' : '变更包已封存，未进入人工审核。'}</p>
    <details><summary>交付记录</summary><PackageIdentity context={context}/></details>
  </>;
}

export function OutputFrames({rows, label}: {rows?: RunEvidence['output']; label: string}) {
  return rows?.length ? <details><summary>{label} · {rows.length} 条</summary>{rows.map(row =>
    <div key={row.sequence}><small>{row.stage} · {row.stream}</small><pre>{row.text}</pre></div>)}</details> : null;
}

export function StageInspection({phase, run, evidence, stale, context, reviewUnavailable}: {
  phase: Phase; run: Run; evidence: RunEvidence | null; stale: boolean; context: ReviewContext | null; reviewUnavailable: boolean;
}) {
  const {task, execution} = run.input_snapshot;
  const inPhase = (stage: RunEvidence['stages'][number]['stage']) =>
    (phase === 'test' && stage !== 'agent') || (phase === 'agent' && stage === 'agent');
  const stages = evidence?.stages.filter(row => inPhase(row.stage));
  const output = evidence?.output.filter(row => inPhase(row.stage));
  return <section aria-label="阶段检查" className="stage-inspection">
    <h3>{phaseLabels[phase]} · 阶段检查</h3>
    {phase === 'prepare' && <>
      <p>{task.goal}</p><ul>{task.definition_of_done?.map((item, i) => <li key={i}>{item}</li>)}</ul>
      <p className="evidence-input">本次项目目录 <code>{task.repository_path}</code> · 第 {task.revision} 版要求</p>
      {execution?.base_revision && <p className="evidence-input">基线 <code>{execution.base_revision}</code></p>}
    </>}
    {phase === 'agent' && <>
      <p>{task.goal}</p>
      {execution && <p className="evidence-input">{execution.model} · 工作副本 <code>{execution.workspace_path}</code></p>}
      {run.execution_mode === 'mock' ? <p className="hint">本次执行为模拟，过程记录见输出。</p> :
        !stages?.length && <p className="hint">{stale ? '当前执行证据无法确认。' : evidence ? '尚无 Agent 阶段记录。' : '正在读取执行证据…'}</p>}
    </>}
    {phase === 'test' && <>
      <VerificationSummary run={run} evidence={evidence} stale={stale}/>
      {!!evidence?.captures.length && <dl className="evidence-fields">{evidence.captures.map(({point, version}) =>
        <React.Fragment key={point}><dt>{point === 'before' ? '验证前树版本' : '验证后树版本'}</dt><dd><code>{version.resultTreeHash}</code></dd></React.Fragment>)}</dl>}
    </>}
    {stages?.map(({stage, facts}) => <details key={stage}><summary>{stage} · 已记录阶段事实</summary><pre>{JSON.stringify(facts, null, 2)}</pre></details>)}
    <OutputFrames rows={output} label="本阶段输出"/>
    {(phase === 'review' || phase === 'complete') && (hasHumanReview(run) ? <>
      {context && reviewUnavailable && <p className="warning">以下为上次读取的审核记录，当前状态无法确认。</p>}
      <PackageIdentity context={context}/>
      {context ? <p>{context.decision ? context.decision.decision === 'accept' ? '已接受交付物' : '已拒绝本次结果' : '尚无人工决定。'}</p> :
        <p>{reviewUnavailable ? '当前审核记录无法确认。' : '正在读取审核记录…'}</p>}
      {phase === 'complete' && context?.delivery_integrity && <p>{reviewUnavailable ? '当前交付完整性无法确认。上次读取结果' : '交付物完整性'} · {({healthy:'完整', missing:'缺失', corrupt:'损坏'})[context.delivery_integrity.value]}</p>}
    </> : <UnreviewedPackage run={run} context={context} unavailable={reviewUnavailable}/>)}
  </section>;
}
