// One visible read at a time. A write or a visibility change supersedes the
// whole batch, including slow siblings of a rejected Promise.all.
export function pollVisible(
  read: (signal: AbortSignal, resumed: boolean) => Promise<number | void>,
  retry: (error: unknown) => number,
  pause?: () => void,
) {
  let timer: number | undefined;
  let request: AbortController | undefined;
  let disposed = false;

  async function refresh(resumed = false) {
    window.clearTimeout(timer);
    request?.abort();
    if (disposed || document.hidden) return;

    const current = new AbortController();
    request = current;
    let delay;
    try {
      delay = await read(current.signal, resumed);
      if (current.signal.aborted) return;
    } catch (error) {
      if (current.signal.aborted) return;
      current.abort();
      delay = retry(error);
    }
    if (delay) timer = window.setTimeout(refresh, delay);
    else stop();
  }

  function onVisibility() {
    if (document.hidden) pause?.();
    void refresh(true);
  }

  function stop() {
    disposed = true;
    window.clearTimeout(timer);
    request?.abort();
    document.removeEventListener('visibilitychange', onVisibility);
  }

  document.addEventListener('visibilitychange', onVisibility);
  void refresh();
  return { refresh, stop };
}
