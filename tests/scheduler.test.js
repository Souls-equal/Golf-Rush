import test from "node:test";
import assert from "node:assert/strict";

import { afterTicks, everyTicks, pending, reset, step } from "../src/utils/scheduler.js";

test("un rappel différé part au bon tick, une seule fois", () => {
  reset();
  let calls = 0;
  afterTicks(() => calls++, 3);
  for (let i = 0; i < 2; i++) step();
  assert.equal(calls, 0, "le rappel ne doit pas partir avant le délai");
  step();
  assert.equal(calls, 1);
  for (let i = 0; i < 5; i++) step();
  assert.equal(calls, 1, "un rappel différé ne se répète pas");
  assert.equal(pending(), 0);
});

test("un rappel périodique se répète puis s'arrête", () => {
  reset();
  let calls = 0;
  const timer = everyTicks(() => calls++, 2);
  for (let i = 0; i < 7; i++) step();
  assert.equal(calls, 3);
  timer.stop();
  for (let i = 0; i < 6; i++) step();
  assert.equal(calls, 3, "un rappel arrêté ne doit plus partir");
});

test("une erreur dans un rappel n'empêche pas les autres", () => {
  reset();
  const messages = [];
  globalThis.api = { log: (message) => messages.push(message) };
  let ok = 0;
  afterTicks(() => {
    throw new Error("boum");
  }, 0);
  afterTicks(() => ok++, 0);
  step();
  assert.equal(ok, 1);
  assert.equal(messages.length, 1);
  delete globalThis.api;
});

test("reset vide la file", () => {
  reset();
  afterTicks(() => {}, 100);
  assert.equal(pending(), 1);
  reset();
  assert.equal(pending(), 0);
});
