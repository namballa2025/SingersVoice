/**
 * The stage's cautions folded behind one small orange warning triangle (16 Dec 19:23 — the owner: the two-line
 * notices "Your microphone is quiet…", "Sit back a little…" were on the stage all the time): the triangle stands
 * where the notices would, with their number; a tap opens them in place; they close by themselves after
 * `AUTO_CLOSE_MS`, or on the next tap. Nothing at all while there is no caution — the notices inside decide for
 * themselves whether they have anything to say (they render nothing otherwise), and the fold counts what is there.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';

export const AUTO_CLOSE_MS = 5000;

export const IcCaution = (props: { size?: number }) => (
  <svg width={props.size ?? 18} height={props.size ?? 18} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M12 3.5 2.5 20h19z" fill="currentColor" fill-opacity="0.18" />
    <path d="M12 9v5" />
    <path d="M12 17.2v.3" />
  </svg>
);

export function Cautions(props: { children: ComponentChildren }) {
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  // What is there to say, counted after every render (a notice that has nothing to say renders nothing) — and whenever a
  // notice inside appears or goes on its own (the microphone's notices follow the engine's signals and render by
  // themselves, without this fold re-rendering): the list is watched.
  useLayoutEffect(() => {
    const n = list.current?.childElementCount ?? 0;
    if (n !== count) setCount(n);
  });
  useEffect(() => {
    const el = list.current;
    if (!el || typeof MutationObserver === 'undefined') return;
    const mo = new MutationObserver(() => setCount(el.childElementCount));
    mo.observe(el, { childList: true });
    return () => mo.disconnect();
  }, []);
  useEffect(() => {
    if (count === 0 && open) setOpen(false);
  }, [count, open]);
  // Open, the cautions close by themselves after a while.
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => setOpen(false), AUTO_CLOSE_MS);
    return () => clearTimeout(t);
  }, [open]);
  return (
    <>
      {count > 0 && (
        <button class={`caution-toggle${open ? ' open' : ''}`} type="button" data-cautions={count} data-cautions-open={open ? '1' : '0'} aria-expanded={open} aria-label={`${count} caution${count === 1 ? '' : 's'}${open ? ' — tap to close' : ' — tap to read'}`} title={open ? 'Close' : `${count} caution${count === 1 ? '' : 's'} — tap to read`} onClick={() => setOpen((o) => !o)}>
          <IcCaution size={18} />
          {count > 1 && <span class="caution-count">{count}</span>}
        </button>
      )}
      <div class="cautions" ref={list} data-cautions-list hidden={!open}>
        {props.children}
      </div>
    </>
  );
}
