import { useLayoutEffect, type RefObject } from 'react';
import { RUNNING_SECTION } from './nav';
import { matchScreen } from './router';

/** S-BTN-464: only application navigation moves the viewport. A history entry, not its URL,
 * owns its scroll position; only the fixed Running fragment can request delayed focus. */
export function usePagePosition(main: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const area = main.current;
    if (!area) return;
    const history = window.history;
    const previousRestoration = history.scrollRestoration;
    history.scrollRestoration = 'manual';
    const positions = new Map<string, number>();
    const entry = (): string => {
      const current = history.state?.batonEntry;
      if (typeof current === 'string') return current;
      const key = String(performance.timeOrigin + performance.now());
      history.replaceState({ ...history.state, batonEntry: key }, '');
      return key;
    };
    let active = entry();
    let path = window.location.pathname;
    let pending = false;
    let cancel = () => {};
    const save = () => { if (!pending) positions.set(active, window.scrollY); };
    const place = (kind: 'initial' | 'navigate' | 'popstate') => {
      const priorPath = path;
      const next = entry();
      if (kind === 'popstate' && next !== active) save();
      path = window.location.pathname;
      active = next;
      const routeChanged = priorPath !== path;
      const running = window.location.hash === `#${RUNNING_SECTION}` && matchScreen(path)?.screen.id === 'repository/board';
      const saved = kind === 'popstate' ? positions.get(next) : undefined;
      // Same-page query updates must not cancel an in-flight placement or move the input.
      if (!routeChanged && !running && kind !== 'initial' && saved === undefined) return;
      cancel();
      if (routeChanged && saved === undefined && !running) window.scrollTo(0, 0);
      if (kind === 'initial' && !running) return;
      const focus = routeChanged || running;
      let frame = 0;
      pending = true;
      const apply = () => {
        const heading = running ? area.querySelector<HTMLElement>(`#${RUNNING_SECTION}`) : area.querySelector<HTMLElement>('h1');
        const target = heading ?? (area.querySelector('[role="alert"]') ? area.querySelector<HTMLElement>('h1') ?? area : null);
        if (focus && !target) return;
        if (saved !== undefined && saved > 0 && saved > document.documentElement.scrollHeight - window.innerHeight) return;
        if (focus && target) {
          target.tabIndex = -1;
          target.focus({ preventScroll: true });
        }
        if (saved !== undefined) window.scrollTo(0, saved);
        else if (running && heading) heading.scrollIntoView?.();
        cancel();
        save();
      };
      const schedule = () => {
        window.cancelAnimationFrame(frame);
        frame = window.requestAnimationFrame(apply);
      };
      const changes = new MutationObserver(schedule);
      changes.observe(area, { childList: true, subtree: true });
      const size = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
      size?.observe(area);
      cancel = () => {
        changes.disconnect();
        size?.disconnect();
        window.cancelAnimationFrame(frame);
        pending = false;
      };
      schedule();
    };
    const go = () => place('navigate');
    const back = () => place('popstate');
    const interact = () => { if (pending) { cancel(); save(); } };
    window.addEventListener('baton:before-navigate', save);
    window.addEventListener('baton:navigate', go);
    window.addEventListener('popstate', back);
    window.addEventListener('scroll', save);
    window.addEventListener('wheel', interact);
    window.addEventListener('pointerdown', interact);
    window.addEventListener('keydown', interact);
    place('initial');
    return () => {
      cancel();
      history.scrollRestoration = previousRestoration;
      window.removeEventListener('baton:before-navigate', save);
      window.removeEventListener('baton:navigate', go);
      window.removeEventListener('popstate', back);
      window.removeEventListener('scroll', save);
      window.removeEventListener('wheel', interact);
      window.removeEventListener('pointerdown', interact);
      window.removeEventListener('keydown', interact);
    };
  }, [main]);
}
