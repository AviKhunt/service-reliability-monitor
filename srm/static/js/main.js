// Loads /api/status and hands it to the parts of the page.

import { $, html, say } from "./dom.js";
import { showDrills } from "./drills.js";
import { flagIcon, MEANINGS, STATE_FLAGS } from "./flags.js";
import { clock, duration, STATE_WORDS } from "./format.js";
import { History } from "./history.js";
import { drawMorning } from "./lighthouse.js";
import { Harbor, REPLAYS } from "./port.js";
import { Sea } from "./sea.js";

const REFRESH_MS = 30_000;

let status = null; // the last answer from the API
let chosenWindow = new URLSearchParams(location.search).get("window");
let request = null; // the fetch in progress, so a newer one can replace it
let failed = false; // the last refresh failed, so the page says that instead of its age

const log = new History({ onWindow: chooseWindow });
const sea = new Sea({ onChoose: (target) => log.choose(target.name) });
const harbor = new Harbor();

function chooseWindow(name) {
  chosenWindow = name;
  const url = new URL(location.href);
  url.searchParams.set("window", name);
  history.replaceState(null, "", url);
  load();
}

// Services of different companies do not break in the same moment. If nothing answers, the
// connection of the monitor is the more likely cause.
const nothingAnswers = (targets) => targets.length > 1 && targets.every((target) => target.state === "down");

function headline(targets) {
  const named = (state) => targets.filter((target) => target.state === state);
  const [down, slow, unknown] = [named("down"), named("slow"), named("unknown")];
  if (unknown.length === targets.length) return "Waiting for the first checks";
  if (nothingAnswers(targets)) return "Nothing answers right now";
  if (down.length === 1) return `${down[0].label} is down`;
  if (down.length > 1) return `${down.length} of ${targets.length} services are down`;
  if (slow.length === 1) return `${slow[0].label} is slow right now`;
  if (slow.length > 1) return `${slow.length} of ${targets.length} services are slow`;
  if (unknown.length > 0) return `${targets.length - unknown.length} services are healthy`;
  return `All ${targets.length} services are healthy`;
}

function renderFreshness() {
  const times = status.targets.map((target) => target.checked_at).filter(Boolean);
  if (times.length === 0) return;
  const age = Math.max(0, Date.now() / 1000 - Math.max(...times));
  const doubt = nothingAnswers(status.targets) ? ". The monitor itself may be offline." : "";
  say($("freshness"), `Checked ${duration(age)} ago${doubt}`);
}

function explainFailure(reason) {
  failed = true;
  if (status) {
    const last = clock(status.generated_at, false);
    say($("freshness"), `${reason} This is how it looked at ${last}. Trying again soon.`);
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
    // Vercel may answer from its cache, which all visitors share. The browser's own copy is too old.
    const options = { signal: current.signal, cache: "no-cache" };
    const answer = await fetch(`/api/status${query}`, options);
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
    say($("headline"), headline(status.targets));
    document.title = `${headline(status.targets)} | Service Reliability Monitor`;
    renderFreshness();
    say($("served-by"), `This page was answered by ${status.served_by}.`);
    sea.update(status);
    log.update(status);
  } catch (error) {
    if (error.name !== "AbortError") explainFailure("The monitor did not answer.");
  } finally {
    if (request === current) log.section.classList.remove("is-loading");
  }
}

$("hoist").append(flagIcon("S"), flagIcon("R"), flagIcon("M"));
$("flag-key").append(
  ...Object.entries(STATE_FLAGS).map(([state, letter]) =>
    html("li", { title: `Signal flag ${letter}: "${MEANINGS[letter]}"` }, flagIcon(letter), STATE_WORDS[state]),
  ),
);

drawMorning($("morning"));
showDrills({ playable: Object.keys(REPLAYS), onReplay: (name) => harbor.play(name) });

setInterval(() => status && !failed && renderFreshness(), 1000);
setInterval(() => document.hidden || load(), REFRESH_MS);
document.addEventListener("visibilitychange", () => document.hidden || load());
load();
