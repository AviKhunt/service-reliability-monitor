// The rules of the harbor: a small model of the Kubernetes cluster. No drawing in here, so it can
// be tested on its own (tests/js/port-sim.test.js).
//
// Three containers answer requests. The load balancer sends each request to any container it
// believes in, whether or not that container still answers. A request is lost when the belief is
// out of date, which is also why requests were lost on the real cluster.

export const COPIES = 3;
const SLOTS = 3; // places on one pier, so one pier can hold every copy
export const GOAL = 0.995;
export const REQUESTS_PER_SECOND = 10;

// Seconds after the failure. "ready" and the long "unnoticed" times were measured on the real
// cluster (see drills.json), the rest follows from the settings in k8s/monitor.yaml.
export const TIMES = {
  remove: { unnoticed: 0.3, placed: 5, ready: 7.1 },
  crash: { unnoticed: 1, restart: 3, ready: 7.9 },
  freeze: { unnoticed: 3.5, restart: 20, ready: 27.7 },
  power: { unnoticed: 47.9, replaced: 74, ready: 80.3 },
  broken: { givenUp: 60.8 },
};

// --- Container numbers -------------------------------------------------------------------
// Real containers carry an ISO 6346 number: owner, serial and a check digit.

const LETTER_VALUES = {};
let value = 10;
for (const letter of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") {
  if (value % 11 === 0) value += 1;
  LETTER_VALUES[letter] = value;
  value += 1;
}

export function checkDigit(code) {
  const sum = [...code].reduce(
    (total, character, place) => total + (LETTER_VALUES[character] ?? Number(character)) * 2 ** place,
    0,
  );
  return (sum % 11) % 10;
}

export const containerNumber = (serial) => `SRMU ${serial} ${checkDigit(`SRMU${serial}`)}`;

// --- The port ----------------------------------------------------------------------------

export class Port {
  constructor(random = Math.random) {
    this.random = random;
    this.reset();
  }

  reset() {
    this.time = 0;
    this.answered = 0;
    this.lost = 0;
    this.log = [{ time: 0, text: "Three containers are healthy. Every request gets an answer.", kind: "harbor" }];
    this.requests = []; // what happened to each request, until the drawing has shown it
    this.queue = []; // things that will happen, soonest first
    this.unsent = 0; // fraction of the next request
    this.lastAction = -Infinity;
    this.trouble = null; // since when, and how much was lost before it
    this.extra = 0; // one more copy than usual while they are being spread out
    this.serial = 481_206;
    this.piers = ["A", "B"].map((name) => ({ name, power: true, epoch: 0 }));
    this.containers = [];
    this.trial = null; // a broken version hanging from the crane
    for (const pier of [0, 1, 1]) this.put(pier, "ready");
  }

  // --- Looking at it ---------------------------------------------------------------------

  get healthy() {
    return this.containers.filter((container) => container.phase === "ready");
  }

  get availability() {
    const all = this.answered + this.lost;
    return all ? this.answered / all : 1;
  }

  // Every copy on one pier, although the other one could take some.
  get crowded() {
    const [first, ...rest] = this.healthy;
    return (
      this.healthy.length === COPIES &&
      this.piers.every((pier) => pier.power) &&
      rest.every((container) => container.pier === first.pier)
    );
  }

  // Runs faster while nothing is about to happen, so nobody has to watch a minute of waiting.
  get speed() {
    const next = this.queue.length ? this.queue[0].at - this.time : 0;
    if (!this.queue.length || this.time - this.lastAction < 4 || next < 2.5) return 1;
    return next > 12 ? 12 : 4;
  }

  // --- What the visitor can do -----------------------------------------------------------

  remove(container) {
    if (!container || container.phase === "sinking") return;
    this.act(`You deleted container ${container.serial}.`);
    this.change(container, "sinking", { serving: false });
    this.later(TIMES.remove.unnoticed, () => (container.listed = false), container);
    this.later(2.4, () => this.forget(container), container);
    this.reconcile();
  }

  crash(container) {
    if (!container || container.phase !== "ready") return;
    const { unnoticed, restart, ready } = TIMES.crash;
    container.crashes += 1;
    // The first restart is immediate. After that Kubernetes waits 10 seconds, then 20, then 40.
    const patience = container.crashes > 1 ? 10 * 2 ** Math.min(container.crashes - 2, 5) : 0;
    this.act(
      `You crashed the program in container ${container.serial}.` +
        (patience ? ` It keeps crashing, so Kubernetes waits ${patience} seconds before the next try.` : ""),
    );
    this.change(container, "crashed", { serving: false });
    this.later(unnoticed, () => (container.listed = false), container);
    this.later(restart + patience, () => this.restart(container), container);
    this.later(ready + patience, () => this.open(container), container);
  }

  freeze(container) {
    if (!container || container.phase !== "ready") return;
    const { unnoticed, restart, ready } = TIMES.freeze;
    this.act(`You froze container ${container.serial}. It looks fine, but it no longer answers.`);
    this.change(container, "frozen", { serving: false });
    this.later(unnoticed, () => {
      container.listed = false;
      this.say(`Container ${container.serial} missed two checks. It gets no more requests.`);
    }, container);
    this.later(restart, () => {
      this.say("Still no answer. Kubernetes restarts it.");
      this.restart(container);
    }, container);
    this.later(ready, () => this.open(container), container);
  }

  cutPower(index) {
    const pier = this.piers[index];
    if (!pier.power) return;
    pier.power = false;
    pier.epoch += 1;
    this.act(`You cut the power to pier ${pier.name}.`);
    for (const container of this.alive.filter((c) => c.pier === index)) {
      this.change(container, "dark", { serving: false });
    }
    const onPier = () => this.alive.filter((c) => c.pier === index);

    const { unnoticed, replaced, ready } = TIMES.power;
    this.laterOn(pier, unnoticed, () => {
      for (const container of onPier()) container.listed = false;
      this.say(
        `Pier ${pier.name} has been silent for 48 seconds, so it gets no more requests.` +
          (onPier().length ? " Kubernetes waits a little longer in case it comes back." : ""),
      );
    });
    this.laterOn(pier, replaced, () => {
      for (const container of onPier()) container.givenUp = true;
      this.reconcile({ placed: 4, ready: ready - replaced });
    });
  }

  restorePower(index) {
    const pier = this.piers[index];
    if (pier.power) return;
    pier.power = true;
    pier.epoch += 1;
    this.act(`You switched the power on pier ${pier.name} back on.`);
    for (const container of this.containers.filter((c) => c.pier === index && c.phase === "dark")) {
      if (container.givenUp) {
        this.forget(container);
      } else {
        this.later(2, () => this.restart(container), container);
        this.later(TIMES.crash.ready, () => this.open(container), container);
      }
    }
    this.reconcile();
    if (this.crowded) this.say("Kubernetes never moves a running container, so all three stay on one pier.");
  }

  // What the runbook says to do after a node comes back.
  spread() {
    if (!this.crowded) return;
    this.act("You asked for a fresh copy on the empty pier. An old one leaves once it works.");
    this.extra = 1;
    this.reconcile();
  }

  shipBrokenVersion() {
    if (this.trial) return;
    this.act("You shipped a version that cannot start. The old ones stay until it proves that it works.");
    const trial = { since: this.time, rejected: null };
    this.trial = trial;
    this.laterOn(null, TIMES.broken.givenUp, () => {
      trial.rejected = this.time;
      this.say("Not ready after 60 seconds. The update is rolled back and nobody noticed.");
    });
    this.laterOn(null, TIMES.broken.givenUp + 2.4, () => (this.trial = null));
  }

  // --- Time passes -----------------------------------------------------------------------

  advance(seconds) {
    const end = this.time + seconds;
    while (this.queue.length && this.queue[0].at <= end) {
      const event = this.queue.shift();
      this.sendRequests(event.at);
      if (event.valid()) event.run();
      this.watch();
    }
    this.sendRequests(end);
  }

  sendRequests(until) {
    this.unsent += (until - this.time) * REQUESTS_PER_SECOND;
    this.time = until;
    for (; this.unsent >= 1; this.unsent -= 1) {
      const listed = this.containers.filter((container) => container.listed);
      const container = listed[Math.floor(this.random() * listed.length)];
      const ok = Boolean(container?.serving);
      if (ok) this.answered += 1;
      else this.lost += 1;
      this.requests.push({ container, ok });
    }
  }

  // Notices when trouble starts and when it is over.
  watch() {
    if (this.extra && this.healthy.length > COPIES) {
      this.extra = 0;
      this.reconcile();
      this.say("Both piers have a container again. Losing one pier can no longer take down all three.", "good");
    }
    const fine = this.healthy.length >= COPIES;
    if (!fine && !this.trouble) {
      this.trouble = { since: this.time, lost: this.lost };
    } else if (fine && this.trouble) {
      const took = (this.time - this.trouble.since).toFixed(1);
      const lost = this.lost - this.trouble.lost;
      this.trouble = null;
      this.say(
        `Three healthy containers again after ${took} seconds. ` +
          (lost === 0 ? "No request was lost." : `${lost} ${lost === 1 ? "request was" : "requests were"} lost.`),
        "good",
      );
    }
  }

  // --- Inner workings --------------------------------------------------------------------

  act(text) {
    this.lastAction = this.time;
    this.say(text, "you");
    queueMicrotask(() => this.watch());
  }

  say(text, kind = "harbor") {
    this.log.push({ time: this.time, text, kind });
  }

  put(pier, phase) {
    const taken = new Set(
      this.containers.filter((c) => c.pier === pier && c.phase !== "sinking").map((c) => c.slot),
    );
    const slot = [1, 0, 2].find((place) => !taken.has(place));
    this.serial += 1;
    const ready = phase === "ready";
    const container = {
      serial: this.serial,
      number: containerNumber(this.serial),
      pier,
      slot,
      phase,
      since: this.time,
      serving: ready, // does it answer?
      listed: ready, // does the load balancer send requests to it?
      crashes: 0,
      restarts: 0,
      epoch: 0,
    };
    this.containers.push(container);
    return container;
  }

  // Copies that count. One that fell into the water or was given up does not.
  get alive() {
    return this.containers.filter((c) => !["sinking", "leaving"].includes(c.phase) && !c.givenUp);
  }

  // The heart of Kubernetes: compare what there is with what there should be, and fix it.
  reconcile(times = TIMES.remove) {
    const wanted = COPIES + this.extra;
    const load = (index) =>
      this.containers.filter((c) => c.pier === index && !["sinking", "leaving"].includes(c.phase)).length;

    while (this.alive.length < wanted) {
      const [pier] = [0, 1]
        .filter((index) => this.piers[index].power && load(index) < SLOTS)
        .sort((a, b) => load(a) - load(b));
      if (pier === undefined) {
        this.say("No pier has power, so there is no place for a new container.");
        return;
      }
      const fresh = this.put(pier, "arriving");
      fresh.travel = times.placed;
      this.later(times.placed, () => this.change(fresh, "starting"), fresh);
      this.later(times.ready, () => this.open(fresh), fresh);
    }
    while (this.alive.length > wanted) {
      // Unfinished copies go first, then one from the fuller pier.
      const [surplus] = this.alive.sort(
        (a, b) => Number(a.phase === "ready") - Number(b.phase === "ready") || load(b.pier) - load(a.pier),
      );
      this.change(surplus, "leaving", { listed: false });
      this.later(2.4, () => this.forget(surplus), surplus);
    }
  }

  restart(container) {
    container.restarts += 1;
    this.change(container, "starting");
  }

  open(container) {
    this.change(container, "ready", { serving: true, listed: true });
  }

  // Entering a new phase cancels what the old phase had planned, except within one story line.
  change(container, phase, changes = {}) {
    if (["sinking", "crashed", "frozen", "dark", "leaving"].includes(phase)) container.epoch += 1;
    Object.assign(container, { phase, since: this.time }, changes);
  }

  forget(container) {
    this.containers = this.containers.filter((other) => other !== container);
  }

  later(seconds, run, container) {
    const { epoch } = container;
    this.plan(seconds, run, () => container.epoch === epoch);
  }

  laterOn(pier, seconds, run) {
    const epoch = pier?.epoch;
    this.plan(seconds, run, () => pier?.epoch === epoch);
  }

  plan(seconds, run, valid) {
    this.queue.push({ at: this.time + seconds, run, valid });
    this.queue.sort((a, b) => a.at - b.at);
  }
}
