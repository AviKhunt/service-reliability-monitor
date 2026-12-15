// The live scene: a harbor at night. Every service is a ship, and the visitor steers the light.
//
//   distance from shore   how long the service takes to answer
//   signal flag           healthy, slow or down
//
// Left alone, the light visits one ship after the other.

import { $, animate, box, calm, clamp, html, mix, seeded, svg } from "./dom.js";
import { drawShip } from "./ships.js";
import { milliseconds, percent, STATE_WORDS, WINDOW_NAMES } from "./format.js";
import { drawLighthouse } from "./lighthouse.js";

const HALF_BEAM = 0.07; // radians
const VISIT_SECONDS = 3.2;
const ARRIVAL_SECONDS = 2.6; // the same as in style.css, plus the last ship's delay
const HAND_BACK_SECONDS = 4; // after the visitor's last move the light continues by itself

// Near shore answers within 10 ms, the horizon is one second away.
const distance = (latency) =>
  latency === null ? 0.6 : clamp(Math.log10(Math.max(10, latency) / 10) / 2, 0, 1);

function drawSky(width, horizon) {
  const next = seeded(7);
  const bands = ["#0b1e3f", "#0f2850", "#143262", "#1b3e75"];
  const heights = [0, 0.5, 0.74, 0.9, 1];
  const top = width < 700 ? 96 : 66; // no stars behind the links
  const stars = Array.from({ length: Math.round(width / 24) }, () =>
    svg("circle", { cx: next() * width, cy: mix(top, horizon * 0.8, next()), r: 0.6 + next(), fill: "#dbe7f5" }),
  );
  const moonX = width * (width < 700 ? 0.87 : 0.82);
  const moonY = width < 700 ? 152 : horizon * 0.34; // below the links
  const radius = clamp(width / 42, 15, 34);
  return svg(
    "g",
    {},
    ...bands.map((color, index) =>
      box(color, 0, horizon * heights[index], width, horizon * (heights[index + 1] - heights[index]) + 1),
    ),
    ...stars,
    svg("circle", { cx: moonX, cy: moonY, r: radius, fill: "#fff3cf" }),
    svg("circle", { cx: moonX - radius * 0.3, cy: moonY - radius * 0.2, r: radius * 0.2, fill: "#eadcb0" }),
    svg("circle", { cx: moonX + radius * 0.28, cy: moonY + radius * 0.3, r: radius * 0.28, fill: "#eadcb0" }),
    svg("circle", { cx: moonX + radius * 0.2, cy: moonY - radius * 0.45, r: radius * 0.12, fill: "#eadcb0" }),
  );
}

// The coast as seen from the breakwater: the hills, the port's cranes and the cable-stayed bridge.
function drawCoast(width, horizon) {
  const unit = clamp(width / 1440, 0.5, 1.1);
  const land = "#0d2449";
  const steel = "#10294f";
  const hills = svg("path", {
    fill: land,
    d:
      `M0 ${horizon}V${horizon - 46 * unit}C${width * 0.07} ${horizon - 74 * unit} ${width * 0.12} ` +
      `${horizon - 60 * unit} ${width * 0.18} ${horizon - 44 * unit}S${width * 0.3} ` +
      `${horizon - 14 * unit} ${width * 0.38} ${horizon - 7 * unit}H${width}V${horizon}Z`,
  });
  const cranes = [0.4, 0.43, 0.46, 0.51].map((share) =>
    svg("path", {
      d: "M0 0L5 -34M22 0L17 -34M2 -14H20M-2 -34H24M9 -34V-52L40 -36M9 -52L-12 -36M-16 -35H44",
      transform: `translate(${width * share} ${horizon - 5 * unit}) scale(${unit})`,
      stroke: steel,
      "stroke-width": 3,
      fill: "none",
    }),
  );
  const bridge = svg("g", { transform: `translate(${width * 0.66} ${horizon - 4 * unit}) scale(${unit})` });
  bridge.append(svg("path", { d: "M-190 0L-150 -17H150L190 0", stroke: steel, "stroke-width": 4, fill: "none" }));
  for (const tower of [-62, 62]) {
    const cables = Array.from({ length: 7 }, (_, index) => {
      const reach = 9 + index * 8;
      const height = -50 - index * 7;
      return `M${tower - reach} -17L${tower} ${height}L${tower + reach} -17`;
    });
    bridge.append(
      svg("path", { d: `M${tower} 0V-104`, stroke: steel, "stroke-width": 5 }),
      svg("path", { d: cables.join(""), stroke: steel, "stroke-width": 1.2, fill: "none" }),
      svg("circle", { class: "beacon", cx: tower, cy: -107, r: 2.6, fill: "#ff6a5e" }),
    );
  }
  return svg("g", {}, hills, ...cranes, bridge);
}

function drawWater(width, height, horizon) {
  const next = seeded(23);
  const bands = ["#17396c", "#12305d", "#0e284f", "#0b2143"];
  const edges = [0, 0.1, 0.3, 0.62, 1];
  const depth = height - horizon;
  const water = svg("g", {});
  // The words at the bottom left stand on calm water.
  const calmWater = width < 700 ? { right: width - 120, top: height - 226 } : { right: 660, top: height - 172 };
  bands.forEach((color, index) => {
    water.append(box(color, 0, horizon + depth * edges[index], width, depth * (edges[index + 1] - edges[index]) + 1));
  });
  for (const lane of [0, 1, 2]) {
    const waves = [];
    for (let index = 0; index < width / 34; index += 1) {
      const share = next() ** 1.4;
      const length = mix(10, 46, share) * (0.6 + next() * 0.6);
      const x = next() * width;
      const y = horizon + 8 + share * (depth - 14);
      if (x < calmWater.right && y > calmWater.top) continue;
      waves.push(`M${x.toFixed()} ${y.toFixed()}h${length.toFixed()}`);
    }
    water.append(svg("path", { class: `waves waves-${lane}`, d: waves.join("") }));
  }
  const moon = Array.from({ length: 9 }, (_, index) => {
    const spread = 12 + index * 4 + next() * 22;
    const x = width * 0.82 - spread / 2 + (next() - 0.5) * 16;
    return `M${x.toFixed()} ${(horizon + 7 + index * 11).toFixed()}h${spread.toFixed()}`;
  });
  water.append(svg("path", { class: "moonlight", d: moon.join("") }));
  return water;
}

function drawRocks(width, height, left, top) {
  const next = seeded(91);
  const points = [`${left},${height}`];
  for (let x = left; x < width + 30; x += 24) {
    const rise = clamp((x - left) / 120, 0, 1);
    points.push(`${x + next() * 12},${height - (height - top) * rise * (0.8 + next() * 0.3)}`);
  }
  points.push(`${width + 30},${height}`);
  return svg(
    "g",
    {},
    svg("polygon", { points: points.join(" "), fill: "#1a2d49" }),
    ...Array.from({ length: 9 }, () => {
      const x = left + 60 + next() * (width - left - 60);
      const y = height - next() * (height - top) * 0.5;
      const size = 10 + next() * 16;
      const points = `${x},${y} ${x + size},${y - size * 0.55} ${x + size * 2},${y}`;
      return svg("polygon", { points, fill: "#26405f" });
    }),
  );
}

export class Sea {
  constructor({ onChoose }) {
    this.root = $("live");
    this.scene = $("sea-scene");
    this.tag = $("tag");
    this.onChoose = onChoose;
    this.ships = [];
    this.status = null;
    this.angle = Math.PI; // where the light points; 0 is to the right, counted clockwise
    this.searching = 0; // seconds spent looking for ships that have not arrived yet
    this.arriving = null; // seconds until the first ships are in place
    this.aim = { by: "tour", angle: Math.PI };
    this.visit = { index: -1, left: 0 };
    this.shown = null;

    this.root.addEventListener("pointermove", (event) => this.follow(event));
    this.root.addEventListener("pointerleave", (event) => event.pointerType === "touch" || this.release());
    new ResizeObserver(() => this.draw()).observe(this.root);
    animate(this.root, (seconds) => this.turn(seconds));
  }

  update(status) {
    this.status = status;
    const names = status.targets.map((target) => target.name).join();
    if (names !== this.names) {
      this.names = names;
      this.draw();
    } else {
      this.place();
    }
  }

  // Everything that depends on the size of the window.
  draw() {
    const width = this.root.clientWidth;
    const height = this.root.clientHeight;
    if (!width) return;
    this.size = { width, height, horizon: height * (width < 700 ? 0.37 : 0.46) };
    const { horizon } = this.size;
    const scale = clamp(width / 1200, 0.62, 1.12);
    const ground = height - 26 * scale;
    const lightX = width < 700 ? width - 62 : width * 0.885;
    this.lamp = { x: lightX, y: ground - 156 * scale };

    const reach = Math.hypot(width, height) * 1.1;
    this.reach = reach;
    const glow = svg(
      "radialGradient",
      { id: "glow", gradientUnits: "userSpaceOnUse", cx: 0, cy: 0, r: reach },
      svg("stop", { offset: 0, "stop-color": "#fff0b8", "stop-opacity": 0.95 }),
      svg("stop", { offset: 0.25, "stop-color": "#ffe28a", "stop-opacity": 0.5 }),
      svg("stop", { offset: 1, "stop-color": "#ffd968", "stop-opacity": 0 }),
    );
    const shine = svg(
      "radialGradient",
      { id: "shine" },
      svg("stop", { offset: 0.3, "stop-color": "#fff6d6" }),
      svg("stop", { offset: 1, "stop-color": "#fff6d6", "stop-opacity": 0 }),
    );
    const edge = reach * Math.tan(HALF_BEAM);
    const wedge = (half) => `0,-2.5 ${reach},${-half} ${reach},${half} 0,2.5`;
    this.beam = svg(
      "g",
      { class: "beam" },
      svg("polygon", { points: wedge(edge), fill: "url(#glow)" }),
      svg("polygon", { points: wedge(edge * 0.45), fill: "url(#glow)", opacity: 0.6 }),
    );
    this.fleet = svg("g", {});
    this.scene.setAttribute("viewBox", `0 0 ${width} ${height}`);
    this.scene.replaceChildren(
      svg("defs", {}, glow, shine),
      drawSky(width, horizon),
      drawCoast(width, horizon),
      drawWater(width, height, horizon),
      this.beam,
      this.fleet,
      drawRocks(width, height, lightX - 150 * scale, ground - 4),
      drawLighthouse(lightX, ground, scale),
      svg("circle", { class: "lamp", cx: this.lamp.x, cy: this.lamp.y, r: 22 * scale, fill: "url(#shine)" }),
    );
    this.launch();
    this.point();
  }

  launch() {
    if (!this.status) return;
    this.ships = this.status.targets.map((target, index) => {
      const drawing = drawShip(target.name, target.label, index, { dark: true });
      const link = svg("a", { class: "ship", href: `#log-${target.name}` }, drawing.hull);
      link.style.setProperty("--sway", `${5 + (index % 3) * 1.3}s`);
      const ship = { link, drawing, target, x: 0, y: 0, scale: 1 };
      // A finger cannot hover, so the first tap shows the tag and the second one opens the log.
      let firstTap = false;
      link.addEventListener("pointerdown", (event) => {
        firstTap = event.pointerType === "touch" && this.shown !== ship;
        this.lookAt(ship, "pointer");
        if (event.pointerType === "touch") this.handBack = 2 * HAND_BACK_SECONDS;
      });
      link.addEventListener("focus", () => this.lookAt(ship, "focus"));
      link.addEventListener("blur", () => this.release());
      link.addEventListener("click", (event) => {
        event.preventDefault();
        if (!firstTap) this.onChoose(ship.target);
        firstTap = false;
      });
      return ship;
    });
    this.fleet.replaceChildren(...this.ships.map((ship) => ship.link));
    if (this.arriving === null && !calm.matches) this.sailIn();
    this.place();
  }

  // The first time, the ships come in from the left.
  sailIn() {
    this.arriving = ARRIVAL_SECONDS;
    this.place();
    this.ships.forEach((ship, index) => {
      ship.link.style.transform = `translate(${ship.x - this.size.width * 0.8}px, ${ship.y}px) scale(${ship.scale})`;
      ship.link.style.setProperty("--delay", `${index * 0.12}s`);
      ship.link.classList.add("is-arriving");
    });
    this.fleet.getBoundingClientRect(); // makes the browser start from here
    setTimeout(() => this.ships.forEach((ship) => ship.link.classList.remove("is-arriving")), ARRIVAL_SECONDS * 1000);
  }

  place() {
    const { width, height, horizon } = this.size;
    const small = width < 700;
    const columns = small ? 2 : width < 1080 ? 3 : Math.max(1, this.ships.length);
    const [left, right] = small ? [width * 0.27, width * 0.75] : [width * 0.09, width * 0.74];
    const near = height - (small ? 230 : 150);
    const far = horizon + (small ? 80 : 34); // on small screens the tag needs room below the headline
    // Services in the same data center all lie close to shore. They must not cover each other.
    const base = small ? 0.62 : clamp(width / 1420, 0.7, 1.15);

    this.ships.forEach((ship, index) => {
      ship.target = this.status.targets[index];
      ship.depth = distance(ship.target.latency_ms);
      const column = index % columns;
      ship.column = column;
      ship.x = columns === 1 ? (left + right) / 2 : mix(left, right, column / (columns - 1));
      ship.y = mix(near, far, ship.depth);
    });
    // Several ships can share a lane on small screens. They keep their order and some water
    // between them.
    const gap = ((near - far) / Math.ceil(this.ships.length / columns)) * (small ? 1.04 : 0.82);
    for (let column = 0; column < columns; column += 1) {
      const lane = this.ships.filter((ship) => ship.column === column).sort((a, b) => b.y - a.y);
      lane.forEach((ship, index) => {
        if (index > 0) ship.y = Math.min(ship.y, lane[index - 1].y - gap);
        ship.y = Math.max(ship.y, far + (lane.length - 1 - index) * gap);
      });
    }
    for (const ship of this.ships) {
      ship.scale = base * mix(0.68, 1, (ship.y - far) / (near - far));
      ship.link.style.transform = `translate(${ship.x}px, ${ship.y}px) scale(${ship.scale})`;
      ship.drawing.raise(ship.target.state);
      ship.link.classList.toggle("is-down", ship.target.state === "down");
      ship.link.setAttribute("aria-label", this.describe(ship.target));
    }
    // Nearer ships are drawn over those further out. Moving a link makes it lose the keyboard
    // focus, so nothing moves unless it has to.
    const order = [...this.ships].sort((a, b) => a.y - b.y).map((ship) => ship.link);
    if (order.some((link, index) => link !== this.fleet.children[index])) {
      const focused = order.find((link) => link === document.activeElement);
      this.fleet.append(...order);
      focused?.focus({ preventScroll: true });
    }
    if (this.shown) this.show(this.shown);
  }

  describe(target) {
    const answer = target.state === "down" ? "" : `, answers in ${milliseconds(target.latency_ms)}`;
    return `${target.label}: ${STATE_WORDS[target.state].toLowerCase()}${answer}. Go to its history.`;
  }

  // --- Steering --------------------------------------------------------------------------

  angleTo(x, y) {
    // Always on the water, never into the sky.
    const lowest = this.size.horizon + 14;
    return Math.atan2(Math.max(y, lowest) - this.lamp.y, x - this.lamp.x);
  }

  follow(event) {
    if (event.pointerType === "touch" || !this.size) return;
    const under = this.ships.find((ship) => ship.link.contains(event.target));
    if (under) return this.lookAt(under, "pointer");
    const frame = this.root.getBoundingClientRect();
    this.aim = { by: "pointer", angle: this.angleTo(event.clientX - frame.left, event.clientY - frame.top) };
    this.handBack = HAND_BACK_SECONDS;
  }

  lookAt(ship, by) {
    this.aim = { by, angle: this.angleTo(ship.x, ship.y - 34 * ship.scale), ship };
    this.handBack = HAND_BACK_SECONDS;
    if (calm.matches) {
      this.angle = this.aim.angle;
      this.point();
    }
  }

  release() {
    this.handBack = Math.min(this.handBack ?? 0, 1);
    if (this.aim.by === "focus") this.aim = { ...this.aim, by: "pointer" };
  }

  turn(seconds) {
    if (this.arriving > 0) this.arriving -= seconds;
    if (!this.ships.length || (this.arriving > 0 && this.aim.by === "tour")) {
      if (calm.matches) return;
      this.searching += seconds;
      this.angle = Math.PI - 0.04 + Math.sin(this.searching * 1.1) * 0.13;
      this.point();
      return;
    }
    if (this.aim.by === "pointer") {
      this.handBack -= seconds;
      if (this.handBack <= 0) this.aim.by = "tour";
    }
    // Without motion the light stays where the visitor left it.
    if (this.aim.by === "tour" && !(calm.matches && this.aim.ship)) {
      this.visit.left -= seconds;
      if (this.visit.left <= 0) {
        const order = [...this.ships].sort((a, b) => a.x - b.x);
        this.visit.index = (this.visit.index + 1) % order.length;
        this.visit.left = VISIT_SECONDS;
        const ship = order[this.visit.index];
        this.aim = { by: "tour", angle: this.angleTo(ship.x, ship.y - 34 * ship.scale), ship };
      }
    }
    const turn = Math.atan2(Math.sin(this.aim.angle - this.angle), Math.cos(this.aim.angle - this.angle));
    const speed = calm.matches ? 1 : 1 - Math.exp(-seconds * (this.aim.by === "tour" ? 2.6 : 9));
    if (Math.abs(turn) > 0.0005) {
      this.angle += turn * speed;
      this.point();
    }
  }

  point() {
    // Pointing up, the light ends soon after the horizon and leaves the headline readable.
    const rise = -Math.sin(this.angle);
    const sky = rise > 0 ? (1.25 * (this.lamp.y - this.size.horizon)) / rise : Infinity;
    const turned = `translate(${this.lamp.x} ${this.lamp.y}) rotate(${(this.angle * 180) / Math.PI})`;
    this.beam.setAttribute("transform", `${turned} scale(${Math.min(1, sky / this.reach)})`);
    if (this.arriving > 0) return;
    let best = null;
    for (const ship of this.ships) {
      const direction = Math.atan2(ship.y - 34 * ship.scale - this.lamp.y, ship.x - this.lamp.x);
      const off = Math.abs(Math.atan2(Math.sin(direction - this.angle), Math.cos(direction - this.angle)));
      const wide = Math.atan2(80 * ship.scale, Math.hypot(ship.x - this.lamp.x, ship.y - this.lamp.y));
      ship.off = off;
      ship.link.classList.toggle("is-lit", off < HALF_BEAM + wide * 0.5);
      if (off < HALF_BEAM + wide * 0.3 && (!best || off < best.off)) best = ship;
    }
    // Two ships can lie in one beam. The one the visitor chose wins.
    const chosen = this.aim.ship && this.aim.ship.off < HALF_BEAM * 1.5 ? this.aim.ship : best;
    this.show(chosen);
  }

  show(ship) {
    if (ship !== this.shown || ship?.target !== this.shownTarget) {
      this.shown = ship;
      this.shownTarget = ship?.target;
      this.tag.hidden = !ship;
      if (!ship) return;
      const { target } = ship;
      const lines = [
        html("strong", { text: target.label }),
        html("span", {
          text: target.state === "down" ? "Not answering properly" : `Answers in ${milliseconds(target.latency_ms)}`,
        }),
      ];
      if (target.availability !== null) {
        const range = WINDOW_NAMES[this.status.window];
        lines.push(html("span", { text: `${percent(target.availability)} available, last ${range}` }));
      }
      this.tag.replaceChildren(...lines);
    }
    if (!ship) return;
    const top = ship.y + (ship.drawing.top - 12) * ship.scale;
    const half = this.tag.offsetWidth / 2;
    this.tag.style.left = `${clamp(ship.x, half + 12, this.size.width - half - 12)}px`;
    this.tag.style.top = `${top}px`;
  }
}
