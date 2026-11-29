import test from "node:test";
import assert from "node:assert/strict";

import { TERRAIN } from "../src/config.js";
import { dragOf, materialOf, reactToTerrain } from "../src/core/terrain.js";

const TUNING = { sandDrag: 0.9, iceGlide: 0.99, bounceImpulse: 7 };

test("un bloc inconnu se comporte comme du gazon", () => {
  assert.equal(materialOf("Unobtainium"), TERRAIN.default);
  assert.equal(materialOf(null), TERRAIN.default);
  assert.equal(materialOf(undefined), TERRAIN.default);
});

test("les blocs connus gardent leur étiquette", () => {
  assert.equal(materialOf("Sand").label, "bunker");
  assert.equal(materialOf("Ice").label, "ice");
  assert.equal(materialOf("Lava").hazard, "lava");
});

test("le sable freine la balle", () => {
  const entry = materialOf("Sand");
  assert.equal(dragOf(entry, TUNING), 0.9);
  const before = { vx: 10, vy: 0, vz: 0 };
  const after = reactToTerrain(before, entry, TUNING, 10);
  assert.ok(after.vx < before.vx);
  assert.equal(after.vx.toFixed(4), "9.0000");
  assert.equal(after.hazard, null);
  assert.equal(after.changed, true);
});

test("le sable freine par tick, donc il arrête une balle", () => {
  let speed = 10;
  for (let i = 0; i < 20; i++) {
    speed = reactToTerrain({ vx: speed, vy: 0, vz: 0 }, materialOf("Sand"), TUNING, speed).vx;
  }
  assert.ok(speed < 1.5, "après une seconde à 20 ticks, la balle doit être presque arrêtée : " + speed);
});

test("la glace rend à la balle la vitesse qu'elle avait", () => {
  const entry = materialOf("Ice");
  /* Le moteur a ralenti la balle de 10 à 5 : la glace la remonte à 9.9. */
  const after = reactToTerrain({ vx: 5, vy: 0, vz: 0 }, entry, TUNING, 10);
  assert.ok(after.vx > 5);
  assert.equal(after.vx.toFixed(4), "9.9000");
  assert.equal(after.cruise.toFixed(4), "9.9000");
});

test("la glace finit quand même par arrêter la balle", () => {
  /* Le moteur applique sa propre friction : on la simule ici (0.98 par tick)
   * pour vérifier que la glace ne fait que compenser, jamais gagner. */
  const UK = 0.98;
  let velocity = { vx: 20, vy: 0, vz: 0 };
  let cruise = 20;
  for (let i = 0; i < 20 * 60; i++) {
    const slowed = { vx: velocity.vx * UK, vy: 0, vz: velocity.vz * UK };
    const after = reactToTerrain(slowed, materialOf("Ice"), TUNING, cruise);
    velocity = { vx: after.vx, vy: 0, vz: after.vz };
    cruise = after.cruise;
  }
  assert.ok(velocity.vx < 1, "la glace ne doit pas rendre la balle immortelle : " + velocity.vx);
});

test("l'eau et la lave sont des pièges, pas des surfaces", () => {
  assert.equal(reactToTerrain({ vx: 5, vy: 0, vz: 0 }, materialOf("Water"), TUNING, 5).hazard, "water");
  assert.equal(reactToTerrain({ vx: 5, vy: 0, vz: 0 }, materialOf("Lava"), TUNING, 5).hazard, "lava");
});

test("le slime donne une impulsion verticale, une seule fois", () => {
  const entry = materialOf("Slime Block");
  const rising = reactToTerrain({ vx: 5, vy: -1, vz: 0 }, entry, TUNING, 5);
  assert.equal(rising.vy, 7);
  /* Déjà plus haut que la moitié de l'impulsion : on ne relance pas. */
  const already = reactToTerrain({ vx: 5, vy: 6, vz: 0 }, entry, TUNING, 5);
  assert.equal(already.vy, 6);
});

test("le gazon ne touche à rien", () => {
  const after = reactToTerrain({ vx: 12, vy: 3, vz: -4 }, TERRAIN.default, TUNING, 12);
  assert.equal(after.vx, 12);
  assert.equal(after.vy, 3);
  assert.equal(after.vz, -4);
  assert.equal(after.changed, false);
});

test("le fairway divise la puissance de la balle par deux et demi, à l'atterrissage", () => {
  const entry = materialOf("Overgrown Pine Grass Block");
  assert.equal(entry.label, "fairway");
  assert.equal(entry.slow, 2.5);
  assert.equal(materialOf("Overgrown Grass Block").slow, 2.5, "le chemin tondu du fairway aussi");

  /* Une balle qui atterrit : 25 b/s → 10 b/s. */
  const landed = reactToTerrain({ vx: 25, vy: -3, vz: 0 }, entry, TUNING, 0, { impact: true });
  assert.equal(landed.vx, 10);
  assert.equal(landed.vy, -3, "the vertical speed is not the fairway's business");
  assert.equal(landed.changed, true);

  /* Une balle qui ROULE sur le fairway garde sa vitesse : le freinage n'a lieu
   * qu'au contact, sinon elle s'arrêterait net. */
  const rolling = reactToTerrain({ vx: 25, vy: 0, vz: 0 }, entry, TUNING, 25, { impact: false });
  assert.equal(rolling.vx, 25);
  assert.equal(rolling.changed, false);

  /* Sur le green, rien ne change. */
  const green = reactToTerrain({ vx: 25, vy: 0, vz: 0 }, materialOf("Overgrown Jungle Grass Block"), TUNING, 0, { impact: true });
  assert.equal(green.vx, 25);
});
