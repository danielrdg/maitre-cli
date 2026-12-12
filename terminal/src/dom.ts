// How the page makes elements: by name, with text as text.
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  // append() makes a text node of a string.
  el.append(...children);
  return el;
}
