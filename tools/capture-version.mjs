const devNull = process.platform === 'win32' ? 'NUL' : '/dev/null';
import { writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { captureWorkspaceVersion } from '../apps/server/runtime/git-result-tree.mjs';
const [workspace,baseRevision,source,output]=process.argv.slice(2);
const env={...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:devNull,GIT_TERMINAL_PROMPT:'0'};
const git=args=>execFileSync('git',['-c','core.fsmonitor=false','-c','core.hooksPath='+devNull,'-C',source,...args],{env,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:8*1024*1024}).trim();
try {
 if(git(['rev-parse','HEAD'])!==baseRevision||git(['status','--porcelain','--untracked-files=all'])) throw new Error('source baseline drift');
 const capture=await captureWorkspaceVersion({workspace,baseRevision});
 const result={...capture,entries:capture.entries.map(({bytes: _bytes,...entry})=>entry)};
 const envelope={version:result,payload:capture.entries.map(({bytes,...entry})=>({...entry,...(bytes?{content_base64:bytes.toString('base64')}: {})}))};
 const serialized=JSON.stringify(envelope);if(Buffer.byteLength(serialized)>24*1024*1024) throw new Error('capture output size limit exceeded');
 if(git(['rev-parse','HEAD'])!==baseRevision||git(['status','--porcelain','--untracked-files=all'])) throw new Error('source baseline drift');
 writeFileSync(output,serialized,{flag:'wx'});
 console.log('capture complete');
} catch(error) { console.error(error.message);process.exitCode=1; }
