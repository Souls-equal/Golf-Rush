import test from "node:test";
import assert from "node:assert/strict";

import { CLUBS, TERRAIN } from "../src/config.js";
import { dragOf, materialOf, reactToTerrain, rollNext, rollPlan, rollsOn } from "../src/core/terrain.js";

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

test("le rough et le fairway divisent la puissance de la balle par deux et demi", () => {
  const entry = materialOf("Grass Block");
  assert.equal(entry.label, "rough");
  assert.equal(entry.slow, 2.5);
  assert.equal(materialOf("Overgrown Grass Block").slow, 2.5, "le fairway tondu aussi");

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

test("l'herbe roule, le sable et la glace non", () => {
  assert.equal(rollsOn(materialOf("Overgrown Grass Block")), true, "le fairway");
  assert.equal(rollsOn(materialOf("Overgrown Jungle Grass Block")), true, "le green");
  assert.equal(rollsOn(TERRAIN.default), true);
  assert.equal(rollsOn(materialOf("Sand")), false, "un bunker arrête la balle");
  assert.equal(rollsOn(materialOf("Ice")), false, "la glace a son propre glissement");
  assert.equal(rollsOn(materialOf("Slime Block")), false);
});

/* Le roulement d'un club : la distance qu'il fait faire à la balle, à vitesse
 * d'atterrissage égale. `v0 × rollMs / 2000`, plafonnée. */
function rollDistance(club, speed) {
  const plan = rollPlan(speed, club, 0.05);
  if (!plan) return 0;
  let state = plan;
  let ticks = 1;
  while ((state = rollNext(state, 0.05))) ticks++;
  /* Décélération linéaire de `v0` à zéro en `ticks` ticks. */
  return (plan.floor * ticks * 0.05) / 2;
}

test("le putter roule beaucoup plus que le wedge", () => {
  const club = (id) => CLUBS.filter((entry) => entry.id === id)[0];
  const putter = rollDistance(club("putter"), 12);
  const iron = rollDistance(club("iron"), 12);
  const driver = rollDistance(club("driver"), 12);
  const wedge = rollDistance(club("wedge"), 12);

  assert.ok(putter > iron, "le putter doit rouler plus que l'Iron : " + putter + " / " + iron);
  assert.ok(iron > wedge && driver > wedge, "le Wedge doit rouler le moins");
  assert.ok(iron > wedge * 1.8, "les deux clubs du milieu roulent « assez beaucoup »");
  assert.ok(wedge < 8, "le Wedge pique et s'arrête : " + wedge);
  assert.ok(putter > 20, "le putter roule énormément : " + putter);
});

test("le roulement s'éteint tout seul, et respire le plafond du club", () => {
  const club = { rollMs: 1000, rollMax: 3 };
  const plan = rollPlan(40, club, 0.05);
  assert.ok(plan, "un roulement de 40 b/s doit exister");
  /* Plafond : 3 blocs, donc 40 b/s ne tiennent que ~0.15 s. */
  let state = plan;
  let ticks = 0;
  while (state) {
    state = rollNext(state, 0.05);
    ticks++;
  }
  assert.ok(ticks * 0.05 < 0.4, "le plafond du club n'est pas respecté : " + ticks * 0.05 + " s");

  /* Et un club sans roulement n'en donne pas. */
  assert.equal(rollPlan(12, null, 0.05), null);
  assert.equal(rollPlan(0, { rollMs: 6000, rollMax: 45 }, 0.05), null);
  assert.equal(rollPlan(12, { rollMs: 0, rollMax: 45 }, 0.05), null);
});
