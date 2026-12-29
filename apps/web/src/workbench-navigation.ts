import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { readRoute, projectHref } from './work-location';

type Route = ReturnType<typeof readRoute>;
export type Selection = Route['selection'];
type Destination = { selection: Selection; href: string; index?: number } | 'close-editor';

export function useWorkbenchNavigation(
  dirty: boolean,
  saving: boolean,
  resetEditor: (destination: Selection) => void,
  onLeave: (changedTask: boolean) => void,
  onRouteChange: () => void,
) {
  const [route, setRoute] = useState(readRoute);
  const { selection } = route;
  const [pending, setPending] = useState<Destination | null>(null);
  const index = useRef<number>(history.state?.workbenchIndex ?? 0);
  const restoring = useRef(false);
  const allowedIndex = useRef<number | null>(null);
  const state = useRef({ dirty, saving, selection, pending, onLeave, onRouteChange });
  useLayoutEffect(() => {
    state.current = { dirty, saving, selection, pending, onLeave, onRouteChange };
  });

  function select(nextRoute: Route) {
    const next = nextRoute.selection;
    const current = state.current;
    const changedTask = current.selection.taskId !== next.taskId;
    if (changedTask || current.selection.runId !== next.runId) current.onLeave(changedTask);
    current.onRouteChange();
    setRoute(nextRoute);
  }

  useEffect(() => {
    history.replaceState({ ...history.state, workbenchIndex: index.current }, '');
    function restore() {
      const nextRoute = readRoute();
      const next = nextRoute.selection;
      let nextIndex = history.state?.workbenchIndex;
      if (typeof nextIndex !== 'number') {
        // An address-bar hash edit creates an entry outside our navigation buttons.
        nextIndex = index.current + 1;
        history.replaceState({ ...history.state, workbenchIndex: nextIndex }, '');
      }
      if (restoring.current && nextIndex === index.current) {
        restoring.current = false;
        return;
      }
      const current = state.current;
      const leavesDraft =
        current.dirty && (next.taskId !== current.selection.taskId || next.runId !== current.selection.runId);
      if ((current.saving || leavesDraft) && allowedIndex.current !== nextIndex) {
        restoring.current = true;
        history.go(index.current - nextIndex);
        if (!current.saving) setPending({ selection: next, index: nextIndex, href: location.href });
        return;
      }
      allowedIndex.current = null;
      index.current = nextIndex;
      select(nextRoute);
    }
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);

  useEffect(() => {
    if (!dirty) return;
    const protect = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', protect);
    return () => window.removeEventListener('beforeunload', protect);
  }, [dirty]);

  function commit(destination: Destination) {
    if (destination === 'close-editor') return;
    if (destination.index !== undefined) {
      allowedIndex.current = destination.index;
      history.go(destination.index - index.current);
    } else {
      const url = new URL(destination.href, location.href);
      if (url.href !== location.href) {
        history.pushState({ ...history.state, workbenchIndex: ++index.current }, '', url);
      }
      select(readRoute(url));
    }
  }
  function visit(href: string, saved = false) {
    const current = state.current;
    // A delayed start response belongs to the visit that initiated it.
    if (current.selection !== selection || current.pending) return false;
    const { selection: next } = readRoute(new URL(href, location.href));
    const { taskId, runId } = next;
    const destination = { selection: next, href };
    if (
      !saved &&
      (current.saving || (current.dirty && (taskId !== selection.taskId || runId !== selection.runId)))
    ) {
      if (!current.saving) setPending(destination);
      return false;
    }
    commit(destination);
    return true;
  }
  function navigate(taskId: string, runId = '', saved = false) {
    return visit(projectHref(taskId, runId), saved);
  }
  function proceed() {
    if (!pending) return;
    resetEditor(pending === 'close-editor' ? selection : pending.selection);
    commit(pending);
    setPending(null);
  }
  return {
    route,
    visit,
    selection,
    navigate,
    pending,
    proceed,
    stay: () => setPending(null),
    closeEditor: () => (dirty ? setPending('close-editor') : resetEditor(selection)),
  };
}
