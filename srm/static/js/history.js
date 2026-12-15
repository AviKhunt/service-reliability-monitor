// The log: one strip per service, all on the same clock. The water shows how long answers took,
// red marks hang down where checks failed, and the ship floats at the latest answer.

import { $, clamp, html, say, svg } from "./dom.js";
import { flagIcon, STATE_FLAGS } from "./flags.js";
import { clock, duration, milliseconds, percent, plural, STATE_WORDS, timeRange, WINDOW_NAMES } from "./format.js";
import { LoadLine } from "./loadline.js";
import { drawShip } from "./ships.js";

const STRIP_HEIGHT = 96;
const AXIS_HEIGHT = 26;
const FLOOR = STRIP_HEIGHT - 3;
const HEADROOM = 40; // above the highest water, so that a ship and its flag still fit
const FEWEST_BARS = 12;

const small = matchMedia("(max-width: 780px)"); // the same limit as in style.css

// Failure counts come from Prometheus as estimates, so they have decimals.
function barReading(bar) {
  if (!bar.checks) return "No checks";
  const checks = Math.max(1, Math.round(bar.checks));
  const failed = Math.ceil(bar.failures - 0.01);
  return failed > 0 ? `${failed} of ${checks} failed` : milliseconds(bar.median_ms);
}

function describe(target) {
  if (target.availability === null) return `${target.label}: no checks in this time range`;
  const failed = Math.round(target.bars.reduce((sum, bar) => sum + bar.failures, 0));
  return (
    `${target.label}: ${percent(target.availability)} available, ` +
    `${failed ? plural(failed, "failed check") : "no failed checks"}, ` +
    `median response ${milliseconds(target.median_ms)}`
  );
}

// How fast it answers, or since when it is not answering.
function stateInWords(target) {
  const word = STATE_WORDS[target.state];
  if (target.state === "unknown") return word;
  if (target.state !== "down") return `${word}, ${milliseconds(target.latency_ms)}`;
  const ongoing = target.outages.find((outage) => outage.end === null);
  return ongoing ? `${word} since ${clock(ongoing.start, false)}` : word;
}

// All strips share one scale, so higher water is slower no matter whose it is. One extreme
// spike would flatten everything else, so the scale fits all but the slowest few values.
function latencyScale(targets, bars) {
  const values = targets
    .flatMap((target) => [...bars(target).map((bar) => bar.median_ms), target.latency_ms])
    .filter((value) => value !== null)
    .sort((a, b) => a - b);
  if (values.length === 0) return 100;
  const usualTop = values[Math.ceil((values.length - 1) * 0.97)];
  const wanted = Math.min(values.at(-1), usualTop * 1.2);
  const unit = 10 ** Math.floor(Math.log10(wanted));
  return [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((step) => step * unit >= wanted) * unit;
}

// The surface passes through the middle of each bar and never rises above its values.
function waterPath(run, slot) {
  const left = run[0].x - slot / 2;
  const right = run.at(-1).x + slot / 2;
  let d = `M${left} ${FLOOR}V${run[0].y}H${run[0].x}`;
  run.slice(1).forEach(({ x, y }, index) => {
    const before = run[index];
    const middle = (before.x + x) / 2;
    d += `C${middle} ${before.y} ${middle} ${y} ${x} ${y}`;
  });
  return `${d}H${right}V${FLOOR}Z`;
}

class Row {
  constructor(target, index) {
    this.link = html("a", { href: target.url, rel: "noopener", text: target.label });
    this.state = html("span", { class: "state" });
    this.chart = svg("g", {});
    this.cursor = svg("path", { class: "cursor" });
    this.value = svg("text", { class: "strip-value", y: 20 });
    this.ship = drawShip(target.name, "", index);
    this.berth = svg("g", { class: "berth ship is-lit" }, this.ship.hull);
    this.strip = svg("svg", { class: "strip", role: "img" }, this.chart, this.berth, this.cursor, this.value);
    this.available = html("strong", {});
    this.goal = html("span", { class: "detail" });
    const gauge = svg("svg", { class: "load-icon", viewBox: "22 40 76 76", "aria-hidden": "true" });
    this.loadLine = new LoadLine(gauge, { lowest: 110, highest: 44 });
    this.budget = html("span", {});
    const ofWhat = html("span", { class: "small-only", text: " of the error budget" });
    this.row = html(
      "tr",
      { id: `log-${target.name}`, tabindex: -1 },
      html("th", { scope: "row" }, this.link, this.state),
      html("td", { class: "strip-cell" }, this.strip),
      html("td", { class: "available" }, this.available, this.goal),
      html("td", { class: "budget" }, gauge, this.budget, ofWhat),
    );
  }

  update(target) {
    this.target = target;
    this.row.classList.toggle("is-down", target.state === "down");
    const words = stateInWords(target);
    if (this.state.textContent !== words) {
      const letter = STATE_FLAGS[target.state];
      this.state.replaceChildren(...(letter ? [flagIcon(letter)] : []), words);
    }
    this.strip.setAttribute("aria-label", describe(target));
    this.ship.raise(target.state);
    this.berth.classList.toggle("is-down", target.state === "down");

    const known = target.availability !== null;
    say(this.available, known ? percent(target.availability) : "No data yet");
    say(this.goal, known ? `goal ${target.slo_percent}%` : "");
    this.row.classList.toggle("is-empty", !known);
    this.row.lastChild.classList.toggle("is-missed", known && target.budget_left < 0);
    if (!known) return say(this.budget, "");
    this.loadLine.show(1 - target.budget_left);
    const times = 1 - target.budget_left;
    const left = Math.floor(Math.max(0, target.budget_left) * 100);
    say(
      this.budget,
      target.budget_left < 0 ? `${times < 10 ? times.toFixed(1) : Math.round(times)}× used` : `${left}% left`,
    );
  }

  draw(bars, { slot, berth, scale, lines, width }) {
    const { target } = this;
    const heightOf = (latency) => Math.max(3, (Math.min(latency, scale) / scale) * (FLOOR - HEADROOM));
    const sea = width - berth;
    const parts = lines.map(({ x }) => svg("path", { class: "grid-line", d: `M${x} 0V${STRIP_HEIGHT}` }));
    parts.push(svg("path", { class: "sea-floor", d: `M0 ${FLOOR + 1}H${sea}M${sea + 8} ${FLOOR + 1}H${width}` }));

    const runs = [];
    const marks = [];
    bars.forEach((bar, index) => {
      const x = (index + 0.5) * slot;
      const share = bar.checks ? bar.failures / bar.checks : 0;
      const hanging = share > 0 ? Math.max(9, share * FLOOR) : 0;
      if (hanging) {
        const inset = Math.min(1.5, slot / 5);
        const size = { width: slot - 2 * inset, height: hanging };
        marks.push(svg("rect", { class: "mark-fail", x: x - slot / 2 + inset, y: 0, ...size }));
      }
      if (bar.median_ms === null || FLOOR - hanging < 8) return;
      const y = Math.max(FLOOR - heightOf(bar.median_ms), hanging + 3);
      const before = runs.at(-1);
      if (before?.next === index) {
        before.points.push({ x, y });
        before.next = index + 1;
      } else {
        runs.push({ points: [{ x, y }], next: index + 1 });
      }
      // Off the scale: a gap in the water, like the break in an axis.
      if (bar.median_ms > scale) {
        marks.push(svg("rect", { class: "mark-break", x: x - slot / 2, y: y + 9, width: slot, height: 4 }));
      }
    });
    parts.push(...runs.map(({ points }) => svg("path", { class: "water", d: waterPath(points, slot) })), ...marks);

    const known = target.state !== "unknown";
    const quay = sea + 8;
    const level = FLOOR - (target.state === "down" ? 6 : heightOf(target.latency_ms ?? 0));
    if (known) {
      parts.push(svg("path", { class: "water", d: `M${quay} ${FLOOR}V${level}H${width}V${FLOOR}Z` }));
      if (target.latency_ms > scale) {
        parts.push(svg("rect", { class: "mark-break", x: quay, y: level + 9, width: width - quay, height: 4 }));
      }
    }
    const size = Math.min(berth / 290, (HEADROOM - 2) / -this.ship.top);
    this.berth.style.display = known ? "" : "none";
    this.berth.setAttribute("transform", `translate(${(quay + width) / 2} ${level + 1}) scale(${size})`);
    this.chart.replaceChildren(...parts);
  }
}

export class History {
  constructor({ onWindow }) {
    this.section = $("history");
    this.sheet = $("sheet");
    this.frame = $("sheet-frame");
    this.onWindow = onWindow;
    this.status = null;
    this.rows = [];
    this.reading = null; // index of the bar under the pointer or keyboard cursor

    this.sheet.addEventListener("pointermove", (event) => this.follow(event));
    this.sheet.addEventListener("pointerdown", (event) => this.follow(event));
    // A finger that lifts also "leaves". The values stay until the next tap somewhere else.
    this.sheet.addEventListener("pointerleave", (event) => event.pointerType === "touch" || this.hideReading());
    document.addEventListener("pointerdown", (event) => this.sheet.contains(event.target) || this.hideReading());
    this.frame.tabIndex = 0;
    this.frame.setAttribute("role", "group");
    this.frame.setAttribute("aria-label", "History of every service. Use the left and right arrow keys to read it.");
    this.frame.addEventListener("keydown", (event) => this.steer(event));
    this.frame.addEventListener("blur", () => this.hideReading());
    new ResizeObserver(() => {
      this.hideReading();
      this.draw();
    }).observe(this.sheet);
    keepTableRoles(this.sheet);
  }

  update(status) {
    this.status = status;
    this.section.hidden = false;
    this.section.classList.remove("is-loading");
    this.section.classList.toggle("no-history", !status.history_available);
    say($("history-title"), status.history_available ? `The last ${WINDOW_NAMES[status.window]}` : "Right now");
    this.renderWindows();

    const names = status.targets.map((target) => target.name).join();
    if (names !== this.names) {
      this.names = names;
      this.rows = status.targets.map((target, index) => new Row(target, index));
      this.sheet.tBodies[0].replaceChildren(...this.rows.map((row) => row.row));
      keepTableRoles(this.sheet);
    }
    this.rows.forEach((row, index) => row.update(status.targets[index]));

    // A young monitor has little to show. Skip the empty time before its first check.
    const { bars } = status.targets[0];
    const first = bars.findIndex((_, index) => status.targets.some((target) => target.bars[index].checks > 0));
    this.firstCheck = first < 0 ? null : first;
    this.skipped = clamp(this.firstCheck ?? bars.length, 0, Math.max(0, bars.length - FEWEST_BARS));

    this.draw();
    if (status.history_available) {
      this.renderNumbers();
      if (this.reading !== null) this.showReading(this.reading);
    }
    this.renderNotes();
  }

  bars(target) {
    return target.bars.slice(this.skipped);
  }

  // Called when the visitor picks a ship in the harbor.
  choose(name) {
    for (const { row } of this.rows) row.classList.toggle("is-chosen", row.id === `log-${name}`);
    const row = $(`log-${name}`);
    if (!row) return;
    row.focus({ preventScroll: true });
    row.scrollIntoView({ block: "center" });
  }

  // --- Drawing ---------------------------------------------------------------------------

  draw() {
    const width = this.rows[0]?.strip.clientWidth;
    if (!this.status || !width) return;
    const bars = this.bars(this.status.targets[0]);
    const berth = width < 420 ? 74 : 104;
    const slot = (width - berth) / Math.max(1, bars.length);
    this.slot = slot;
    const lines = this.status.history_available && bars.length ? this.timeLines(bars, width - berth) : [];
    const scale = latencyScale(this.status.targets, (target) => this.bars(target));
    this.scale = scale;
    for (const row of this.rows) row.draw(this.bars(row.target), { slot, berth, scale, lines, width });

    const axis = $("axis");
    axis.replaceChildren(svg("text", { x: width - berth + 8, y: 15, text: "Now" }));
    let free = 0; // where the next words may start
    for (const { x, text } of lines) {
      axis.append(svg("path", { class: "grid-line", d: `M${x} 0V${AXIS_HEIGHT}` }));
      const end = x + 12 + text.length * 7.5;
      if (x < free || end > width - berth) continue;
      axis.append(svg("text", { x: x + 5, y: 15, text }));
      free = end;
    }
  }

  // Grid lines fall on round local times: quarter hours, six-hour marks, midnights or Mondays.
  timeLines(bars, width) {
    const start = bars[0].start;
    const span = this.status.step_seconds * bars.length;
    const time = new Date(start * 1000);
    time.setSeconds(0, 0);
    let step;
    let label;
    if (span <= 3600) {
      time.setMinutes(Math.floor(time.getMinutes() / 15) * 15);
      step = () => time.setMinutes(time.getMinutes() + 15);
      label = { hour: "numeric", minute: "2-digit" };
    } else if (span <= 86400) {
      const hours = span <= 8 * 3600 ? 1 : 6;
      time.setHours(Math.floor(time.getHours() / hours) * hours, 0);
      step = () => time.setHours(time.getHours() + hours);
      label = { hour: "numeric" };
    } else {
      time.setHours(0, 0);
      const days = span <= 8 * 86400 ? 1 : 7;
      if (days === 7) time.setDate(time.getDate() - ((time.getDay() + 6) % 7));
      step = () => time.setDate(time.getDate() + days);
      label = days === 7 ? { month: "short", day: "numeric" } : { weekday: "short" };
    }
    const lines = [];
    for (; time / 1000 < start + span; step()) {
      const x = ((time / 1000 - start) / span) * width;
      if (x < 0) continue;
      const midnight = span <= 86400 && time.getHours() === 0 && time.getMinutes() === 0;
      const format = midnight ? { weekday: "long" } : label;
      lines.push({ x, text: new Intl.DateTimeFormat(undefined, format).format(time) });
    }
    return lines;
  }

  renderWindows() {
    const group = $("windows");
    if (!group.querySelector("input")) {
      for (const name of this.status.windows) {
        const input = html("input", { type: "radio", name: "window", value: name });
        input.addEventListener("change", () => {
          this.hideReading();
          this.section.classList.add("is-loading"); // dimmed for a new range, not for every refresh
          this.onWindow(name);
        });
        group.append(html("label", {}, input, name === "1h" ? "1 hour" : WINDOW_NAMES[name]));
      }
    }
    for (const input of group.querySelectorAll("input")) input.checked = input.value === this.status.window;
  }

  renderNotes() {
    const { status } = this;
    if (!status.history_available || this.firstCheck === null) {
      const reason = status.history_available
        ? "There are no checks in this time range yet."
        : "The history could not be loaded.";
      say($("notes"), `${reason} This is the state right now.`);
      $("outages").replaceChildren();
      return;
    }
    const notes = [`The highest water stands for ${milliseconds(this.scale)}.`];
    if (this.firstCheck > 1) {
      notes.push(`The first check in this log is from ${clock(status.targets[0].bars[this.firstCheck].start)}.`);
    }
    const found = status.targets
      .flatMap((target) => target.outages.map((outage) => ({ ...outage, label: target.label })))
      .sort((a, b) => b.start - a.start);
    if (found.length === 0) notes.push(`There were no outages in the last ${WINDOW_NAMES[status.window]}.`);
    say($("notes"), notes.join(" "));

    const items = found.map(({ label, start, end }) => {
      let when = ` has been down since ${clock(start)}.`;
      if (end) {
        const times = end - start < 120 ? clock(start) : timeRange(start, end);
        when = ` was down for ${duration(end - start)}, ${times}.`;
      }
      return html("li", {}, html("strong", { text: label }), when);
    });
    const list = items.length ? [html("h3", { text: "Outages" }), html("ul", {}, ...items)] : [];
    $("outages").replaceChildren(...list);
  }

  renderNumbers() {
    const { targets } = this.status;
    const head = html("tr", {}, html("th", { scope: "col", text: "Time" }));
    head.append(...targets.map((target) => html("th", { scope: "col", text: target.label })));
    const rows = this.bars(targets[0]).map((bar, index) =>
      html(
        "tr",
        {},
        html("th", { scope: "row", text: this.barTime(bar) }),
        ...targets.map((target) => html("td", { text: barReading(this.bars(target)[index]) })),
      ),
    );
    $("numbers").replaceChildren(html("thead", {}, head), html("tbody", {}, ...rows.reverse()));
  }

  // --- Reading one moment ----------------------------------------------------------------

  barTime(bar) {
    return timeRange(bar.start, bar.start + this.status.step_seconds);
  }

  follow(event) {
    const strip = event.target.closest(".strip");
    if (!strip || !this.status?.history_available) return this.hideReading();
    const index = Math.floor((event.clientX - strip.getBoundingClientRect().left) / this.slot);
    if (index >= this.bars(this.status.targets[0]).length) return this.hideReading();
    this.showReading(index, strip);
  }

  steer(event) {
    if (event.target !== this.frame || !this.status?.history_available) return;
    const last = this.bars(this.status.targets[0]).length - 1;
    const moves = { ArrowLeft: -1, ArrowRight: 1, Home: -last, End: last };
    if (event.key === "Escape") this.hideReading();
    if (!(event.key in moves)) return;
    event.preventDefault();
    this.showReading(this.reading === null ? last : this.reading + moves[event.key]);
    const { targets } = this.status;
    const values = targets.map((target) => `${target.label} ${barReading(this.bars(target)[this.reading])}`);
    say($("spoken"), `${$("reading").textContent}. ${values.join(", ")}.`);
  }

  showReading(index, strip = this.rows[0].strip) {
    const bars = this.bars(this.status.targets[0]);
    this.reading = clamp(index, 0, bars.length - 1);
    const x = (this.reading + 0.5) * this.slot;

    const frame = this.frame.getBoundingClientRect();
    const last = this.rows.at(-1).strip.getBoundingClientRect();
    const left = strip.getBoundingClientRect().left - frame.left + x;
    // Rows are tall on small screens, so the time is shown right above the one in use.
    const above = small.matches ? strip : $("axis");
    const top = above.getBoundingClientRect().top - frame.top - 4;
    const crosshair = $("crosshair");
    crosshair.hidden = false;
    crosshair.style.left = `${left}px`;
    crosshair.style.top = `${top}px`;
    crosshair.style.height = `${last.bottom - frame.top - top}px`;

    const when = $("reading");
    when.hidden = false;
    say(when, this.barTime(bars[this.reading]));
    const half = when.offsetWidth / 2;
    when.style.left = `${clamp(left, half, frame.width - half)}px`;
    when.style.top = `${top}px`;

    const flip = x > bars.length * this.slot - 80;
    for (const row of this.rows) {
      row.cursor.setAttribute("d", `M${x} 0V${STRIP_HEIGHT}`);
      say(row.value, barReading(this.bars(row.target)[this.reading]));
      row.value.setAttribute("x", flip ? x - 8 : x + 8);
      row.value.setAttribute("text-anchor", flip ? "end" : "start");
    }
  }

  hideReading() {
    if (this.reading === null) return;
    this.reading = null;
    $("crosshair").hidden = true;
    $("reading").hidden = true;
    for (const row of this.rows) {
      row.cursor.removeAttribute("d");
      say(row.value, "");
    }
  }
}

// Small screens lay the rows out as grids. Browsers then stop announcing them as a table,
// unless the roles are spelled out.
export function keepTableRoles(table) {
  const roles = { TABLE: "table", THEAD: "rowgroup", TBODY: "rowgroup", TR: "row", TD: "cell" };
  for (const node of [table, ...table.querySelectorAll("thead, tbody, tr, th, td")]) {
    const header = node.scope === "row" ? "rowheader" : "columnheader";
    node.setAttribute("role", roles[node.tagName] ?? header);
  }
}
