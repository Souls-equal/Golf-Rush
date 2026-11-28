/* Le vent, sans monde Bloxd : cap, rafales, et poussée selon la hauteur. */

import test from "node:test";
import assert from "node:assert/strict";

import { compassOf, driftByWind, shiftWind, windAcceleration, windVector, TICK_SECONDS } from "../src/core/wind.js";

const WIND = { enabled: true, gain: 0.12, fullHeight: 16, minSpeed: 1.5, maxSpeed: 9, turnDeg: 50 };

test("le vecteur de vent suit les axes de Bloxd", () => {
  const east = windVector(0, 5);
  assert.ok(Math.abs(east.x - 5) < 1e-9);
  assert.ok(Math.abs(east.z) < 1e-9);

  const south = windVector(90, 5);
  assert.ok(Math.abs(south.x) < 1e-9);
  assert.ok(Math.abs(south.z - 5) < 1e-9);

  const west = windVector(180, 3);
  assert.ok(Math.abs(west.x + 3) < 1e-9);

  /* Une vitesse négative ou absente ne produit pas de vent. */
  assert.equal(windVector(45, -4).speed, 0);
});

test("la boussole donne les huit secteurs", () => {
  assert.equal(compassOf(0), "east");
  assert.equal(compassOf(45), "south-east");
  assert.equal(compassOf(90), "south");
  assert.equal(compassOf(180), "west");
  assert.equal(compassOf(270), "north");
  assert.equal(compassOf(315), "north-east");
  /* Le cap est ramené dans [0, 360). */
  assert.equal(compassOf(720), "east");
  assert.equal(compassOf(-90), "north");
});

test("une rafale tourne d'au plus turnDeg et reste dans les vitesses", () => {
  const previous = windVector(10, 5);
  const nothing = shiftWind(previous, WIND, () => 0.5);
  /* rng = 0.5 → pas de rotation, vitesse au milieu de la plage. */
  assert.ok(Math.abs(nothing.angleDeg - 10) < 1e-9);
  assert.ok(Math.abs(nothing.speed - 5.25) < 1e-9);

  const hardLeft = shiftWind(previous, WIND, () => 0);
  assert.ok(Math.abs(hardLeft.angleDeg - (10 - 50 + 360)) < 1e-9);
  assert.equal(hardLeft.speed, WIND.minSpeed);

  const hardRight = shiftWind(previous, WIND, () => 1);
  assert.ok(Math.abs(hardRight.angleDeg - 60) < 1e-9);
  assert.equal(hardRight.speed, WIND.maxSpeed);
});

test("le vent ne pousse qu'en l'air, et de plus en plus haut", () => {
  const wind = windVector(180, 6);
  const still = { vx: 4, vy: 0, vz: 0 };

  /* Au sol : rien. */
  assert.deepEqual(windAcceleration(wind, WIND, 0), { ax: 0, az: 0 });
  assert.equal(driftByWind(still, wind, WIND, 0).changed, false);

  /* À mi-hauteur : la moitié. */
  const half = windAcceleration(wind, WIND, WIND.fullHeight / 2);
  assert.ok(Math.abs(half.ax - wind.x * WIND.gain * 0.5) < 1e-9);

  /* Au plafond : tout, et jamais plus. */
  const full = driftByWind(still, wind, WIND, WIND.fullHeight, TICK_SECONDS);
  assert.equal(full.changed, true);
  assert.ok(Math.abs(full.vx - (4 + wind.x * WIND.gain * TICK_SECONDS)) < 1e-9);
  assert.equal(full.vy, still.vy);
  /* Au-delà du plafond, la poussée ne grandit plus. */
  assert.deepEqual(windAcceleration(wind, WIND, WIND.fullHeight * 10), windAcceleration(wind, WIND, WIND.fullHeight));

  /* Vent coupé : aucune modification. */
  assert.equal(driftByWind(still, wind, { enabled: false }, 100).changed, false);
});
