import { validateVerificationInvocation } from '../runtime/verification-invocation.mjs';
import {
  ApiError,
  type TaskInput,
  type FrozenVerification,
  type VerificationSelection,
} from './contracts.js';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { workCheck, workCheckArgs } from './work-output.js';
import { sha256File, verificationProgram } from './execution-profile.js';
export const verificationEnvironment = [
  'PATH',
  'HOME',
  'TMPDIR',
  'LANG',
  'SystemRoot',
  'WINDIR',
  'TEMP',
  'TMP',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'PATHEXT',
  'COMSPEC',
  'ProgramFiles',
  'ProgramFiles(x86)',
  'ProgramData',
  'NUMBER_OF_PROCESSORS',
  'PROCESSOR_ARCHITECTURE',
];
export function parseVerificationSelection(input: Record<string, unknown>): VerificationSelection {
  if (input.verify !== undefined && typeof input.verify !== 'boolean')
    throw new ApiError(400, 'INVALID_INPUT', 'verify 必须是布尔值');
  if (input.verify === true) {
    if (!Number.isSafeInteger(input.expected_task_revision) || Number(input.expected_task_revision) < 1)
      throw new ApiError(400, 'INVALID_INPUT', '执行验证需要当前所见 Task revision');
    return { verify: true, expected_task_revision: Number(input.expected_task_revision) };
  }
  if (input.expected_task_revision !== undefined)
    throw new ApiError(400, 'INVALID_INPUT', '仅执行验证时提供 Task revision');
  return { verify: false };
}
export function freezeVerification(task: Pick<TaskInput, 'verification_draft'>): FrozenVerification {
  if (!task.verification_draft) throw new ApiError(400, 'INVALID_INPUT', '本次工作不接受预设命令');
  const command = task.verification_draft.command;
  const timeout = task.verification_draft.timeout_seconds * 1000;
  if (
    !Number.isSafeInteger(timeout) ||
    timeout < 1000 ||
    timeout > 3600000 ||
    !command.trim() ||
    command.includes('\0') ||
    Buffer.byteLength(command) > 16000
  )
    throw new ApiError(400, 'INVALID_INPUT', '验证命令或超时超出当前范围');
  const execution = verificationCommand(command);
  const program = execution.mode === 'argv' ? execution.program : execution.shell_path;
  const frozen: FrozenVerification = {
    verification_invocation_v0: {
      execution,
      cwd_binding: 'assigned_workspace',
      env: {
        inheritance_policy: 'allowlist',
        inherit_names: verificationEnvironment,
        overrides: {},
        unset: [],
      },
      timeout_ms: timeout,
      output: { stdout: 'separate ordered frames', stderr: 'separate ordered frames' },
      cancel: 'runner_owned_process_containment',
    },
    program_sha256: sha256File(program),
    requested_command: command,
  };
  validateVerificationInvocation(frozen);
  return frozen;
}

type Command = FrozenVerification['verification_invocation_v0']['execution'];
function verificationCommand(command: string): Command {
  if (command === workCheck)
    return { mode: 'argv', program: verificationProgram(), argv: [...workCheckArgs] };
  const script = /^node ([\w.-]+\.c?js)$/.exec(command);
  const inline = /^node -e "([^"\r\n$]+)"$/.exec(command);
  if (script || inline) {
    return { mode: 'argv', program: process.execPath, argv: script ? [script[1]!] : ['-e', inline![1]!] };
  }
  const win = process.platform === 'win32';
  const shell = win
    ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    : '/bin/sh';
  let interpreter;
  try {
    interpreter = realpathSync(shell);
  } catch {
    throw new ApiError(400, 'SHELL_UNAVAILABLE', '该自定义验证命令需要本机脚本解释器，请检查命令。');
  }
  return {
    mode: 'shell',
    shell_path: interpreter,
    shell_argv_prefix: win ? ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command'] : ['-c'],
    command: win ? shellCommand(command) : command,
    command_encoding: 'utf-8',
  };
}
function shellCommand(command: string) {
  return `$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false); [Console]::InputEncoding=[System.Text.UTF8Encoding]::new($false); $OutputEncoding=[Console]::OutputEncoding; $global:LASTEXITCODE=0; & {\n${command}\n}; $commandOk=$?; if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}; if(-not $commandOk){exit 1}; exit 0`;
}
