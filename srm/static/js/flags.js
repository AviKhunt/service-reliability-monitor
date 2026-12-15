// International signal flags. Ships really use them, and these three mean what we need.

import { box, svg } from "./dom.js";

const YELLOW = "#ffcb1f";
const RED = "#d8322a";
const BLUE = "#1f5fbf";
const WHITE = "#ffffff";

const shape = (fill, points) => svg("polygon", { fill, points });

// Drawn on a field of 30 by 24.
const DRAWINGS = {
  Q: () => [box(YELLOW, 0, 0, 30, 24)],
  D: () => [box(YELLOW, 0, 0, 30, 24), box(BLUE, 0, 6, 30, 12)],
  F: () => [box(WHITE, 0, 0, 30, 24), shape(RED, "15,0 30,12 15,24 0,12")],
  S: () => [box(WHITE, 0, 0, 30, 24), box(BLUE, 9, 6, 12, 12)],
  R: () => [box(RED, 0, 0, 30, 24), box(YELLOW, 12, 0, 6, 24), box(YELLOW, 0, 9, 30, 6)],
  M: () => [
    box(BLUE, 0, 0, 30, 24),
    svg("path", { d: "M0 0 30 24M30 0 0 24", stroke: WHITE, "stroke-width": 5 }),
  ],
};

export const STATE_FLAGS = { up: "Q", slow: "D", down: "F" };

// What the code book says about them.
export const MEANINGS = {
  Q: "My vessel is healthy",
  D: "Keep clear of me, I am maneuvering with difficulty",
  F: "I am disabled, communicate with me",
};

export function drawFlag(letter) {
  const group = svg("g", { class: "flag", "data-flag": letter ?? "" });
  if (letter) group.append(...DRAWINGS[letter]());
  return group;
}

// A flag as a small picture of its own, for use in text.
export function flagIcon(letter, label) {
  const picture = svg("svg", { class: "flag-icon", viewBox: "0 0 30 24" }, drawFlag(letter));
  if (label) {
    picture.setAttribute("role", "img");
    picture.setAttribute("aria-label", label);
  } else {
    picture.setAttribute("aria-hidden", "true");
  }
  return picture;
}
