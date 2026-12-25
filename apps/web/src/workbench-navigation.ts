import {useEffect, useLayoutEffect, useRef, useState} from 'react';

export type Selection = {taskId: string; runId: string};
type Destination = {selection: Selection; index?: number} | 'close-editor';

function readSelection(): Selection {
  const query = new URLSearchParams(location.hash.slice(1));
  return {taskId: query.get('task') ?? '', runId: query.get('run') ?? ''};
}

function hashFor({taskId, runId}: Selection) {
  const query = new URLSearchParams();
  if (taskId) query.set('task', taskId);
  if (runId) query.set('run', runId);
  return '#' + query;
}

export function useWorkbenchNavigation(
  dirty: boolean,
  saving: boolean,
  resetEditor: (destination: Selection) => void,
  onLeave: (changedTask: boolean) => void,
) {
  const [selection, setSelection] = useState(readSelection);
  const [pending, setPending] = useState<Destination | null>(null);
  const index = useRef<number>(history.state?.workbenchIndex ?? 0);
  const restoring = useRef(false);
  const allowedIndex = useRef<number | null>(null);
  const state = useRef({dirty, saving, selection, pending, onLeave});
  useLayoutEffect(() => {state.current = {dirty, saving, selection, pending, onLeave};});

  function select(next: Selection) {
    const current = state.current;
    const changedTask = current.selection.taskId !== next.taskId;
    if (changedTask || current.selection.runId !== next.runId) current.onLeave(changedTask);
    setSelection(next);
  }

  useEffect(() => {
    history.replaceState({...history.state, workbenchIndex: index.current}, '');
    function onHashChange() {
      const next = readSelection();
      let nextIndex = history.state?.workbenchIndex;
      if (typeof nextIndex !== 'number') {
        // An address-bar hash edit creates an entry outside our navigation buttons.
        nextIndex = index.current + 1;
        history.replaceState({...history.state, workbenchIndex: nextIndex}, '');
      }
      if (restoring.current && nextIndex === index.current) {
        restoring.current = false;
        return;
      }
      const current = state.current;
      const leavesDraft = current.dirty && (next.taskId !== current.selection.taskId || next.runId !== current.selection.runId);
      if ((current.saving || leavesDraft) && allowedIndex.current !== nextIndex) {
        restoring.current = true;
        history.go(index.current - nextIndex);
        if (!current.saving) setPending({selection: next, index: nextIndex});
        return;
      }
      allowedIndex.current = null;
      index.current = nextIndex;
      select(next);
    }
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    if (!dirty) return;
    const protect = (event: BeforeUnloadEvent) => {event.preventDefault(); event.returnValue = '';};
    window.addEventListener('beforeunload', protect);
    return () => window.removeEventListener('beforeunload', protect);
  }, [dirty]);

  function commit(destination: Destination) {
    if (destination === 'close-editor') return;
    if (destination.index !== undefined) {
      allowedIndex.current = destination.index;
      history.go(destination.index - index.current);
    } else {
      const hash = hashFor(destination.selection);
      if (location.hash !== hash) {
        history.pushState({workbenchIndex: ++index.current}, '', hash);
      }
      select(destination.selection);
    }
  }
  function navigate(taskId: string, runId = '', saved = false) {
    const current = state.current;
    // A delayed start response belongs to the visit that initiated it.
    if (current.selection !== selection || current.pending) return false;
    const destination = {selection: {taskId, runId}};
    if (!saved && (current.saving || current.dirty && (taskId !== selection.taskId || runId !== selection.runId))) {
      if (!current.saving) setPending(destination);
      return false;
    }
    commit(destination);
    return true;
  }
  function proceed() {
    if (!pending) return;
    resetEditor(pending === 'close-editor' ? selection : pending.selection);
    commit(pending);
    setPending(null);
  }
  return {selection, navigate, pending, proceed, stay: () => setPending(null),
    closeEditor: () => dirty ? setPending('close-editor') : resetEditor(selection)};
}
