/* La zone procédurale, sans monde Bloxd : forme, palette, rectangles. */

import test from "node:test";
import assert from "node:assert/strict";

import { GEN } from "../src/config.js";
import { cellAt, createPlan, createStream, fractalNoise, hash2D, inGreen, rowRects } from "../src/core/gen.js";

const PLAN = createPlan({ seed: 12345, centre: [1000, 4000, -2000], size: 48 });

test("le même seed donne exactement la même zone", () => {
  const same = createPlan({ seed: 12345, centre: [1000, 4000, -2000], size: 48 });
  const other = createPlan({ seed: 54321, centre: [1000, 4000, -2000], size: 48 });

  const row = PLAN.minZ + 10;
  assert.deepEqual(rowRects(PLAN, row), rowRects(same, row));
  assert.notDeepEqual(rowRects(PLAN, row), rowRects(other, row));

  /* Le bruit est dans [0, 1) et déterministe. */
  for (let i = 0; i < 20; i++) {
    const value = fractalNoise(i * 7.3, i * -3.1, 12345);
    assert.ok(value >= 0 && value < 1, "bruit hors bornes: " + value);
    assert.equal(value, fractalNoise(i * 7.3, i * -3.1, 12345));
  }
  assert.equal(hash2D(3, 4, 1), hash2D(3, 4, 1));
  assert.notEqual(hash2D(3, 4, 1), hash2D(4, 3, 1));
});

test("la palette est exactement celle demandée", () => {
  const allowed = new Set([GEN.blocks.fairway, GEN.blocks.vegetation, GEN.blocks.green, GEN.blocks.rough]);
  const seen = new Set();
  for (let z = PLAN.minZ; z <= PLAN.maxZ; z++) {
    for (let x = PLAN.minX; x <= PLAN.maxX; x++) {
      const cell = cellAt(PLAN, x, z);
      seen.add(cell.block);
      assert.ok(allowed.has(cell.block), "bloc inattendu: " + cell.block);
      /* La végétation ne pousse que sur le fairway. */
      if (cell.vegetation) assert.equal(cell.kind, "fairway");
    }
  }
  assert.ok(seen.has(GEN.blocks.fairway));
  assert.ok(seen.has(GEN.blocks.green));
  assert.ok(seen.has(GEN.blocks.rough));
});

test("le green est plat, autour du trou, de forme organique", () => {
  const hole = cellAt(PLAN, PLAN.hole.x, PLAN.hole.z);
  assert.equal(hole.kind, "green");
  assert.equal(hole.block, GEN.blocks.green);
  assert.equal(hole.y, PLAN.hole.y);

  /* Toute la couronne proche du trou est au même niveau : on putte à plat. */
  for (let dz = -4; dz <= 4; dz++) {
    for (let dx = -4; dx <= 4; dx++) {
      const cell = cellAt(PLAN, PLAN.hole.x + dx, PLAN.hole.z + dz);
      assert.equal(cell.y, PLAN.hole.y, "le green doit être plat en [" + dx + "," + dz + "]");
    }
  }

  /* Le contour n'est pas un cercle : le rayon varie avec l'angle. */
  const radii = [];
  for (let i = 0; i < 16; i++) {
    const angle = (i / 16) * Math.PI * 2;
    let radius = 0;
    for (let r = 1; r < GEN.green.radius * 2; r++) {
      if (inGreen(PLAN, PLAN.hole.x + Math.cos(angle) * r, PLAN.hole.z + Math.sin(angle) * r)) radius = r;
    }
    radii.push(radius);
  }
  assert.ok(Math.max(...radii) - Math.min(...radii) >= 1, "le green doit être organique: " + radii.join(","));
});

test("le fairway va du départ au trou et porte sa végétation", () => {
  const tee = cellAt(PLAN, PLAN.tee.x, PLAN.tee.z);
  assert.equal(tee.kind, "fairway");
  assert.equal(tee.block, GEN.blocks.fairway);
  assert.equal(tee.vegetation, false, "pas de plante sur le départ");

  /* Le long de l'axe, on reste sur le fairway, et une plante le surplombe. */
  const from = PLAN.centre[2] + PLAN.teeRel.z;
  const to = PLAN.centre[2] + PLAN.holeRel.z;
  let withPlants = 0;
  for (let i = 1; i < 10; i++) {
    const t = i / 10;
    const z = Math.round(from + (to - from) * t);
    const axis = Math.round(PLAN.centre[0] + PLAN.holeRel.x * t + Math.sin(t * Math.PI * 2) * GEN.fairway.bend);
    const cell = cellAt(PLAN, axis, z);
    if (cell.kind === "fairway") {
      assert.equal(cell.block, GEN.blocks.fairway);
      if (cell.vegetation) withPlants++;
    }
  }
  assert.ok(withPlants > 0, "le fairway doit porter de la végétation");
});

test("les rectangles couvrent la ligne, avec l'épaisseur et la végétation", () => {
  const z = PLAN.minZ + 5;
  const rects = rowRects(PLAN, z);
  assert.ok(rects.length > 0);

  let groundCost = 0;
  let plants = 0;
  let expectedPlants = 0;
  for (let x = PLAN.minX; x <= PLAN.maxX; x++) {
    if (cellAt(PLAN, x, z).vegetation) expectedPlants++;
  }
  for (const rect of rects) {
    const blocks = (rect.p2[0] - rect.p1[0] + 1) * (rect.p2[1] - rect.p1[1] + 1) * (rect.p2[2] - rect.p1[2] + 1);
    assert.equal(blocks, rect.cost, "le coût doit être le nombre de blocs");
    assert.ok(rect.cost <= GEN.budget.maxRectBlocks, "rectangle trop gros: " + rect.cost);
    if (rect.block === GEN.blocks.vegetation) plants += rect.cost;
    else groundCost += rect.cost;
  }
  const cells = PLAN.maxX - PLAN.minX + 1;
  assert.equal(groundCost, cells * GEN.thick, "le sol doit couvrir chaque case sur toute l'épaisseur");
  assert.equal(plants, expectedPlants);
});

test("le flux livre toutes les lignes, une seule fois", () => {
  const small = createPlan({ seed: 7, centre: [0, 1000, 0], size: GEN.minSize });
  const stream = createStream(small);
  let rects = 0;
  let cost = 0;
  for (let guard = 0; guard < 200000; guard++) {
    const rect = stream.next();
    if (!rect) break;
    rects++;
    cost += rect.cost;
    /* Chaque rect est dans la zone. */
    assert.ok(rect.p1[0] >= small.minX && rect.p2[0] <= small.maxX);
    assert.ok(rect.p1[2] >= small.minZ && rect.p2[2] <= small.maxZ);
  }
  assert.equal(stream.done, true);
  assert.equal(stream.next(), null);
  assert.ok(rects > 0 && cost > 0);

  /* Coût total = sol (cases × épaisseur) + une plante par case du fairway. */
  const cells = (small.maxX - small.minX + 1) * (small.maxZ - small.minZ + 1);
  let plants = 0;
  for (let z = small.minZ; z <= small.maxZ; z++) {
    for (let x = small.minX; x <= small.maxX; x++) {
      if (cellAt(small, x, z).vegetation) plants++;
    }
  }
  assert.equal(cost, cells * GEN.thick + plants);
});
