/** Tiny hyperscript helper. `on*` props become listeners; `value` is applied after children (for <select>). */
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  let value;
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'value') value = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k === 'data') Object.assign(el.dataset, v);
    else if (k in el) el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.flat(Infinity).filter((k) => k != null && k !== false));
  if (value !== undefined) el.value = value;
  return el;
}

/**
 * Track a pointer drag on window, so it survives the dragged element being re-rendered.
 */
export function drag(onMove, onUp) {
  const move = (ev) => onMove(ev);
  const up = (ev) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    onUp?.(ev);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}

let last = { key: null, time: 0 };
/** Manual double-click detection (elements are rebuilt between the two clicks). */
export function isDoubleClick(key) {
  const now = performance.now();
  const hit = last.key === key && now - last.time < 380;
  last = hit ? { key: null, time: 0 } : { key, time: now };
  return hit;
}
