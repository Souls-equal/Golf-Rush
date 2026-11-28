import test from "node:test";
import assert from "node:assert/strict";

import { applyScatter, clubTuning, launchVelocity, powerFromHold, speedOf } from "../src/core/swing.js";
import { CLUBS } from "../src/config.js";

const TUNING = { chargeMs: 800, minPower: 0.2, maxSpeed: 30, baseLoft: 0.3, aimLoft: 0.55 };

test("la puissance part de minPower et atteint 1 à la durée de charge", () => {
  assert.equal(powerFromHold(0, TUNING), 0.2);
  assert.equal(powerFromHold(400, TUNING).toFixed(4), "0.6000");
  assert.equal(powerFromHold(800, TUNING), 1);
  /* Au-delà de la durée de charge, on ne dépasse pas 1. */
  assert.equal(powerFromHold(50_000, TUNING), 1);
});

test("une durée négative ou illisible ne donne pas de puissance négative", () => {
  assert.equal(powerFromHold(-500, TUNING), 0.2);
  assert.equal(powerFromHold(Number.NaN, TUNING), 0.2);
});

test("la norme de la vitesse vaut maxSpeed × puissance", () => {
  const shot = launchVelocity([0, 0, 1], 0.5, TUNING);
  assert.equal(shot.speed, 15);
  const norm = Math.sqrt(shot.vx * shot.vx + shot.vy * shot.vy + shot.vz * shot.vz);
  assert.ok(Math.abs(norm - 15) < 1e-9, "norme " + norm);
});

test("viser l'horizontale donne le loft de base", () => {
  const shot = launchVelocity([0, 0, 1], 1, TUNING);
  assert.ok(Math.abs(shot.loft - TUNING.baseLoft) < 1e-9);
  assert.ok(Math.abs(shot.vz - Math.sqrt(1 - 0.09) * 30) < 1e-9);
  assert.ok(Math.abs(shot.vx) < 1e-12);
});

test("viser vers le haut monte l'arc, viser vers le bas le met à plat", () => {
  const up = launchVelocity([0, 1, 0], 1, TUNING);
  const down = launchVelocity([0, -1, 0], 1, TUNING);
  assert.ok(up.loft > TUNING.baseLoft);
  assert.ok(down.loft < TUNING.baseLoft);
  assert.ok(up.vy > down.vy);
  /* Viser droit vers le bas ne renvoie pas la balle dans le sol : le loft est
   * borné, et la direction horizontale retombe sur +Z. */
  assert.ok(down.vy > 0);
  assert.ok(down.loft >= 0.02);
});

test("une caméra sans direction horizontale retombe sur +Z", () => {
  const shot = launchVelocity([0, -1, 0], 1, TUNING);
  assert.ok(shot.vz > 0);
  assert.ok(Number.isFinite(shot.vx));
});

test("une direction de norme libre est normalisée", () => {
  const a = launchVelocity([0, 0, 5], 1, TUNING);
  const b = launchVelocity([0, 0, 1], 1, TUNING);
  assert.ok(Math.abs(a.vz - b.vz) < 1e-9);
});

test("speedOf tolère une vitesse absente", () => {
  assert.equal(speedOf(null), 0);
  assert.equal(speedOf(undefined), 0);
  assert.equal(speedOf([0, 0, 0]), 0);
  assert.equal(speedOf([3, 4, 0]), 5);
});

const CLUB_TUNING = { chargeMs: 900, minPower: 0.12, maxSpeed: 55, baseLoft: 0.3, aimLoft: 0.55 };

test("le club règle la vitesse et l'arc, sans toucher au reste", () => {
  const putter = clubTuning(CLUB_TUNING, CLUBS.find((club) => club.id === "putter"));
  const driver = clubTuning(CLUB_TUNING, CLUBS.find((club) => club.id === "driver"));
  const wedge = clubTuning(CLUB_TUNING, CLUBS.find((club) => club.id === "wedge"));

  assert.ok(putter.maxSpeed < driver.maxSpeed);
  assert.equal(putter.chargeMs, CLUB_TUNING.chargeMs);
  assert.equal(putter.minPower, CLUB_TUNING.minPower);
  assert.equal(driver.maxSpeed, 55 * 1.2);
  /* Le putter est plat : l'arc tombe au plancher de `launchVelocity`. */
  assert.ok(putter.baseLoft <= 0.02 + 1e-9);
  assert.ok(wedge.baseLoft > CLUB_TUNING.baseLoft);
  /* Sans club, on retrouve exactement les réglages du monde. */
  const none = clubTuning(CLUB_TUNING, null);
  assert.equal(none.maxSpeed, CLUB_TUNING.maxSpeed);
  assert.equal(none.baseLoft, CLUB_TUNING.baseLoft);
});

test("la dispersion est nulle au putter et bornée ailleurs", () => {
  const straight = applyScatter([0, 0, 1], 0);
  assert.deepEqual(straight, [0, 0, 1]);

  /* `rng = 1` pousse l'angle à sa borne : 5° vers la droite. */
  const edge = applyScatter([0, 0, 1], 5, () => 1);
  const angle = (Math.atan2(edge[0], edge[2]) * 180) / Math.PI;
  assert.ok(Math.abs(angle - 5) < 1e-6, "dispersion attendue à 5°, obtenue " + angle);
  assert.ok(Math.abs(edge[1]) < 1e-12, "la dispersion ne doit pas toucher l'arc");

  /* Une direction quelconque reste de norme 1. */
  const dir = applyScatter([0.3, 0.2, -0.9], 12, () => 0.5);
  const length = Math.sqrt(dir[0] * dir[0] + dir[1] * dir[1] + dir[2] * dir[2]);
  assert.ok(Math.abs(length - 1) < 1e-9);
});
