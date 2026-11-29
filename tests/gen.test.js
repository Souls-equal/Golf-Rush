/* La zone procédurale, sans monde Bloxd : collines, palette, disques. */

import test from "node:test";
import assert from "node:assert/strict";

import { GEN } from "../src/config.js";
import { cellAt, createPlan, createStream, discCells, fractalNoise, hash2D, heightAt, organicRadius, reliefAt, rowRects } from "../src/core/gen.js";

const PLAN = createPlan({ seed: 12345, centre: [1000, 4000, -2000], size: 48 });

test("le même seed donne exactement la même zone", () => {
  const same = createPlan({ seed: 12345, centre: [1000, 4000, -2000], size: 48 });
  const other = createPlan({ seed: 54321, centre: [1000, 4000, -2000], size: 48 });

  const row = PLAN.minZ + 10;
  assert.deepEqual(rowRects(PLAN, row).map((r) => r.p1.join(",") + r.block), rowRects(same, row).map((r) => r.p1.join(",") + r.block));
  assert.notDeepEqual(rowRects(PLAN, row).map((r) => r.p1.join(",") + r.block), rowRects(other, row).map((r) => r.p1.join(",") + r.block));

  for (let i = 0; i < 20; i++) {
    const value = fractalNoise(i * 7.3, i * -3.1, 12345);
    assert.ok(value >= 0 && value < 1, "bruit hors bornes: " + value);
    assert.equal(value, fractalNoise(i * 7.3, i * -3.1, 12345));
  }
  assert.equal(hash2D(3, 4, 1), hash2D(3, 4, 1));
  assert.notEqual(hash2D(3, 4, 1), hash2D(4, 3, 1));
});

test("toute la zone est du fairway, végétation comprise", () => {
  const reliefs = new Set();
  for (let z = PLAN.minZ; z <= PLAN.maxZ; z++) {
    for (let x = PLAN.minX; x <= PLAN.maxX; x++) {
      const cell = cellAt(PLAN, x, z);
      assert.equal(cell.block, GEN.blocks.fairway);
      assert.equal(cell.kind, "fairway");
      assert.equal(cell.vegetation, true);
      assert.equal(cell.y, heightAt(PLAN, x, z));
      reliefs.add(cell.y - PLAN.baseY);
    }
  }
  /* Il y a bien du relief, et il reste dans les bornes demandées. */
  assert.ok(reliefs.size > 2, "collines plates");
  for (const relief of reliefs) {
    assert.ok(relief >= 0 && relief <= GEN.hills.amplitude, "relief hors bornes: " + relief);
  }
});

test("les collines sont douces : jamais plus d'un bloc entre deux cases", () => {
  for (let z = PLAN.minZ; z <= PLAN.maxZ; z++) {
    for (let x = PLAN.minX; x < PLAN.maxX; x++) {
      const step = Math.abs(reliefAt(PLAN, x + 1, z) - reliefAt(PLAN, x, z));
      assert.ok(step <= 1, "falaise en " + x + "," + z + ": " + step);
    }
  }
  for (let x = PLAN.minX; x <= PLAN.maxX; x++) {
    for (let z = PLAN.minZ; z < PLAN.maxZ; z++) {
      const step = Math.abs(reliefAt(PLAN, x, z + 1) - reliefAt(PLAN, x, z));
      assert.ok(step <= 1, "falaise en " + x + "," + z + ": " + step);
    }
  }
});

test("les rectangles couvrent la ligne, avec l'épaisseur et la végétation", () => {
  const z = PLAN.minZ + 7;
  const rects = rowRects(PLAN, z);
  const thick = Math.max(1, Math.round(GEN.thick));

  const ground = new Map();
  const plants = new Map();
  for (const rect of rects) {
    assert.equal(rect.p1[2], z);
    assert.equal(rect.p2[2], z);
    assert.ok(rect.cost <= GEN.budget.maxRectBlocks, "rect trop gros: " + rect.cost);
    const length = rect.p2[0] - rect.p1[0] + 1;
    assert.equal(rect.cost, rect.block === GEN.blocks.vegetation ? length : length * thick);
    const target = rect.block === GEN.blocks.vegetation ? plants : ground;
    for (let x = rect.p1[0]; x <= rect.p2[0]; x++) target.set(x, rect);
  }

  for (let x = PLAN.minX; x <= PLAN.maxX; x++) {
    const cell = cellAt(PLAN, x, z);
    const rect = ground.get(x);
    assert.ok(rect, "case non couverte: " + x);
    assert.equal(rect.block, GEN.blocks.fairway);
    assert.equal(rect.p2[1], cell.y, "surface au mauvais Y");
    assert.equal(rect.p1[1], cell.y - thick + 1, "épaisseur fausse");
    const plant = plants.get(x);
    assert.ok(plant, "végétation manquante: " + x);
    assert.equal(plant.p1[1], cell.y + 1);
    assert.equal(plant.block, GEN.blocks.vegetation);
  }
});

test("le flux livre toutes les lignes, une seule fois", () => {
  const stream = createStream(PLAN);
  const rows = new Map();
  let count = 0;
  for (let rect = stream.next(); rect; rect = stream.next()) {
    count++;
    const z = rect.p1[2];
    rows.set(z, (rows.get(z) || 0) + 1);
  }
  assert.equal(rows.size, PLAN.maxZ - PLAN.minZ + 1);
  assert.ok(count > rows.size, "une seule ligne par rect ?");
  let total = 0;
  for (const value of rows.values()) total += value;
  assert.equal(total, count);
  assert.equal(stream.next(), null);
});

test("un disque organique reste dans ses bornes et n'est pas un cercle", () => {
  const plain = discCells(0, 0, 6, 0, 1);
  const wobbly = discCells(0, 0, 6, 0.3, 1);

  /* Une case par colonne, et le centre toujours dedans. */
  const keys = new Set(wobbly.map((cell) => cell.join(",")));
  assert.equal(keys.size, wobbly.length);
  assert.ok(keys.has("0,0"));

  const expected = Math.PI * 36;
  assert.ok(wobbly.length > expected * 0.6 && wobbly.length < expected * 1.4, "disque de travers: " + wobbly.length);

  /* Le rayon dépend de l'angle : ce n'est pas un cercle parfait. */
  const radii = new Set();
  for (let i = 0; i < 16; i++) radii.add(organicRadius(6, (i * Math.PI) / 8, 0.3, 1).toFixed(3));
  assert.ok(radii.size > 4, "rayon constant");

  /* Et il est déterministe. */
  assert.equal(discCells(0, 0, 6, 0.3, 1).length, wobbly.length);

  /* Plus le rayon est grand, plus il y a de cases. */
  assert.ok(discCells(0, 0, 13, 0.25, 2).length > wobbly.length * 3);
  assert.ok(plain.length > 90);
  for (const cell of wobbly) {
    const distance = Math.sqrt(cell[0] * cell[0] + cell[1] * cell[1]);
    assert.ok(distance <= 6 * 1.3 + 1, "case hors du disque: " + cell.join(","));
  }
});
