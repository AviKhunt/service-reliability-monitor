// Draws the harbor from port-sim.js and connects the controls.

import { $, animate, box, calm, clamp, html, mix, say, seeded, svg } from "./dom.js";
import { drawFlag } from "./flags.js";
import { LoadLine } from "./loadline.js";
import { GOAL, Port, REQUESTS_PER_SECOND } from "./port-sim.js";

const PAINT = ["#c95a12", "#1f6fb8", "#237a5a", "#b5313a", "#96660c"];
const ALLOWED_LOSSES = Math.round((1 - GOAL) * 3600 * REQUESTS_PER_SECOND); // in one hour
const BOATS = 44;
const BOAT_GAP = 0.09; // seconds between two boats while the clock runs faster
const ARRIVE = 1.15; // seconds a boat needs to reach its container
const DEPART = 1;

// The measured drills that can be repeated here, by their name in drills.json.
export const REPLAYS = {
  "delete-pod": (port) => port.remove(port.healthy[0]),
  "kill-process": (port) => port.crash(port.healthy[0]),
  "freeze-process": (port) => port.freeze(port.healthy[0]),
  "lose-node": (port) => port.cutPower(1),
  "broken-version": (port) => port.shipBrokenVersion(),
};

const ease = (share) => share * share * (3 - 2 * share);
const part = (value, from, to) => clamp((value - from) / (to - from), 0, 1);

// The lower edge of the ice on a frozen container, as shares of its size.
const ICICLES = [[0.9, 1.1], [0.8, 0.6], [0.62, 1.05], [0.5, 0.55], [0.34, 1.12], [0.2, 0.62], [0.08, 1.07]];

const icicles = (width, height) =>
  [
    `-5,-6 ${width + 5},-6 ${width + 5},${height * 0.55}`,
    ...ICICLES.map(([x, y]) => `${width * x},${height * y}`),
    `-5,${height * 0.6}`,
  ].join(" ");

class ContainerView {
  constructor(container, { width, height }, onClick) {
    const edge = "#0b1e3f";
    const ribs = [];
    for (let x = 7; x < width - 6; x += width > 90 ? 9 : 6) ribs.push(`M${x} 4V${height - 4}`);
    this.flagPlace = svg("g", { transform: `translate(${width - 33} ${-30})` });
    this.lamp = svg("circle", { class: "status-lamp", cx: 13, cy: -6, r: 5 });
    this.ice = svg(
      "g",
      { class: "ice" },
      svg("polygon", { points: icicles(width, height), fill: "#bfe6f7", opacity: 0.82 }),
      svg("path", {
        d: `M8 4L${width * 0.3} ${height * 0.4}M${width * 0.5} 2L${width * 0.72} ${height * 0.5}`,
        stroke: "#fff",
        "stroke-width": 3,
      }),
    );
    this.smoke = svg(
      "g",
      { class: "smoke" },
      ...[0, 1, 2].map((puff) => {
        const place = { cx: width * (0.3 + puff * 0.2), cy: -8, r: 9 + puff * 2 };
        return svg("circle", { class: `puff puff-${puff}`, fill: "#8fa0b3", ...place });
      }),
    );
    this.body = svg(
      "g",
      { class: "container-body" },
      box(PAINT[container.serial % PAINT.length], 0, 0, width, height),
      svg("path", { d: ribs.join(""), stroke: edge, "stroke-opacity": 0.22, "stroke-width": 2 }),
      svg("path", {
        d: `M1.5 1.5H${width - 1.5}V${height - 1.5}H1.5Z`,
        stroke: edge,
        "stroke-opacity": 0.45,
        "stroke-width": 3,
        fill: "none",
      }),
    );
    if (width > 90) {
      this.body.append(
        svg("text", { class: "container-number", x: width / 2, y: height / 2 + 1, text: container.number }),
      );
    }
    const shade = box("#0b1e3f", 0, 0, width, height);
    shade.setAttribute("class", "container-shade");
    this.body.append(shade);
    this.rope = svg("path", { stroke: "#dfe8ef", "stroke-width": 2, fill: "none" });
    this.group = svg(
      "g",
      { class: "container" },
      svg("title", { text: "Push this container into the water" }),
      box("transparent", -2, -34, width + 4, height + 44), // easier to hit, above all with a finger
      svg("path", { d: `M${width - 1} 0V-32`, stroke: "#dfe8ef", "stroke-width": 2 }),
      this.flagPlace,
      this.body,
      this.lamp,
      this.ice,
      this.smoke,
    );
    this.group.addEventListener("click", onClick);
    this.flying = undefined;
  }

  raise(letter) {
    if (letter === this.flying) return;
    this.flying = letter;
    this.flagPlace.replaceChildren(drawFlag(letter));
  }
}

export class Harbor {
  constructor() {
    this.stage = $("stage");
    this.scene = $("port-scene");
    this.port = new Port();
    this.views = new Map();
    this.boats = [];
    this.lastBoat = 0;
    this.shownLog = 0;
    this.loadLine = new LoadLine($("gauge"), { lowest: 152, highest: 14 });
    this.connect();
    new ResizeObserver(() => this.draw()).observe(this.stage);
    animate(this.stage, (seconds, now) => this.tick(seconds, now));
  }

  // --- Controls --------------------------------------------------------------------------

  connect() {
    const { port } = this;
    const first = () => port.healthy[0];
    const actions = {
      // Without a healthy one, the visitor probably wants to hit whatever is left.
      remove: () => port.remove(first() ?? port.alive[0]),
      crash: () => port.crash(first()),
      freeze: () => port.freeze(first()),
      broken: () => port.shipBrokenVersion(),
      spread: () => port.spread(),
      reset: () => this.startOver(),
    };
    this.buttons = Object.fromEntries(
      [...document.querySelectorAll("[data-do]")].map((button) => [button.dataset.do, button]),
    );
    for (const [name, button] of Object.entries(this.buttons)) {
      button.addEventListener("click", () => {
        actions[name]();
        this.refreshDeck();
      });
    }
    this.switches = [...document.querySelectorAll("[data-pier]")];
    for (const toggle of this.switches) {
      toggle.addEventListener("click", () => {
        const index = Number(toggle.dataset.pier);
        if (port.piers[index].power) port.cutPower(index);
        else port.restorePower(index);
        this.refreshDeck();
      });
    }
  }

  // Used by the "Replay" buttons next to the measured drills.
  play(name) {
    this.startOver();
    $("port").scrollIntoView();
    $("port-title").focus({ preventScroll: true });
    clearTimeout(this.curtain);
    this.curtain = setTimeout(() => {
      REPLAYS[name](this.port);
      this.refreshDeck();
    }, calm.matches ? 0 : 1600);
  }

  startOver() {
    this.port.reset();
    this.boats = [];
    this.shownLog = 0;
    $("port-log").replaceChildren();
    this.draw();
    this.refreshDeck();
  }

  refreshDeck() {
    const { port } = this;
    const none = port.healthy.length === 0;
    this.buttons.crash.disabled = none;
    this.buttons.freeze.disabled = none;
    this.buttons.remove.disabled = port.alive.length === 0;
    this.buttons.broken.disabled = Boolean(port.trial);
    this.buttons.spread.hidden = !port.crowded || port.extra > 0;
    for (const toggle of this.switches) {
      toggle.setAttribute("aria-checked", String(port.piers[toggle.dataset.pier].power));
    }

    const seconds = Math.floor(port.time);
    say($("port-time"), `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`);
    const { speed } = port;
    $("port-speed").hidden = speed === 1;
    say($("port-speed"), `Fast forward, ${speed}×`);

    say($("lost"), port.lost.toLocaleString());
    $("lost").parentElement.classList.toggle("is-over", port.lost > ALLOWED_LOSSES);
    this.loadLine.show(port.lost / ALLOWED_LOSSES);

    for (; this.shownLog < port.log.length; this.shownLog += 1) {
      const { time, text, kind } = port.log[this.shownLog];
      const seconds = Math.round(time);
      const minutes = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
      $("port-log").prepend(html("li", { class: `by-${kind}` }, html("time", { text: minutes }), text));
    }
    while ($("port-log").children.length > 6) $("port-log").lastChild.remove();
    const summary = `${port.healthy.length} of 3 containers are healthy. ${port.lost} requests were lost.`;
    if (this.scene.getAttribute("aria-label") !== summary) this.scene.setAttribute("aria-label", summary);
  }

  // --- Scenery ---------------------------------------------------------------------------

  draw() {
    const width = this.stage.clientWidth;
    const height = this.stage.clientHeight;
    if (!width) return;
    const small = width < 760;
    const margin = small ? 10 : width * 0.085;
    const water = small ? 16 : width * 0.1; // between the piers
    const pierWidth = (width - 2 * margin - water) / 2;
    const gap = small ? 4 : 10;
    const boxWidth = Math.min(176, (pierWidth - gap * 4) / 3);
    const boxHeight = clamp(boxWidth * 0.42, 24, 70);
    const quay = height * (small ? 0.64 : 0.65); // where containers stand
    this.place = {
      width,
      height,
      small,
      boxWidth,
      boxHeight,
      quay,
      sea: quay + (small ? 34 : 56),
      beam: small ? height * 0.37 : Math.max(206, height * 0.31),
      pierLeft: [margin, margin + pierWidth + water],
      pierWidth,
      buoy: { x: width / 2, y: height - (small ? 34 : 50) },
      slotX: (pier, slot) => {
        const row = 3 * boxWidth + 2 * gap;
        return this.place.pierLeft[pier] + (pierWidth - row) / 2 + slot * (boxWidth + gap);
      },
    };

    this.scene.setAttribute("viewBox", `0 0 ${width} ${height}`);
    this.views.clear();
    this.floodlights = this.port.piers.map((_, index) => this.drawFloodlight(index));
    this.standing = svg("g", {});
    this.falling = svg("g", {});
    this.hanging = svg("g", {});
    this.ropes = svg("g", {});
    this.fleet = svg("g", {});
    this.boatShapes = Array.from({ length: BOATS }, () =>
      svg(
        "g",
        { class: "boat" },
        svg("polygon", { points: "-13,-1 -8,7 8,7 13,-1" }),
        svg("polygon", { points: "-7,-2 0,-12 7,-2" }),
      ),
    );
    this.fleet.append(...this.boatShapes);
    this.trialView = null;
    this.scene.replaceChildren(
      this.drawBackground(),
      ...this.floodlights,
      this.ropes,
      this.drawCrane(),
      this.drawPier(0),
      this.drawPier(1),
      this.standing,
      this.falling,
      this.hanging,
      this.drawFrontWater(),
      this.fleet,
      this.drawBuoy(),
    );
    this.update(performance.now() / 1000);
  }

  drawBackground() {
    const { width, height, sea, beam } = this.place;
    const far = svg("g", {});
    far.append(box("#0b2143", 0, 0, width, height), box("#0e2a54", 0, beam + 40, width, sea - beam - 40));
    // Stacks waiting further back, only as shapes.
    for (let x = -20, index = 0; x < width; x += 74, index += 1) {
      const stack = [3, 5, 4, 2, 5, 3, 4, 1][index % 8];
      far.append(box("#12325f", x, this.place.quay - stack * 24, 68, stack * 24));
      for (let row = 1; row < stack; row += 1) far.append(box("#0e2a54", x, this.place.quay - row * 24, 68, 2));
    }
    return far;
  }

  drawFloodlight(index) {
    const { pierLeft, pierWidth, beam, quay } = this.place;
    const center = pierLeft[index] + pierWidth / 2;
    const top = beam + 10;
    // Half as wide as above and below.
    const cone = (above, below) =>
      `${center - above},${top} ${center + above},${top} ${center + below},${quay} ${center - below},${quay}`;
    return svg(
      "g",
      { class: "floodlight" },
      svg("polygon", { points: cone(26, pierWidth / 2), fill: "#3d6cab", opacity: 0.5 }),
      svg("polygon", { points: cone(14, pierWidth * 0.28), fill: "#6f9bd1", opacity: 0.4 }),
    );
  }

  drawCrane() {
    const { width, beam, quay, small } = this.place;
    const red = "#d8322a";
    const dark = "#9d211b";
    const deep = small ? 16 : 26;
    const leg = small ? 8 : 16;
    const plate = small ? 92 : 152;
    this.lamps = this.port.piers.map((_, index) => {
      const center = this.place.pierLeft[index] + this.place.pierWidth / 2;
      return box("#dfe8ef", center - 24, beam + 8, 48, small ? 5 : 8);
    });
    const lattice = [];
    for (let x = 0; x < width; x += deep * 2) lattice.push(`M${x} ${beam}l${deep} ${-deep}l${deep} ${deep}`);
    return svg(
      "g",
      {},
      box(dark, width * 0.5 - leg / 2, beam, leg, quay - beam + 90),
      svg("path", { d: lattice.join(""), stroke: red, "stroke-width": small ? 2 : 3.5, fill: "none" }),
      box(red, 0, beam - deep - 4, width, small ? 3 : 5),
      box(red, 0, beam, width, small ? 5 : 9),
      box(red, (width - plate) / 2, beam - deep - 4, plate, deep + 6),
      svg("text", {
        class: "crane-name",
        x: width / 2,
        y: beam - deep / 2,
        "font-size": small ? 15 : 25,
        text: "Kubernetes",
      }),
      ...this.lamps,
    );
  }

  drawPier(index) {
    const { pierLeft, pierWidth, quay, sea, small } = this.place;
    const left = pierLeft[index];
    const depth = sea - quay + 30;
    const center = left + pierWidth / 2;
    const pile = small ? 8 : 13;
    const pier = svg("g", {});
    pier.append(box("#8fa2b3", left, quay, pierWidth, depth), box("#c5d1db", left, quay, pierWidth, small ? 5 : 8));
    // Piles on both sides, with room for the name in the middle.
    for (let away = small ? 46 : 92; away < pierWidth / 2 - 8; away += small ? 34 : 64) {
      for (const x of [center - away, center + away]) {
        pier.append(box("#70849a", x - pile / 2, quay + (small ? 11 : 18), pile, depth));
      }
    }
    pier.append(
      svg("text", {
        class: "pier-name",
        x: center,
        y: quay + (small ? 24 : 41),
        "font-size": small ? 15 : 27,
        text: `Pier ${this.port.piers[index].name}`,
      }),
    );
    return pier;
  }

  drawFrontWater() {
    const { width, height, sea } = this.place;
    const next = seeded(41);
    const waves = Array.from({ length: Math.round(width / 16) }, () => {
      const y = sea + 10 + next() * (height - sea - 16);
      return `M${(next() * width).toFixed()} ${y.toFixed()}h${(10 + next() * 26).toFixed()}`;
    });
    return svg(
      "g",
      {},
      box("#123b73", 0, sea, width, height - sea),
      box("#0f3163", 0, sea + (height - sea) * 0.45, width, (height - sea) * 0.55),
      svg("path", { class: "waves", d: waves.join("") }),
    );
  }

  drawBuoy() {
    const { buoy, small } = this.place;
    return svg(
      "g",
      { transform: `translate(${buoy.x} ${buoy.y}) scale(${small ? 0.8 : 1.15})` },
      svg("polygon", { points: "-12,8 -7,-22 7,-22 12,8", fill: "#ffcb1f" }),
      svg("polygon", { points: "-10.4,-2 -8.6,-12 8.6,-12 10.4,-2", fill: "#0b1e3f" }),
      svg("circle", { cx: 0, cy: -27, r: 4, fill: "#ffe9a3" }),
      svg("text", { class: "buoy-name", x: 0, y: 26, text: "Load balancer" }),
    );
  }

  // --- Every frame -----------------------------------------------------------------------

  tick(seconds, now) {
    if (!this.place) return;
    this.port.advance(seconds * this.port.speed);
    this.launchBoats(now);
    this.update(now);
    this.refreshDeck();
  }

  update(now) {
    const { port } = this;
    const { boxWidth, boxHeight, quay, beam, width, sea, height, slotX } = this.place;
    const hang = beam + (this.place.small ? 24 : 46);
    const ropes = [];
    const seen = new Set();

    port.piers.forEach((pier, index) => {
      this.floodlights[index].classList.toggle("is-off", !pier.power);
      this.lamps[index].setAttribute("fill", pier.power ? "#dfe8ef" : "#4d637d");
    });

    for (const container of port.containers) {
      let view = this.views.get(container);
      if (!view) {
        view = new ContainerView(container, { width: boxWidth, height: boxHeight }, () => {
          port.remove(container);
          this.refreshDeck();
        });
        this.views.set(container, view);
      }
      seen.add(container);
      const age = port.time - container.since;
      let x = slotX(container.pier, container.slot);
      let y = quay - boxHeight;
      let tilt = 0;
      let layer = this.standing;

      if (container.phase === "arriving") {
        const share = calm.matches ? 1 : clamp(age / container.travel, 0, 1);
        x = mix(width + 40, x, ease(part(share, 0, 0.58)));
        y = mix(hang, y, ease(part(share, 0.58, 1)));
        layer = this.hanging;
      } else if (container.phase === "leaving") {
        const share = calm.matches ? 1 : clamp(age / 2.4, 0, 1);
        y = mix(y, hang, ease(part(share, 0, 0.5)));
        x = mix(x, width + 40, ease(part(share, 0.5, 1)));
        layer = this.hanging;
      } else if (container.phase === "sinking") {
        const fall = calm.matches ? 2 : age;
        const direction = container.slot === 0 ? -1 : 1;
        x += direction * 46 * fall;
        y += -50 * fall + 330 * fall * fall;
        tilt = direction * 32 * fall;
        layer = this.falling;
      } else if (container.phase === "crashed" && age < 0.5) {
        x += Math.sin(age * 90) * 3;
      }
      if (layer === this.hanging) {
        ropes.push(`M${x + boxWidth * 0.22} ${beam + 6}V${y - 1}M${x + boxWidth * 0.78} ${beam + 6}V${y - 1}`);
        ropes.push(`M${x + boxWidth * 0.16} ${beam + 10}H${x + boxWidth * 0.84}`);
      }

      const { group } = view;
      if (group.parentNode !== layer) layer.append(group);
      group.setAttribute("transform", `translate(${x} ${y}) rotate(${tilt} ${boxWidth / 2} ${boxHeight / 2})`);
      // Below the surface there is nothing to see.
      group.style.visibility = y > sea + 30 ? "hidden" : "";
      if (group.dataset.phase !== container.phase) group.dataset.phase = container.phase;
      view.raise(this.flagOf(container));
    }
    for (const [container, view] of this.views) {
      if (seen.has(container)) continue;
      view.group.remove();
      this.views.delete(container);
    }

    this.updateTrial(now, hang, ropes);
    this.ropes.replaceChildren(
      svg("path", { d: ropes.join(""), stroke: "#e8eef3", "stroke-width": 2, fill: "none" }),
    );
    this.updateBoats(now, height);
  }

  // Shows what the load balancer believes, which can be out of date.
  flagOf({ phase, listed }) {
    if (phase === "ready") return "Q";
    if (["crashed", "frozen", "dark"].includes(phase)) return listed ? "Q" : "F";
    return undefined;
  }

  // The broken version stays on the crane: it never becomes ready, so it is never put down.
  updateTrial(now, hang, ropes) {
    const { trial, time } = this.port;
    if (!trial) {
      this.trialView?.remove();
      this.trialView = null;
      return;
    }
    const { boxHeight, beam, width, quay } = this.place;
    const boxWidth = this.place.boxWidth * 0.78; // it has to fit between the piers
    if (!this.trialView) {
      this.trialView = svg(
        "g",
        { class: "trial" },
        box("#e9eef2", 0, 0, boxWidth, boxHeight),
        svg("path", {
          d: `M0 0L${boxWidth} ${boxHeight}M${boxWidth} 0L0 ${boxHeight}`,
          stroke: "#d8322a",
          "stroke-width": 5,
        }),
        box("#e9eef2", boxWidth / 2 - boxWidth * 0.24, boxHeight * 0.22, boxWidth * 0.48, boxHeight * 0.56),
        svg("text", { class: "container-number", x: boxWidth / 2, y: boxHeight / 2 + 1, text: "v2" }),
      );
      this.hanging.append(this.trialView);
    }
    const arrive = calm.matches ? 1 : ease(part(time - trial.since, 0, 3));
    const leave = trial.rejected === null ? 0 : ease(part(time - trial.rejected, 0, 2.2));
    const x = mix(mix(width + 40, (width - boxWidth) / 2, arrive), width + 40, leave);
    const y = mix(hang, (hang + quay - boxHeight) / 2, part(arrive, 0.7, 1)) - leave * 20;
    const swing = calm.matches ? 0 : Math.sin(now * 2.1) * 3;
    this.trialView.setAttribute("transform", `translate(${x} ${y}) rotate(${swing} ${boxWidth / 2} ${beam - y})`);
    ropes.push(`M${x + boxWidth / 2} ${beam + 6}L${x + boxWidth / 2 - swing * 3} ${y}`);
  }

  // At normal speed every request is one boat. When the clock runs faster only some are shown,
  // but always the lost ones first.
  launchBoats(now) {
    const { requests } = this.port;
    if (!requests.length) return;
    const batch = requests.splice(0);
    if (calm.matches) return;
    const free = BOATS - this.boats.length;
    const fast = this.port.speed > 1 || batch.length > 2;
    const room = fast ? Math.min(free, now - this.lastBoat < BOAT_GAP ? 0 : 1) : free;
    if (room) this.lastBoat = now;
    batch.sort((a, b) => Number(a.ok) - Number(b.ok));
    for (const request of batch.slice(0, room)) {
      this.boats.push({ ...request, start: now, shift: (this.port.random() - 0.5) * 0.7 });
    }
  }

  updateBoats(now) {
    const { buoy, sea, boxWidth, width, height, slotX, small } = this.place;
    this.boats = this.boats.filter((boat) => now - boat.start < ARRIVE + DEPART);
    this.boatShapes.forEach((shape, index) => {
      const boat = this.boats[index];
      if (!boat) {
        if (shape.style.display !== "none") shape.style.display = "none";
        return;
      }
      const age = now - boat.start;
      const goal = boat.container
        ? { x: slotX(boat.container.pier, boat.container.slot) + boxWidth * (0.5 + boat.shift * 0.6), y: sea + 14 }
        : { x: buoy.x + boat.shift * 160, y: buoy.y - 40 };
      let x;
      let y;
      let tilt = 0;
      let opacity = 1;
      if (age < ARRIVE * 0.4) {
        const share = age / (ARRIVE * 0.4);
        x = mix(width / 2 - Math.max(150, width * 0.2), buoy.x - 20, share);
        y = mix(height + 14, buoy.y, share);
      } else if (age < ARRIVE) {
        const share = ease((age - ARRIVE * 0.4) / (ARRIVE * 0.6));
        x = mix(buoy.x - 20, goal.x, share);
        y = mix(buoy.y, goal.y, share);
      } else if (boat.ok) {
        const share = (age - ARRIVE) / DEPART;
        x = goal.x + share * share * width * 0.16;
        y = mix(goal.y, height + 24, share * share);
      } else {
        const share = (age - ARRIVE) / DEPART;
        x = goal.x;
        y = goal.y + share * 20;
        tilt = share * 130;
        opacity = 1 - share;
      }
      const state = age < ARRIVE ? "sailing" : boat.ok ? "answered" : "lost";
      if (shape.dataset.state !== state) shape.dataset.state = state;
      shape.style.display = "";
      shape.style.opacity = opacity;
      shape.setAttribute("transform", `translate(${x} ${y}) rotate(${tilt}) scale(${small ? 0.72 : 1})`);
    });
  }
}
