// Draws /api/status: one strip per service, all on the same clock.
// Names and URLs come from the API, so they only ever enter the page as text.

const REFRESH_MS = 30_000;
const STRIP_HEIGHT = 60;
const AXIS_HEIGHT = 26;
const BAR_GAP = 2;

const WINDOW_NAMES = { "1h": "1 hour", "24h": "24 hours", "7d": "7 days", "30d": "30 days" };
const STATE_NAMES = { up: "Up", slow: "Slow", down: "Down", unknown: "Not checked yet" };
const STATE_ICONS = {
  up: "M3 7.5 6 10.5 11.5 4",
  slow: "M7 2.5V7l3 2M1.5 7a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0-11 0",
  down: "M3 3l8 8M11 3l-8 8",
  unknown: "M3 7h8",
};

const $ = (id) => document.getElementById(id);
const page = $("history");

let status = null; // the last answer from the API
let chosenWindow = new URLSearchParams(location.search).get("window");
let request = null; // the fetch in progress, so a newer one can replace it
let reading = null; // index of the bar under the pointer or keyboard cursor
let failed = false; // the last refresh failed, so the page says that instead of its age

// --- Small helpers -----------------------------------------------------------------------

function element(tag, { text, ...attributes } = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  if (text !== undefined) node.textContent = text;
  node.append(...children);
  return node;
}

function shape(tag, attributes) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
}

// Only touches the page when the words change, so screen readers do not repeat themselves.
function say(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

// Small screens have no column headings, so the values carry their own words there.
const onSmall = (text) => element("span", { class: "small-only", text });

const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

function milliseconds(value) {
  if (value === null) return "No answer";
  return value < 1000 ? `${Math.round(value)} ms` : `${(value / 1000).toFixed(2)} s`;
}

// Rounds down: 99.996% must not turn into 100% when a check did fail.
function percent(share) {
  return `${(Math.floor(share * 10_000) / 100).toString()}%`;
}

function duration(seconds) {
  if (seconds < 90) return `${Math.round(seconds)} seconds`;
  if (seconds < 90 * 60) return `${Math.round(seconds / 60)} minutes`;
  if (seconds < 48 * 3600) return `${Number((seconds / 3600).toFixed(1))} hours`;
  return `${Number((seconds / 86400).toFixed(1))} days`;
}

function clock(seconds, withDay = true) {
  const options = { hour: "numeric", minute: "2-digit" };
  if (withDay) Object.assign(options, { month: "short", day: "numeric" });
  return new Intl.DateTimeFormat(undefined, options).format(seconds * 1000);
}

// "Dec 15, 5:00 AM to 5:30 AM": the day is only repeated when it changes.
function timeRange(start, end) {
  const sameDay = new Date(start * 1000).toDateString() === new Date(end * 1000).toDateString();
  return `${clock(start)} to ${clock(end, !sameDay)}`;
}

const barTime = (start) => timeRange(start, start + status.step_seconds);

function stateIcon(state) {
  const icon = shape("svg", { viewBox: "0 0 14 14", "aria-hidden": "true" });
  icon.append(
    shape("path", {
      d: STATE_ICONS[state],
      fill: "none",
      stroke: "currentColor",
      "stroke-width": 2,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    }),
  );
  return icon;
}

// --- Headline ----------------------------------------------------------------------------

function headline(targets) {
  const named = (state) => targets.filter((target) => target.state === state);
  const [down, slow, unknown] = [named("down"), named("slow"), named("unknown")];
  if (unknown.length === targets.length) return "Waiting for the first checks";
  if (down.length === 1) return `${down[0].label} is down`;
  if (down.length > 1) return `${down.length} of ${targets.length} services are down`;
  if (slow.length === 1) return `${slow[0].label} is slow, the rest are fine`;
  if (slow.length > 1) return `${slow.length} of ${targets.length} services are slow`;
  if (unknown.length > 0) return `${targets.length - unknown.length} services are up`;
  return `All ${targets.length} services are up`;
}

function renderFreshness() {
  const times = status.targets.map((target) => target.checked_at).filter(Boolean);
  if (times.length === 0) return;
  const age = Math.max(0, Date.now() / 1000 - Math.max(...times));
  say($("freshness"), `Last checked ${duration(age)} ago.`);
}

// --- Strips ------------------------------------------------------------------------------

// All strips share one scale, so a taller bar is slower no matter whose it is. One extreme
// spike would flatten everything else, so the scale fits all but the slowest few bars and
// those are drawn with a break in them.
function latencyScale(targets) {
  const values = targets
    .flatMap((target) => [...target.bars.map((bar) => bar.median_ms), target.latency_ms])
    .filter((value) => value !== null)
    .sort((a, b) => a - b);
  if (values.length === 0) return 100;
  const usualTop = values[Math.floor((values.length - 1) * 0.97)];
  const wanted = Math.min(values.at(-1), usualTop * 1.2);
  const unit = 10 ** Math.floor(Math.log10(wanted));
  return [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((step) => step * unit >= wanted) * unit;
}

function barPath(x, width, from, to) {
  // Square where the bar starts, rounded at the end that carries the value.
  const radius = Math.min(3, width / 2, Math.abs(to - from));
  const curve = to < from ? radius : -radius;
  return (
    `M${x} ${from}V${to + curve}Q${x} ${to} ${x + radius} ${to}` +
    `H${x + width - radius}Q${x + width} ${to} ${x + width} ${to + curve}V${from}Z`
  );
}

function drawStrip(svg, target, scale, lines) {
  const width = svg.clientWidth;
  const slot = width / Math.max(1, target.bars.length);
  const bottom = STRIP_HEIGHT;
  const heightOf = (latency) => Math.max(3, (Math.min(latency, scale) / scale) * (bottom - 8));

  svg.replaceChildren(...lines.map((line) => gridLine(line.x, STRIP_HEIGHT)));
  target.bars.forEach((bar, index) => {
    const x = index * slot + BAR_GAP / 2;
    const barWidth = Math.max(1, slot - BAR_GAP);
    if (!bar.checks) {
      svg.append(
        shape("rect", { class: "bar-none", x, y: bottom - 2, width: barWidth, height: 2 }),
      );
      return;
    }
    const failed = bar.failures / bar.checks;
    const failHeight = failed > 0 ? Math.max(8, failed * bottom) : 0;
    if (failHeight) {
      svg.append(shape("path", { class: "bar-fail", d: barPath(x, barWidth, 0, failHeight) }));
    }
    const room = bottom - failHeight - BAR_GAP;
    if (bar.median_ms !== null && room >= 3) {
      const height = Math.min(heightOf(bar.median_ms), room);
      svg.append(
        shape("path", { class: "bar-time", d: barPath(x, barWidth, bottom, bottom - height) }),
      );
      if (bar.median_ms > scale) {
        svg.append(
          shape("rect", { x, y: bottom - height + 8, width: barWidth, height: 3, class: "break" }),
        );
      }
    }
  });

  if (target.state !== "unknown") {
    const y = target.state === "down" ? 6 : bottom - heightOf(target.latency_ms ?? 0);
    svg.append(shape("circle", { class: "pen", cx: width - 6, cy: Math.max(6, y), r: 5 }));
  }
}

function gridLine(x, height) {
  return shape("line", { class: "grid-line", x1: x, x2: x, y1: 0, y2: height });
}

// Grid lines fall on round local times: quarter hours, six-hour marks, midnights or Mondays.
function timeLines(width) {
  const start = status.targets[0].bars[0].start;
  const span = status.step_seconds * status.targets[0].bars.length;
  const time = new Date(start * 1000);
  time.setSeconds(0, 0);
  let step;
  let label;
  if (status.window === "1h") {
    time.setMinutes(Math.floor(time.getMinutes() / 15) * 15);
    step = () => time.setMinutes(time.getMinutes() + 15);
    label = { hour: "numeric", minute: "2-digit" };
  } else if (status.window === "24h") {
    time.setHours(Math.floor(time.getHours() / 6) * 6, 0);
    step = () => time.setHours(time.getHours() + 6);
    label = { hour: "numeric" };
  } else {
    time.setHours(0, 0);
    const days = status.window === "7d" ? 1 : 7;
    if (days === 7) time.setDate(time.getDate() - ((time.getDay() + 6) % 7));
    step = () => time.setDate(time.getDate() + days);
    label = days === 7 ? { month: "short", day: "numeric" } : { weekday: "short" };
  }
  const lines = [];
  for (; time / 1000 < start + span; step()) {
    const x = ((time / 1000 - start) / span) * width;
    if (x < 0) continue;
    const midnight = status.window === "24h" && time.getHours() === 0;
    const format = midnight ? { weekday: "long" } : label;
    lines.push({ x, text: new Intl.DateTimeFormat(undefined, format).format(time) });
  }
  return lines;
}

function drawAxis(lines, width) {
  const axis = $("axis");
  axis.replaceChildren();
  for (const { x, text } of lines) {
    axis.append(gridLine(x, AXIS_HEIGHT));
    if (x > width - 60) continue; // no room for the words before the edge
    const label = shape("text", { x: x + 5, y: 12 });
    label.textContent = text;
    axis.append(label);
  }
}

function drawSheet() {
  if (!status || !status.history_available || page.hidden) return;
  const strips = [...page.querySelectorAll(".strip")];
  const width = strips[0].clientWidth;
  const lines = timeLines(width);
  const scale = latencyScale(status.targets);
  drawAxis(lines, width);
  status.targets.forEach((target, index) => drawStrip(strips[index], target, scale, lines));

  const notes = [`The tallest bars are ${milliseconds(scale)}.`];
  const firstCheck = status.targets[0].bars.findIndex((bar) => bar.checks > 0);
  if (firstCheck > 1) {
    notes.push(
      `History starts on ${clock(status.targets[0].bars[firstCheck].start)}. The monitor was not running before that.`,
    );
  }
  say($("notes"), notes.join(" "));
}

function renderRow(target) {
  const strip = shape("svg", { class: "strip", role: "img", "aria-label": describe(target) });

  const state = element("span", { class: "state" }, stateIcon(target.state));
  state.append(STATE_NAMES[target.state]);
  const now = element("td", {}, state);
  const detail = currentDetail(target);
  if (detail) now.append(element("span", { class: "detail", text: detail }));

  const available = element("td");
  const budget = element("td");
  if (target.availability === null) {
    available.append(element("span", { class: "detail", text: "No data yet" }));
    budget.append(element("span", { class: "detail", text: "No data yet" }));
  } else {
    available.append(
      element("span", { class: "value", text: percent(target.availability) }, onSmall(" available")),
      element("span", { class: "detail", text: `goal ${target.slo_percent}%` }),
    );
    const left = Math.max(0, target.budget_left);
    const fill = element("span");
    fill.style.width = `${left * 100}%`;
    const meter = element("span", { class: "meter", "aria-hidden": "true" }, fill);
    budget.append(
      meter,
      target.budget_left < 0
        ? element("span", {
            class: "detail is-missed",
            text: `${timesOver(1 - target.budget_left)} the budget`,
          })
        : element(
            "span",
            { class: "detail", text: `${Math.floor(left * 100)}%` },
            onSmall(" of error budget"),
            " left",
          ),
    );
  }

  const name = element("a", { href: target.url, rel: "noopener", text: target.label });
  const row = element(
    "tr",
    { class: `is-${target.state}` },
    element("th", { scope: "row" }, name),
    element("td", {}, strip),
    now,
    available,
    budget,
  );
  keepTableRoles(row);
  return row;
}

// Small screens lay the rows out as grids. Browsers then stop announcing them as a table,
// unless the roles are spelled out.
function keepTableRoles(root) {
  const roles = { TABLE: "table", THEAD: "rowgroup", TBODY: "rowgroup", TR: "row", TD: "cell" };
  for (const node of [root, ...root.querySelectorAll("thead, tbody, tr, th, td")]) {
    const header = node.scope === "row" ? "rowheader" : "columnheader";
    node.setAttribute("role", roles[node.tagName] ?? header);
  }
}

// How fast it answers, or since when it is not answering.
function currentDetail(target) {
  if (target.state === "unknown") return "";
  if (target.state !== "down") return milliseconds(target.latency_ms);
  const ongoing = target.outages.find((outage) => outage.end === null);
  return ongoing ? `since ${clock(ongoing.start, false)}` : "";
}

const timesOver = (times) => `${times < 10 ? times.toFixed(1) : Math.round(times)}×`;

function describe(target) {
  if (target.availability === null) return `${target.label}: no checks in this time range`;
  const failed = Math.round(target.bars.reduce((sum, bar) => sum + bar.failures, 0));
  return (
    `${target.label}: ${percent(target.availability)} available, ` +
    `${failed ? plural(failed, "failed check") : "no failed checks"}, ` +
    `median response ${milliseconds(target.median_ms)}`
  );
}

// --- Reading one moment ------------------------------------------------------------------

function barReading(bar) {
  if (!bar.checks) return "No checks";
  const checks = Math.max(1, Math.round(bar.checks));
  const failed = Math.ceil(bar.failures - 0.01); // Prometheus estimates, so counts have decimals
  return failed > 0 ? `${failed} of ${checks} failed` : milliseconds(bar.median_ms);
}

function showReading(index) {
  const strips = [...page.querySelectorAll(".strip")];
  const bars = status.targets[0].bars;
  reading = Math.min(bars.length - 1, Math.max(0, index));

  const frame = $("sheet").parentElement.getBoundingClientRect();
  const first = strips[0].getBoundingClientRect();
  const last = strips.at(-1).getBoundingClientRect();
  const x = first.left - frame.left + ((reading + 0.5) / bars.length) * first.width;

  const crosshair = $("crosshair");
  crosshair.style.left = `${x}px`;
  crosshair.style.top = `${first.top - frame.top}px`;
  crosshair.style.height = `${last.bottom - first.top}px`;
  crosshair.hidden = false;

  const list = element("dl");
  for (const target of status.targets) {
    const name = element("dt", { text: target.label });
    list.append(element("div", {}, name, element("dd", { text: barReading(target.bars[reading]) })));
  }
  const box = $("reading");
  box.replaceChildren(element("p", { text: barTime(bars[reading].start) }), list);
  box.hidden = false;
  const left = x + 16 + box.offsetWidth > frame.width ? x - 16 - box.offsetWidth : x + 16;
  box.style.left = `${Math.max(0, left)}px`;
  box.style.top = `${first.top - frame.top + 8}px`;
}

function hideReading() {
  reading = null;
  $("crosshair").hidden = true;
  $("reading").hidden = true;
}

// --- Table, outages, drills --------------------------------------------------------------

function renderNumbers() {
  const head = element("tr", {}, element("th", { scope: "col", text: "Time" }));
  for (const target of status.targets) {
    head.append(element("th", { scope: "col", text: target.label }));
  }
  const rows = status.targets[0].bars.map((bar, index) => {
    const row = element("tr", {}, element("th", { scope: "row", text: barTime(bar.start) }));
    for (const target of status.targets) {
      row.append(element("td", { text: barReading(target.bars[index]) }));
    }
    return row;
  });
  $("numbers").replaceChildren(
    element("thead", {}, head),
    element("tbody", {}, ...rows.reverse()),
  );
}

function renderOutages() {
  const range = status.window === "1h" ? "hour" : WINDOW_NAMES[status.window];
  const found = status.targets
    .flatMap((target) => target.outages.map((outage) => ({ ...outage, label: target.label })))
    .sort((a, b) => b.start - a.start);
  if (found.length === 0) {
    $("outage-list").replaceChildren(element("p", { text: `None in the last ${range}.` }));
    return;
  }
  const items = found.map(({ label, start, end }) => {
    let when = ` has been down since ${clock(start)}.`;
    if (end) {
      const times = end - start < 120 ? clock(start) : timeRange(start, end);
      when = ` was down for ${duration(end - start)}, ${times}.`;
    }
    return element("li", {}, element("strong", { text: label }), when);
  });
  $("outage-list").replaceChildren(element("ul", {}, ...items));
}

async function renderDrills() {
  const answer = await fetch("/static/drills.json");
  if (!answer.ok) return; // the drills have not been run yet
  const report = await answer.json();
  const longest = Math.max(...report.drills.map((drill) => drill.recovered_seconds));
  const phase = (name, seconds) => {
    const bar = element("span", { class: name });
    bar.style.width = `${(seconds / longest) * 72}%`;
    return bar;
  };
  const rows = report.drills.map((drill) => {
    const { noticed_seconds: noticed, recovered_seconds: recovered } = drill;
    return element(
      "tr",
      {},
      element(
        "th",
        { scope: "row" },
        element("span", { text: drill.title }),
        element("span", { class: "detail", text: drill.what_happened }),
      ),
      element(
        "td",
        {},
        element(
          "div",
          { class: "duration" },
          phase("until-noticed", noticed),
          phase("until-healthy", recovered - noticed),
          element("strong", { text: `${Math.round(recovered)} s` }),
        ),
        element("span", {
          class: "detail",
          text: `noticed after ${noticed < 1 ? "less than 1" : Math.round(noticed)} s`,
        }),
      ),
      element(
        "td",
        { text: `${drill.failed_requests} of ${drill.requests.toLocaleString()}` },
        onSmall(" requests failed"),
      ),
    );
  });
  $("drill-table").tBodies[0].replaceChildren(...rows);
  const day = new Intl.DateTimeFormat(undefined, { dateStyle: "long" });
  say($("drill-note"), `Measured on ${day.format(new Date(report.ran_at))}.`);
  $("drills").hidden = false;
}

// --- Loading -----------------------------------------------------------------------------

function renderWindows() {
  const group = $("windows");
  if (group.querySelector("input")) return;
  for (const name of status.windows) {
    const input = element("input", { type: "radio", name: "window", value: name });
    input.checked = name === status.window;
    input.addEventListener("change", () => {
      chosenWindow = name;
      const url = new URL(location.href);
      url.searchParams.set("window", name);
      history.replaceState(null, "", url);
      page.classList.add("is-loading"); // dimmed for a new range, not for every refresh
      load();
    });
    group.append(element("label", {}, input, WINDOW_NAMES[name]));
  }
}

function render() {
  say($("headline"), headline(status.targets));
  document.title = `${headline(status.targets)} | Service Reliability Monitor`;
  renderFreshness();
  say($("served-by"), `This page was answered by ${status.served_by}.`);
  page.hidden = false;
  page.classList.toggle("no-history", !status.history_available);
  renderWindows();
  $("sheet").tBodies[0].replaceChildren(...status.targets.map(renderRow));
  if (!status.history_available) {
    say($("notes"), "The history could not be loaded. What you see is the state right now.");
    $("outages").hidden = true;
    return;
  }
  drawSheet();
  renderNumbers();
  renderOutages();
  $("outages").hidden = false;
  if (reading !== null) showReading(reading);
}

function explainFailure(reason) {
  failed = true;
  if (status) {
    const last = clock(status.generated_at, false);
    say($("freshness"), `${reason} Showing the state from ${last}. Trying again soon.`);
  } else {
    say($("headline"), "No data to show right now");
    say($("freshness"), `${reason} Trying again every 30 seconds.`);
  }
}

async function load() {
  request?.abort();
  const current = new AbortController();
  request = current;
  try {
    const query = chosenWindow ? `?window=${encodeURIComponent(chosenWindow)}` : "";
    const answer = await fetch(`/api/status${query}`, { signal: current.signal });
    if (answer.status === 422 && chosenWindow) {
      chosenWindow = null; // a range from the address bar that this monitor does not have
      return load();
    }
    if (!answer.ok) {
      const { detail } = await answer.json().catch(() => ({}));
      explainFailure(`${detail ?? "The monitor had a problem"}.`);
      return;
    }
    status = await answer.json();
    failed = false;
    render();
  } catch (error) {
    if (error.name !== "AbortError") explainFailure("The monitor did not answer.");
  } finally {
    if (request === current) page.classList.remove("is-loading");
  }
}

// --- Wiring ------------------------------------------------------------------------------

const sheet = $("sheet");
sheet.addEventListener("pointermove", (event) => {
  const strip = event.target.closest(".strip");
  if (!strip || !status?.history_available) return hideReading();
  const box = strip.getBoundingClientRect();
  const count = status.targets[0].bars.length;
  showReading(Math.floor(((event.clientX - box.left) / box.width) * count));
});
sheet.addEventListener("pointerleave", hideReading);

const frame = sheet.parentElement;
frame.tabIndex = 0;
frame.setAttribute("role", "group");
frame.setAttribute("aria-label", "Service history. Use the left and right arrow keys to read it.");
frame.addEventListener("keydown", (event) => {
  if (event.target !== frame || !status?.history_available) return;
  const last = status.targets[0].bars.length - 1;
  const moves = { ArrowLeft: -1, ArrowRight: 1, Home: -last, End: last };
  if (event.key === "Escape") hideReading();
  if (!(event.key in moves)) return;
  event.preventDefault();
  showReading(reading === null ? last : reading + moves[event.key]);
});
frame.addEventListener("blur", hideReading);

new ResizeObserver(() => {
  hideReading();
  drawSheet();
}).observe(sheet);

setInterval(() => status && !failed && renderFreshness(), 1000);
setInterval(() => document.hidden || load(), REFRESH_MS);
document.addEventListener("visibilitychange", () => document.hidden || load());

keepTableRoles(sheet);
load();
renderDrills();
