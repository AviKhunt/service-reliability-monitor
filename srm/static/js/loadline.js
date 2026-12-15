// A piece of a ship's hull with its load line, the mark that shows how deep a ship may lie in
// the water. Every failure lets the water rise. At the line, the error budget is used up.

import { box, clamp, mix, svg } from "./dom.js";

const LINE = 78;

export class LoadLine {
  // The water moves between these two heights of the picture, which is 120 wide.
  constructor(picture, { lowest, highest }) {
    this.lowest = lowest;
    this.highest = highest;
    this.water = svg("path", { class: "load-water" });
    picture.append(
      box("#8c2320", 0, 0, 120, 170),
      box("#1d2126", 0, 0, 120, 26),
      svg("path", { d: "M20 0V170M70 0V170M0 60H120M0 116H120", stroke: "#6d1916", "stroke-width": 2 }),
      svg("circle", { cx: 60, cy: LINE, r: 20, stroke: "#fff", "stroke-width": 5, fill: "none" }),
      svg("path", { d: `M26 ${LINE}H94`, stroke: "#fff", "stroke-width": 5 }),
      this.water,
    );
  }

  // used: 0 is nothing lost, 1 is everything the goal allows
  show(used) {
    const level = clamp(mix(this.lowest, LINE, used), this.highest, this.lowest);
    if (Math.abs(level - (this.level ?? 0)) < 0.3) return;
    this.level = level;
    this.water.setAttribute("d", `M0 ${level}q15 -7 30 0t30 0t30 0t30 0V170H0Z`);
  }
}
