// Status keyword glossary popup: hovering (mouse) or tapping / clicking (or pressing Enter / Space) on a keyword in a
// rich description — the `<$ba.stun>晕眩</>` term spans RichText draws with `data-term` (ui/gameComponents.js) — opens its
// official definition from data/terms.json (gamedata_const termDescriptionDict, tools/build-data.mjs buildTerms; translated
// like every data file). Definitions can mention other keywords, which open in the same popup. Click pins the popup;
// hover opens unpinned and closes ~180 ms after the pointer leaves both the keyword and popup. Closes on Esc (before the
// screen behind sees it), a tap elsewhere, scroll or resize.

import { useEffect, useRef, useState } from '../../vendor/hooks.module.js';
import { html } from './components.js';
import { RichText } from './gameComponents.js';
import { data, useData } from '../data.js';

const GAP = 6;
const HOVER_HIDE_MS = 180;

/** Where to put a popup of size w×h next to rect `r` inside a vw×vh viewport: below when it fits, else above. */
export function placeTip(r, w, h, vw, vh) {
  const left = Math.max(GAP, Math.min(r.left, vw - w - GAP));
  const below = r.bottom + GAP;
  const top = below + h <= vh - GAP ? below : Math.max(GAP, r.top - GAP - h);
  return { left, top };
}

/** Mount once near the root (main.js App). */
export function TermTipHost() {
  useData('terms');
  const [tip, setTip] = useState(null); // { id, rect, pinned }
  const openRef = useRef(false); // read by the key listener synchronously (Esc must not reach the screen behind)
  const pinnedRef = useRef(false);
  const activeElRef = useRef(null);
  openRef.current = !!tip;
  pinnedRef.current = !!tip?.pinned;
  const hoverTimer = useRef(null);
  const boxRef = useRef(null);
  const [pos, setPos] = useState(null);

  useEffect(() => {
    const clearHover = () => {
      if (hoverTimer.current) { clearTimeout(hoverTimer.current); hoverTimer.current = null; }
    };
    const open = (el, pinned) => {
      clearHover();
      activeElRef.current = el;
      const r = el.getBoundingClientRect();
      setPos(null);
      setTip({ id: el.dataset.term, rect: { left: r.left, top: r.top, bottom: r.bottom }, pinned });
    };
    const termOf = (node) => (node instanceof Element ? node.closest('[data-term]') : null);
    const hasTerm = (el) => !!(el && data.lookup('terms', el.dataset.term));

    const onClick = (e) => {
      const el = termOf(e.target);
      if (hasTerm(el)) {
        e.preventDefault();
        e.stopPropagation();
        open(el, true);
      } else if (!(e.target instanceof Element && e.target.closest('.term-tip'))) {
        clearHover();
        activeElRef.current = null;
        setTip(null);
      }
    };
    const onPointerOver = (e) => {
      if (e.pointerType !== 'mouse') return;
      if (e.target instanceof Element && e.target.closest('.term-tip')) { clearHover(); return; }
      const el = termOf(e.target);
      if (!hasTerm(el)) return;
      clearHover();
      if (!pinnedRef.current && !(activeElRef.current === el && openRef.current)) open(el, false);
    };
    const onPointerOut = (e) => {
      if (e.pointerType !== 'mouse' || pinnedRef.current) return;
      const fromTerm = termOf(e.target);
      const fromBox = e.target instanceof Element ? e.target.closest('.term-tip') : null;
      if (!fromTerm && !fromBox) return;
      const rel = e.relatedTarget instanceof Element ? e.relatedTarget : null;
      if (rel && (rel.closest('.term-tip') || (fromTerm && rel.closest('[data-term]') === fromTerm) || hasTerm(termOf(rel)))) return;
      clearHover();
      hoverTimer.current = setTimeout(() => {
        hoverTimer.current = null;
        setTip((cur) => {
          if (cur && !cur.pinned) { activeElRef.current = null; return null; }
          return cur;
        });
      }, HOVER_HIDE_MS);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        if (openRef.current) {
          e.preventDefault(); e.stopImmediatePropagation();
          clearHover(); activeElRef.current = null; openRef.current = false; pinnedRef.current = false; setTip(null);
        }
        return;
      }
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const el = termOf(e.target);
      if (hasTerm(el)) { e.preventDefault(); e.stopPropagation(); open(el, true); }
    };
    const close = () => { clearHover(); activeElRef.current = null; setTip(null); };
    document.addEventListener('click', onClick, true);
    document.addEventListener('pointerover', onPointerOver, true);
    document.addEventListener('pointerout', onPointerOut, true);
    // window capture, registered at app start: before the screens' own window-capture Esc handlers (loadout.js)
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      clearHover();
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('pointerover', onPointerOver, true);
      document.removeEventListener('pointerout', onPointerOut, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, []);

  // measure, then place inside the viewport
  useEffect(() => {
    const box = boxRef.current;
    if (!tip || !box) return;
    setPos(placeTip(tip.rect, box.offsetWidth, box.offsetHeight, window.innerWidth, window.innerHeight));
  }, [tip]);

  const term = tip ? data.lookup('terms', tip.id) : null;
  if (!term) return null;
  const style = pos ? `left:${pos.left}px;top:${pos.top}px` : 'left:0;top:0;visibility:hidden';
  return html`<div ref=${boxRef} class="term-tip" role="tooltip" style=${style}>
    <div class="term-tip__name">${term.name}</div>
    <${RichText} text=${term.desc} class="term-tip__desc" />
  </div>`;
}
