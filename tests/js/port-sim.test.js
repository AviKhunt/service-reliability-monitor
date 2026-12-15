// The harbor on the website must behave like the real cluster did.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { checkDigit, containerNumber, COPIES, Port, TIMES } from "../../srm/static/js/port-sim.js";

const drills = Object.fromEntries(
  JSON.parse(readFileSync(new URL("../../srm/static/drills.json", import.meta.url))).drills.map(
    (drill) => [drill.name, drill],
  ),
);

function seeded(seed) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
}

// Runs until everything is healthy again. Returns how long that took and what it cost.
async function recover(port, limit = 300) {
  await null; // the port looks for trouble right after an action
  const start = port.time;
  const lost = port.lost;
  while (port.time - start < limit) {
    port.advance(0.05);
    if (port.healthy.length === COPIES && !port.trial) {
      return { seconds: port.time - start, lost: port.lost - lost };
    }
  }
  throw new Error("never recovered");
}

async function average(action, runs = 60) {
  let seconds = 0;
  let lost = 0;
  for (let seed = 1; seed <= runs; seed += 1) {
    const port = new Port(seeded(seed * 7919));
    port.advance(5);
    action(port);
    const result = await recover(port);
    seconds += result.seconds / runs;
    lost += result.lost / runs;
  }
  return { seconds, lost };
}

const near = (actual, expected, margin) =>
  assert.ok(Math.abs(actual - expected) <= margin, `${actual} is not within ${margin} of ${expected}`);

test("container numbers have the ISO 6346 check digit", () => {
  assert.equal(checkDigit("CSQU305438"), 3); // the standard's own example
  assert.match(containerNumber(481207), /^SRMU 481207 \d$/);
});

test("the timing is the one measured on the cluster", () => {
  assert.equal(TIMES.remove.ready, drills["delete-pod"].recovered_seconds);
  assert.equal(TIMES.crash.ready, drills["kill-process"].recovered_seconds);
  assert.equal(TIMES.freeze.unnoticed, drills["freeze-process"].noticed_seconds);
  assert.equal(TIMES.freeze.ready, drills["freeze-process"].recovered_seconds);
  assert.equal(TIMES.power.unnoticed, drills["lose-node"].noticed_seconds);
  assert.equal(TIMES.power.ready, drills["lose-node"].recovered_seconds);
  assert.equal(TIMES.broken.givenUp, drills["broken-version"].noticed_seconds);
});

for (const [title, name, action, margin] of [
  ["deleting a container", "delete-pod", (port) => port.remove(port.healthy[0]), 2],
  ["crashing one", "kill-process", (port) => port.crash(port.healthy[0]), 3],
  ["freezing one", "freeze-process", (port) => port.freeze(port.healthy[0]), 3],
  ["losing the pier with two containers", "lose-node", (port) => port.cutPower(1), 35],
]) {
  test(`${title} costs about as much as on the cluster`, async () => {
    const { seconds, lost } = await average(action);
    near(seconds, drills[name].recovered_seconds, 0.1);
    near(lost, drills[name].failed_requests, margin);
  });
}

test("a broken version costs nothing", async () => {
  const { lost } = await average((port) => port.shipBrokenVersion(), 3);
  assert.equal(lost, 0);
});

test("without any container every request is lost, until the first one is back", async () => {
  const port = new Port(seeded(3));
  for (const container of port.healthy) port.remove(container);
  port.advance(5);
  assert.equal(port.answered, 0);
  const { seconds } = await recover(port);
  near(seconds, TIMES.remove.ready - 5, 0.1);
});

test("with both piers dark nothing can start, and power brings everything back", async () => {
  const port = new Port(seeded(4));
  port.cutPower(0);
  port.cutPower(1);
  port.advance(200);
  assert.equal(port.healthy.length, 0);
  port.restorePower(0);
  port.restorePower(1);
  await recover(port, 30);
  assert.equal(port.containers.length, COPIES);
});

test("power that returns before anyone noticed restarts the same containers", async () => {
  const port = new Port(seeded(5));
  const before = port.containers.map((container) => container.serial);
  port.cutPower(1);
  port.advance(20);
  port.restorePower(1);
  await recover(port, 30);
  assert.deepEqual(port.containers.map((container) => container.serial), before);
});

test("a lost pier leaves all copies on the other one until they are spread out", async () => {
  const port = new Port(seeded(6));
  port.cutPower(1);
  await recover(port);
  port.restorePower(1);
  assert.ok(port.crowded);
  const lost = port.lost;
  port.spread();
  port.advance(20);
  assert.ok(!port.crowded);
  assert.equal(port.containers.length, COPIES);
  assert.equal(port.lost, lost);
});

test("a container that keeps crashing has to wait longer each time", async () => {
  const port = new Port(seeded(7));
  const [container] = port.healthy;
  const waits = [];
  for (let crash = 0; crash < 3; crash += 1) {
    port.crash(container);
    waits.push(Math.round((await recover(port)).seconds));
  }
  assert.deepEqual(waits, [8, 18, 28]);
});

test("any mix of failures ends with three containers", async () => {
  for (let seed = 1; seed <= 40; seed += 1) {
    const random = seeded(seed * 104729);
    const port = new Port(random);
    for (let step = 0; step < 25; step += 1) {
      const any = port.containers[Math.floor(random() * port.containers.length)];
      const pier = random() < 0.5 ? 0 : 1;
      const actions = [
        () => port.remove(any),
        () => port.crash(any),
        () => port.freeze(any),
        () => port.cutPower(pier),
        () => port.restorePower(pier),
        () => port.shipBrokenVersion(),
        () => port.spread(),
      ];
      actions[Math.floor(random() * actions.length)]();
      port.advance(random() * 30);
    }
    port.restorePower(0);
    port.restorePower(1);
    port.advance(1200);
    assert.equal(port.healthy.length, COPIES, `seed ${seed}`);
    assert.equal(port.containers.length, COPIES, `seed ${seed}`);
    const places = port.containers.map((container) => `${container.pier}${container.slot}`);
    assert.equal(new Set(places).size, COPIES, `seed ${seed}: two containers in one place`);
  }
});
