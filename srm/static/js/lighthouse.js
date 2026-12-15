// Modeled on the Long Beach Light: a plain concrete block on six columns, lamp on the flat roof.

import { box, svg } from "./dom.js";

export function drawLighthouse(x, y, scale, { lit = true } = {}) {
  const white = "#eef3f6";
  const shade = "#b9c7d3";
  const glass = "#27456f";
  return svg(
    "g",
    { transform: `translate(${x} ${y}) scale(${scale})` },
    ...[-30, 4, 38].map((column) => box("#8497a9", column - 8, -36, 9, 40)),
    ...[-48, -8, 32].map((column) => box(shade, column, -36, 15, 42)),
    box(white, -58, -44, 116, 9),
    box(white, -48, -122, 96, 78),
    box(shade, 22, -122, 26, 78),
    box("#93a6b7", -48, -97, 96, 2),
    box("#93a6b7", -48, -71, 96, 2),
    ...[-36, -14, 8].flatMap((column) => [box(glass, column, -114, 10, 11), box(glass, column, -90, 10, 13)]),
    box(glass, -10, -64, 16, 20),
    box(white, -27, -142, 54, 20),
    box(shade, 12, -142, 15, 20),
    svg("path", {
      d: "M-27 -142V-150H27V-142M-9 -150V-142M9 -150V-142",
      stroke: white,
      "stroke-width": 1.6,
      fill: "none",
    }),
    box(lit ? "#ffe9a3" : "#6f8aa5", -8, -164, 16, 16),
    box(white, -11, -169, 22, 6),
  );
}

// The same light in the morning, for the end of the page.
export function drawMorning(scene) {
  const waves = [[30, 226, 46], [128, 244, 30], [214, 222, 38], [60, 268, 60], [196, 262, 34], [356, 240, 30]];
  scene.append(
    box("#a9cfea", 0, 0, 420, 90),
    box("#c6e0ee", 0, 90, 420, 60),
    box("#f6e3bd", 0, 150, 420, 46),
    svg("circle", { cx: 92, cy: 178, r: 24, fill: "#ffcb1f" }),
    box("#3f7fbf", 0, 196, 420, 40),
    box("#2f6aa9", 0, 236, 420, 64),
    svg("path", {
      d: waves.map(([x, y, length]) => `M${x} ${y}h${length}`).join(""),
      stroke: "#8cb8de",
      "stroke-width": 2.5,
    }),
    svg("path", { d: "M74 204h36M80 212h24", stroke: "#ffe08a", "stroke-width": 3 }),
    svg("polygon", {
      points: "176,300 206,276 232,282 262,262 300,268 338,258 372,272 396,268 420,282 420,300",
      fill: "#5d6f80",
    }),
    svg("polygon", { points: "214,300 240,284 268,300", fill: "#788a9b" }),
    svg("polygon", { points: "352,300 378,282 408,300", fill: "#788a9b" }),
    drawLighthouse(304, 266, 1.22, { lit: false }),
  );
}
