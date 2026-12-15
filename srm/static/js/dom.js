// Small helpers for building HTML and SVG. Names and URLs come from the API, so text only
// ever enters the page as text.

const SVG = "http://www.w3.org/2000/svg";

function fill(node, attributes, children) {
  for (const [name, value] of Object.entries(attributes)) {
    if (name === "text") node.textContent = value;
    else node.setAttribute(name, value);
  }
  node.append(...children);
  return node;
}

export const $ = (id) => document.getElementById(id);

export const html = (tag, attributes = {}, ...children) =>
  fill(document.createElement(tag), attributes, children);

export const svg = (tag, attributes = {}, ...children) =>
  fill(document.createElementNS(SVG, tag), attributes, children);

// A rectangle, which most of the drawings consist of.
export const box = (fill, x, y, width, height) => svg("rect", { fill, x, y, width, height });

// Only touches the page when the words change, so screen readers do not repeat themselves.
export function say(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

export const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
export const mix = (from, to, share) => from + (to - from) * share;

// Random numbers that come out the same every time, so the scenery does not change on a resize.
export function seeded(seed) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
}

export const calm = matchMedia("(prefers-reduced-motion: reduce)");

// Calls draw(seconds since the last frame) while the element is on screen and the tab is open.
export function animate(element, draw) {
  let visible = false;
  let last = 0;
  const frame = (now) => {
    if (!visible || document.hidden) {
      last = 0;
      return;
    }
    draw(last ? Math.min(0.1, (now - last) / 1000) : 0, now / 1000);
    last = now;
    requestAnimationFrame(frame);
  };
  const start = () => visible && !document.hidden && requestAnimationFrame(frame);
  new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting === visible) return;
    visible = entry.isIntersecting;
    start();
  }).observe(element);
  document.addEventListener("visibilitychange", start);
}
