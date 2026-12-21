/** Progressive enhancement for the <details> menu: close on link, Escape and outside click. */
const menu = document.querySelector<HTMLDetailsElement>('[data-menu]');
if (menu) {
  menu.addEventListener('click', (e) => { if (e.target instanceof Element && e.target.closest('a')) menu.open = false; });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && menu.open) { menu.open = false; menu.querySelector('summary')?.focus(); }
  });
  document.addEventListener('click', (e) => { if (menu.open && e.target instanceof Node && !menu.contains(e.target)) menu.open = false; });
}

/**
 * In-page anchors: off-screen chapters use content-visibility (estimated heights), so a plain
 * jump can land short once those chapters render. Scroll, then settle exactly on the target.
 */
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
/** Only the latest jump may settle: a quick second click must not be pulled back to the first target. */
let pending: AbortController | undefined;
document.addEventListener('click', (e) => {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>('a[href*="#"]') : null;
  if (!a || a.origin !== location.origin || a.pathname !== location.pathname || !a.hash) return;
  const target = document.getElementById(decodeURIComponent(a.hash.slice(1)));
  if (!target) return;
  e.preventDefault();
  history.pushState(null, '', a.hash);
  // Keep keyboard focus with the destination (e.g. the skip link moves focus into <main>).
  if (target.hasAttribute('tabindex')) target.focus({ preventScroll: true });
  const offset = () => parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
  const go = (behavior: ScrollBehavior) => window.scrollTo({ top: target.getBoundingClientRect().top + window.scrollY - offset(), behavior });
  go(reduceMotion.matches ? 'auto' : 'smooth');
  pending?.abort();
  const jump = new AbortController();
  pending = jump;
  let tries = 0;
  const settle = () => {
    if (jump.signal.aborted) return;
    const drift = Math.abs(target.getBoundingClientRect().top - offset());
    if (drift > 4 && tries++ < 4) { go('auto'); requestAnimationFrame(() => requestAnimationFrame(settle)); }
  };
  if ('onscrollend' in window) window.addEventListener('scrollend', settle, { once: true, signal: jump.signal });
  else setTimeout(settle, 900);
});
