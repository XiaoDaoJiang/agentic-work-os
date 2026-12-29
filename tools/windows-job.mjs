import { dlopen } from 'node:ffi';

// Descendants inherit job membership, never the handle that keeps the job alive.
export function createJob() {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Windows x64 required');
  const ptr = 'pointer',
    u32 = 'uint32',
    buf = 'buffer';
  const api = (result, ...args) => ({ return: result, arguments: args });
  const { functions: win } = dlopen('kernel32.dll', {
    GetCurrentProcess: api(ptr),
    CreateJobObjectW: api(ptr, ptr, ptr),
    SetInformationJobObject: api(u32, ptr, u32, buf, u32),
    AssignProcessToJobObject: api(u32, ptr, ptr),
    QueryInformationJobObject: api(u32, ptr, u32, buf, u32, ptr),
    OpenProcess: api(ptr, u32, u32, u32),
    IsProcessInJob: api(u32, ptr, ptr, buf),
    TerminateProcess: api(u32, ptr, u32),
    CloseHandle: api(u32, ptr),
  });
  const job = win.CreateJobObjectW(0n, 0n);
  // Win64 JOBOBJECT_EXTENDED_LIMIT_INFORMATION, BasicLimitInformation.LimitFlags.
  const limits = Buffer.alloc(144);
  limits.writeUInt32LE(0x2000, 16); // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
  if (
    !job ||
    !win.SetInformationJobObject(job, 9, limits, limits.length) ||
    !win.AssignProcessToJobObject(job, win.GetCurrentProcess())
  ) {
    throw new Error('Cannot isolate runner');
  }
  function members() {
    // JobObjectBasicProcessIdList contains two DWORDs followed by ULONG_PTRs.
    const ids = Buffer.alloc(8 + 4096 * 8);
    if (!win.QueryInformationJobObject(job, 3, ids, ids.length, 0n)) throw new Error('Cannot inspect job');
    const count = ids.readUInt32LE(4);
    if (count !== ids.readUInt32LE(0) || !count || count > 4096) throw new Error('Incomplete job list');
    const pids = Array.from({ length: count }, (_, i) => Number(ids.readBigUInt64LE(8 + 8 * i)));
    if (!pids.includes(process.pid)) throw new Error('Missing job owner');
    return pids.filter((pid) => pid !== process.pid);
  }
  return {
    empty: () => members().length === 0,
    terminateChildren() {
      let failed = false;
      for (const pid of members()) {
        const handle = win.OpenProcess(0x1001, 0, pid); // QUERY_LIMITED_INFORMATION | TERMINATE
        if (!handle) {
          failed = true;
          continue;
        }
        try {
          // Recheck membership on the open handle in case Windows recycled the PID.
          const belongs = Buffer.alloc(4);
          if (
            !win.IsProcessInJob(handle, job, belongs) ||
            !belongs.readUInt32LE() ||
            !win.TerminateProcess(handle, 1)
          )
            failed = true;
        } finally {
          win.CloseHandle(handle);
        }
      }
      if (failed && members().length) throw new Error('Job termination not confirmed');
    },
  };
}
