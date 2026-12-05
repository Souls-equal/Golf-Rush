/* La zone procédurale, sans monde Bloxd : collines, palette, disques. */

import test from "node:test";
import assert from "node:assert/strict";

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { GEN } from "../src/config.js";
import {
  cellAt,
  createPlan,
  createStream,
  discCells,
  fractalNoise,
  hash2D,
  heightAt,
  mixSeeds,
  normalizeSeed,
  organicRadius,
  pathCells,
  pathStyle,
  layoutForPlan,
  layoutSteps,
  planForSeed,
  polylineDistance,
  polylineLength,
  polylinePointDistance,
  routeForHole,
  reliefAt,
  reliefShape,
  routeCells,
  routePoints,
  rowRects,
  shoreDistance,
  seedFromText,
  spotForMap,
  spotForSeed,
  spotTooClose,
  treeRects,
  treesInPlan,
} from "../src/core/gen.js";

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

test("toute la zone est du rough, végétation comprise", () => {
  const reliefs = new Set();
  for (let z = PLAN.minZ; z <= PLAN.maxZ; z++) {
    for (let x = PLAN.minX; x <= PLAN.maxX; x++) {
      const cell = cellAt(PLAN, x, z);
      assert.equal(cell.block, GEN.blocks.rough);
      assert.equal(cell.kind, "rough");
      assert.equal(cell.vegetation, true);
      assert.equal(cell.y, heightAt(PLAN, x, z));
      reliefs.add(cell.y - PLAN.baseY);
    }
  }
  /* Il y a bien du relief, et il reste dans les bornes du PLAN : l'amplitude
   * suit la taille de la zone (voir `reliefShape`). */
  assert.ok(reliefs.size > 1, "collines plates");
  for (const relief of reliefs) {
    assert.ok(relief >= 0 && relief <= PLAN.amplitude, "relief hors bornes: " + relief);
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
    assert.equal(rect.block, GEN.blocks.rough);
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

test("le chemin relie le départ au green, en droite, en arc ou en S", () => {
  const from = [0, 0];
  const to = [0, 60];

  /* Les trois allures sortent, et le tirage est reproductible. */
  const styles = new Set();
  for (let seed = 1; seed <= 40; seed++) styles.add(pathStyle(seed));
  assert.equal(styles.size, 3, "allures vues: " + Array.from(styles).join(","));
  assert.equal(pathStyle(7), pathStyle(7));

  /* Le chemin dépend du seed, et il est unique par case. */
  const a = pathCells(from, to, { seed: 3, halfWidth: 4, trimEnd: 7 });
  const b = pathCells(from, to, { seed: 3, halfWidth: 4, trimEnd: 7 });
  assert.deepEqual(a.map((cell) => cell.join(",")), b.map((cell) => cell.join(",")));
  assert.notDeepEqual(
    pathCells(from, to, { seed: 3, halfWidth: 4, trimEnd: 7 }).length,
    0,
  );
  const keys = new Set(a.map((cell) => cell.join(",")));
  assert.equal(keys.size, a.length, "cases en double");

  /* Il touche le départ… */
  assert.ok(a.some((cell) => Math.abs(cell[0]) <= 4 && cell[1] <= 4), "le chemin ne part pas du départ");
  /* …et s'arrête avant le green, pour ne pas le recouvrir. */
  const closest = Math.min(...a.map((cell) => Math.hypot(cell[0] - to[0], cell[1] - to[1])));
  assert.ok(closest >= 7 - 5, "le chemin entre dans le green: " + closest);
  /* Il va bien jusqu'au bout : la case la plus loin est proche de l'arrivée. */
  assert.ok(closest <= 7 + 5, "le chemin s'arrête trop tôt: " + closest);

  /* Deux marques trop proches : pas de chemin. */
  assert.deepEqual(pathCells([0, 0], [0, 4], { seed: 1, halfWidth: 4, trimEnd: 0 }), []);
  assert.deepEqual(pathCells([0, 0], [0, 20], { seed: 1, halfWidth: 4, trimEnd: 18 }), []);

  /* La ligne droite ne s'écarte pas ; les deux autres si. */
  const seedOf = (style) => {
    for (let seed = 1; seed <= 500; seed++) if (pathStyle(seed) === style) return seed;
    return null;
  };
  const straight = pathCells(from, to, { seed: seedOf("straight"), halfWidth: 4, trimEnd: 0 });
  for (const cell of straight) assert.ok(Math.abs(cell[0]) <= 4, "ligne droite déviée: " + cell[0]);

  for (const style of ["curve", "s"]) {
    const cells = pathCells(from, to, { seed: seedOf(style), halfWidth: 4, trimEnd: 0 });
    const widest = Math.max(...cells.map((cell) => Math.abs(cell[0])));
    assert.ok(widest > 4 + 2, "l'allure " + style + " ne bombe pas: " + widest);
    /* Mais elle reste raisonnable : au plus 40 % de la longueur d'un côté. */
    assert.ok(widest < 60 * 0.4, "l'allure " + style + " part trop loin: " + widest);
  }
});

test("un seed suffit à refaire le terrain, au même endroit", () => {
  /* Le seed décide de l'endroit : deux appels, la même réponse. */
  for (const seed of [1, 2, 42, 987654, 2147483647]) {
    const spot = spotForSeed(seed);
    assert.deepEqual(spotForSeed(seed), spot, "spot instable pour le seed " + seed);
    assert.ok(spot[0] >= GEN.range.x[0] && spot[0] <= GEN.range.x[1], "X hors plage: " + spot[0]);
    assert.ok(spot[1] >= GEN.range.y[0] && spot[1] <= GEN.range.y[1], "Y hors plage: " + spot[1]);
    assert.ok(spot[2] >= GEN.range.z[0] && spot[2] <= GEN.range.z[1], "Z hors plage: " + spot[2]);
  }
  /* Deux seeds différents ne tombent pas au même endroit. */
  const spots = new Set();
  for (let seed = 1; seed <= 20; seed++) spots.add(spotForSeed(seed).join(","));
  assert.equal(spots.size, 20, "deux seeds partagent le même endroit");

  /* Le plan complet se déduit du seed seul : endroit + relief. */
  const plan = planForSeed(12345, 48);
  assert.equal(plan.seed, 12345);
  assert.equal(plan.size, 48);
  assert.deepEqual(plan.centre, spotForSeed(12345));
  assert.deepEqual(planForSeed(12345, 48), plan, "le plan n'est pas stable");

  /* La même taille et le même seed : les mêmes colonnes, partout. */
  const again = planForSeed(12345, 48);
  for (let i = 0; i < 40; i++) {
    const x = plan.minX + (i * 7) % plan.size;
    const z = plan.minZ + (i * 11) % plan.size;
    assert.equal(heightAt(again, x, z), heightAt(plan, x, z));
  }
  /* Un autre seed : un autre relief (au moins une colonne différente). */
  const other = planForSeed(54321, 48);
  let differences = 0;
  for (let x = plan.minX; x <= plan.maxX; x += 3) {
    for (let z = plan.minZ; z <= plan.maxZ; z += 3) {
      if (heightAt(plan, x, z) - plan.baseY !== heightAt(other, x - (other.centre[0] - plan.centre[0]), z - (other.centre[2] - plan.centre[2])) - other.baseY) {
        differences++;
      }
    }
  }
  assert.ok(differences > 0, "deux seeds donnent exactement les mêmes collines");
});

test("seeds : un nombre reste un nombre, un mot donne toujours le même nombre", () => {
  assert.equal(seedFromText("42"), 42);
  assert.equal(seedFromText("  42 "), 42);
  assert.equal(seedFromText("-7"), 7);
  assert.equal(seedFromText(""), 1);
  assert.equal(seedFromText(null), 1);
  assert.equal(seedFromText("nope"), seedFromText("nope"));
  assert.notEqual(seedFromText("golf"), seedFromText("Golf"));
  assert.notEqual(seedFromText("golf"), seedFromText("links"));
  for (const word of ["golf", "links", "ma map", "é", "0"]) {
    const value = seedFromText(word);
    assert.ok(Number.isInteger(value) && value >= 1, "seed invalide pour " + word + ": " + value);
  }

  assert.equal(normalizeSeed(0), 1);
  assert.equal(normalizeSeed(-3), 3);
  assert.equal(normalizeSeed("abc"), 1);
  assert.equal(normalizeSeed(3.4), 3);

  /* Le mix est stable et dépend de chaque argument. */
  assert.equal(mixSeeds(1, 2, 3, 4, 5), mixSeeds(1, 2, 3, 4, 5));
  assert.notEqual(mixSeeds(1, 2, 3, 4, 5), mixSeeds(5, 4, 3, 2, 1));
  assert.notEqual(mixSeeds(1, 2, 3, 4, 5), mixSeeds(1, 2, 3, 4, 6));
  assert.ok(Number.isInteger(mixSeeds(1e9, -1e9, 7, 8, 9)));
});

test("la génération ne tire rien au sort : pas un seul Math.random", () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const files = ["src/core/gen.js", "src/game/generator.js", "src/game/paint.js", "src/game/actions.js"];
  for (const name of files) {
    /* Les commentaires ont le droit d'en parler ; le CODE, non. */
    const code = fs
      .readFileSync(path.join(root, name), "utf8")
      .split("\n")
      .filter((line) => {
        const trimmed = line.trim();
        return trimmed.indexOf("//") !== 0 && trimmed.indexOf("*") !== 0;
      })
      .join("\n");
    assert.equal(code.indexOf("Math.random"), -1, "Math.random dans " + name);
  }
});

test("les arbres : des bosquets de maple, même seed = même forêt", () => {
  const size = 256;
  const plan = createPlan({ seed: 9, centre: [1000, 60, -500], size });
  const forest = treesInPlan(plan);
  const again = treesInPlan(plan);

  /* « Très peu » : environ quatre arbres par 50 × 50 blocs, donc une centaine
   * sur 256 × 256 — là où la grille serrée de la v0.30 en posait deux mille
   * trois cents. */
  const per50 = (forest.length * 2500) / (size * size);
  assert.ok(per50 > 2.5 && per50 < 6, "density out of range: " + per50.toFixed(2));
  assert.deepEqual(
    forest.map((tree) => [tree.x, tree.z, tree.y, tree.height, tree.log, tree.leaves].join(",")),
    again.map((tree) => [tree.x, tree.z, tree.y, tree.height, tree.log, tree.leaves].join(",")),
    "the same seed must plant the same forest",
  );

  /* Une seule essence : le maple. */
  const kinds = new Set(forest.map((tree) => tree.log + "/" + tree.leaves));
  assert.deepEqual(Array.from(kinds), ["Maple Log/Maple Leaves"]);

  /* Des bosquets, pas un semis : les arbres vont par quatre ou cinq, serrés
   * (leur houppier se touche), et deux bosquets ne se rejoignent pas. */
  const radius = GEN.trees.groveRadius;
  const seen = new Set();
  const sizes = [];
  for (const tree of forest) {
    if (seen.has(tree)) continue;
    const group = [tree];
    seen.add(tree);
    for (let i = 0; i < group.length; i++) {
      for (const other of forest) {
        if (seen.has(other)) continue;
        if (Math.hypot(other.x - group[i].x, other.z - group[i].z) > radius * 2.5) continue;
        seen.add(other);
        group.push(other);
      }
    }
    sizes.push(group.length);
  }
  const fourOrFive = sizes.filter((n) => n >= 4 && n <= 5).length;
  assert.ok(sizes.length > 10, "not enough groves: " + sizes.length);
  assert.ok(fourOrFive / sizes.length > 0.8, "groves of four or five: " + sizes.join(","));
  assert.ok(Math.max.apply(null, sizes) <= 6, "two groves merged: " + sizes.join(","));

  /* Un tronc de 1 à 3 blocs, posé sur la surface du plan, jamais dans l'eau. */
  for (const tree of forest) {
    assert.ok(tree.height >= 1 && tree.height <= 3, "trunk height out of range: " + tree.height);
    assert.equal(tree.y, heightAt(plan, tree.x, tree.z), "the tree does not stand on the ground");
    /* Le rond d'arrivée du joueur reste dégagé. */
    assert.ok(Math.max(Math.abs(tree.x - 1000), Math.abs(tree.z + 500)) > GEN.trees.clearing, "a tree in the clearing");
  }

  /* Un autre seed, une autre forêt. */
  const other = treesInPlan(createPlan({ seed: 10, centre: [1000, 60, -500], size }));
  assert.notDeepEqual(
    forest.map((tree) => tree.x + "," + tree.z),
    other.map((tree) => tree.x + "," + tree.z),
  );
});

test("la forme d'un arbre : tronc, 5×2×5, 3×1×3, puis la croix", () => {
  const tree = { x: 10, z: 20, y: 50, height: 2, log: "Maple Log", leaves: "Maple Leaves" };
  const rects = treeRects(tree);

  /* Le tronc : `height` blocs au-dessus du sol. */
  assert.deepEqual(rects[0].p1, [10, 51, 20]);
  assert.deepEqual(rects[0].p2, [10, 52, 20]);
  assert.equal(rects[0].block, "Maple Log");

  /* Deux couches de 5 × 5, centrées sur le tronc. */
  for (let layer = 0; layer < 2; layer++) {
    assert.deepEqual(rects[1 + layer].p1, [8, 53 + layer, 18]);
    assert.deepEqual(rects[1 + layer].p2, [12, 53 + layer, 22]);
    assert.equal(rects[1 + layer].block, "Maple Leaves");
    assert.equal(rects[1 + layer].cost, 25);
  }

  /* Une couche de 3 × 3. */
  assert.deepEqual(rects[3].p1, [9, 55, 19]);
  assert.deepEqual(rects[3].p2, [11, 55, 21]);
  assert.equal(rects[3].cost, 9);

  /* La croix `010 / 111 / 010`, au sommet. */
  const cells = [];
  for (const rect of rects.slice(4)) {
    assert.equal(rect.block, "Maple Leaves");
    for (let x = rect.p1[0]; x <= rect.p2[0]; x++) {
      for (let z = rect.p1[2]; z <= rect.p2[2]; z++) cells.push(x + "," + rect.p1[1] + "," + z);
    }
  }
  assert.deepEqual(cells.sort(), ["9,56,20", "10,56,20", "11,56,20", "10,56,19", "10,56,21"].sort());

  /* Les deux passes du générateur : les feuilles seules, puis le tronc seul. */
  const leaves = treeRects(tree, { only: "leaves" });
  assert.equal(leaves.length, 6);
  assert.ok(leaves.every((rect) => rect.block === "Maple Leaves"), "a log in the leaves pass");
  const trunk = treeRects(tree, { only: "trunk" });
  assert.equal(trunk.length, 1);
  assert.equal(trunk[0].block, "Maple Log");

  /* Une hauteur de 1 comme de 3 monte le houppier avec le tronc. */
  const tall = treeRects({ x: 0, z: 0, y: 10, height: 3, log: "Maple Log", leaves: "Maple Leaves" });
  assert.deepEqual(tall[0].p2, [0, 13, 0]);
  assert.deepEqual(tall[1].p1, [0 - 2, 14, 0 - 2]);
});

test("une map qui arrive dans un lobby se pose au large des zones connues", () => {
  /* Le point vient des données de la map (seed + id) : même map, même liste de
   * zones prises, même endroit — sinon deux reconstructions du même monde
   * donneraient deux forêts. */
  const first = spotForMap(4242, "gen-1", [], { gap: GEN.spotGap });
  assert.equal(first.length, 3);
  assert.equal(spotForMap(4242, "gen-1", [], { gap: GEN.spotGap }).join(","), first.join(","));
  /* Deux maps différentes du même seed ne se superposent pas. */
  const other = spotForMap(4242, "gen-2", [], { gap: GEN.spotGap });
  assert.notEqual(other.join(","), first.join(","), "two maps of the same seed share a spot");

  /* Les zones déjà en place sont évitées : celle qu'on vient de prendre est
   * dans la liste, et la suivante se pose ailleurs. */
  const taken = [{ spot: first, size: GEN.size }];
  for (let i = 0; i < 8; i++) {
    const spot = spotForMap(1000 + i, "gen-" + i, taken, { gap: GEN.spotGap });
    assert.equal(spotTooClose(spot, taken, GEN.spotGap), false, "zone " + i + " lands on another one");
    taken.push({ spot: spot, size: GEN.size });
  }
});

test("deux zones se marchent dessus si leurs carrés se recouvrent", () => {
  assert.equal(spotTooClose([0, 1000, 0], [{ spot: [10, 5000, 10], size: 48 }], 32), true);
  assert.equal(spotTooClose([0, 1000, 0], [{ spot: [400, 5000, 400], size: 48 }], 32), false);
  assert.equal(spotTooClose([0, 1000, 0], [], 32), false);
});

test("une zone de 256 a de vraies collines, et des pentes douces", () => {
  const big = createPlan({ seed: 4242, centre: [0, 80, 0], size: 256 });
  assert.equal(big.amplitude, GEN.hills.amplitude * 2, "the big map must have twice the hills");
  let top = 0;
  for (let z = big.minZ; z <= big.maxZ; z += 4) {
    for (let x = big.minX; x <= big.maxX; x += 4) top = Math.max(top, reliefAt(big, x, z));
  }
  assert.ok(top >= big.amplitude - 2, "the hills are flat: " + top);

  /* Jamais de falaise, même sur le grand terrain. */
  for (let z = big.minZ; z <= big.maxZ; z += 3) {
    for (let x = big.minX; x < big.maxX; x++) {
      const step = Math.abs(reliefAt(big, x + 1, z) - reliefAt(big, x, z));
      assert.ok(step <= 1, "falaise en " + x + "," + z + ": " + step);
    }
  }
});

/** Un seed qui a un lac : le tirage est sur le seed, la chance est de 1 sur 2. */
function planWithLake(size = 256) {
  for (let seed = 1; seed < 200; seed++) {
    const plan = createPlan({ seed: seed, centre: [0, 80, 0], size: size });
    if (plan.lakes.length) return plan;
  }
  throw new Error("aucun lake trouve");
}

test("un lac : du sable sous TOUS les blocs d'eau", () => {
  const plan = planWithLake();
  const lake = plan.lakes[0];
  const middle = cellAt(plan, lake.x, lake.z);
  assert.equal(middle.kind, "water");
  assert.equal(middle.block, GEN.blocks.sand, "le lit d'un lac doit etre du sable");
  assert.ok(middle.water > middle.y, "le lac n'a pas d'eau");

  /* La colonne, de bas en haut : du sable jusqu'au lit, puis de l'eau jusqu'au
   * niveau, et rien qui deborde. */
  const rects = rowRects(plan, lake.z);
  const sand = rects.filter((rect) => rect.block === GEN.blocks.sand);
  const water = rects.filter((rect) => rect.block === "Water");
  assert.ok(sand.length, "pas de sable dans la ligne du lac");
  assert.ok(water.length, "pas d'eau dans la ligne du lac");
  for (const rect of water) {
    /* Chaque bloc d'eau a du sable juste en dessous. */
    for (let x = rect.p1[0]; x <= rect.p2[0]; x++) {
      const cell = cellAt(plan, x, lake.z);
      assert.equal(cell.block, GEN.blocks.sand, "de l'eau sans sable dessous en " + x);
      assert.ok(cell.water >= rect.p1[1], "l'eau flotte au-dessus du sable");
    }
  }

  /* Le centre du terrain reste au sec : c'est là que le joueur arrive. */
  assert.equal(cellAt(plan, plan.centre[0], plan.centre[2]).water, 0, "le joueur arriverait dans l'eau");

  /* Pas d'arbre dans l'eau. */
  const trees = treesInPlan(plan);
  for (const tree of trees) {
    const cell = cellAt(plan, tree.x, tree.z);
    assert.equal(cell.water, 0, "un arbre pousse dans le lac");
  }
});

test("une zone de test reste seche : les lacs sont pour les grands terrains", () => {
  for (let seed = 1; seed < 40; seed++) {
    const plan = createPlan({ seed: seed, centre: [0, 80, 0], size: 48 });
    assert.equal(plan.lakes.length, 0, "un lac dans une zone de 48 blocs");
  }
});

test("la route d'un trou serpente, et ne laisse aucun trou dans le chemin", () => {
  const from = [0, -60];
  const to = [40, 55];
  const points = routePoints(from, to, 99);
  assert.ok(points.length > 8, "la route n'est qu'une ligne droite");
  const straight = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const length = polylineLength(points);
  assert.ok(length > straight * 1.4, "la route ne serpente pas: " + Math.round(length) + " pour " + Math.round(straight));
  /* Elle part du départ et arrive au trou. */
  assert.deepEqual(points[0], from);
  assert.deepEqual(points[points.length - 1], to);

  /* Chaque point de la route est couvert par une colonne peinte : pas de
   * pointillé. */
  const cells = routeCells(points, 4);
  const painted = new Set(cells.map((cell) => cell.join(",")));
  for (let i = 0; i < points.length; i++) {
    const x = Math.round(points[i][0]);
    const z = Math.round(points[i][1]);
    assert.ok(painted.has(x + "," + z), "un trou dans le chemin en " + x + "," + z);
  }
  /* Deux trous, deux routes : le seed change le trace. */
  const other = routePoints(from, to, 100);
  assert.notDeepEqual(points.map((point) => point.map(Math.round)), other.map((point) => point.map(Math.round)));
});

test("le parcours se calcule en morceaux, et le résultat est celui d'un seul coup", () => {
  /* Une zone de 256 coûte jusqu'à 150 ms à tracer — trois fois le budget d'un
   * tick du moteur, qui coupe alors le code du monde (« World code tick:
   * internalError: Interrupted »). `layoutSteps` le découpe : même parcours,
   * mais un peu de travail par appel. */
  /* Les seeds avec un lac : c'est là que le placement des trous doit faire
   * tourner le parcours (une quinzaine de pas). Sans lac, une map se trace en
   * deux pas — le découpage reste, il ne coûte simplement plus rien. */
  for (const seed of [2, 4, 11]) {
    const plan = planForSeed(seed, 256);
    assert.ok(plan.lakes.length > 0, "seed " + seed + ": le lac est le sujet du test");
    const job = layoutSteps(plan);
    let ticks = 0;
    let state = null;
    do {
      state = job.tick();
      ticks++;
      assert.ok(ticks < 2000, "seed " + seed + ": le calcul ne finit pas");
      /* Chaque pas reste petit : c'est tout l'intérêt. */
      assert.ok(state.work === undefined || state.work <= 8, "seed " + seed + ": un pas de " + state.work);
    } while (!state.done);

    const layout = state.layout;
    assert.equal(layout.length, 3, "seed " + seed + ": trois trous");
    assert.ok(ticks > 5, "seed " + seed + ": le parcours a été calculé d'un seul coup");

    /* Même seed, même parcours, au bloc près. */
    const direct = layoutForPlan(planForSeed(seed, 256));
    assert.deepEqual(
      layout.map((hole) => [hole.tee, hole.hole, hole.par, hole.route]),
      direct.map((hole) => [hole.tee, hole.hole, hole.par, hole.route]),
      "seed " + seed + ": le découpage change le parcours",
    );
    /* Le secteur des anneaux part avec le trou : c'est ce qui permet à la
     * peinture de retrouver exactement cette route. */
    for (const hole of layout) {
      assert.equal(typeof hole.angle0, "number");
      assert.equal(typeof hole.angle1, "number");
    }
  }
});

test("la route peinte est celle du plan, pas une autre", () => {
  /* Le trou enregistré ne porte que ses deux positions : sans le secteur, la
   * peinture retombait sur un tracé recalculé — différent du plan, et qui
   * pouvait croiser une route voisine. `routeForHole` doit retrouver la route du
   * plan, à l'identique. */
  for (const seed of [1, 4, 11]) {
    const plan = planForSeed(seed, 256);
    const layout = layoutForPlan(plan);
    const holes = layout.map((hole) => ({ tee: hole.tee, hole: hole.hole, par: hole.par, angle0: hole.angle0, angle1: hole.angle1 }));
    for (const hole of holes) {
      const found = routeForHole(plan, holes, hole.tee, hole.hole);
      const expected = layout.find((entry) => entry.tee[0] === hole.tee[0] && entry.tee[2] === hole.tee[2]);
      assert.deepEqual(found, expected.route, "seed " + seed + ": la route peinte n'est pas celle du plan");
    }
  }
});

test("les routes d'une même map ne se croisent JAMAIS", () => {
  /* C'est la règle du parcours : trois trous, trois routes, et pas un croisement
   * — même pas un bloc. */
  for (const seed of [1, 2, 5, 7, 9, 21, 33]) {
    const plan = planForSeed(seed, 256);
    const layout = layoutForPlan(plan);
    assert.equal(layout.length, 3, "seed " + seed + ": a generated map needs its three holes");

    for (let i = 0; i < layout.length; i++) {
      const hole = layout[i];
      /* Chaque route part du départ et arrive au trou, au bloc près. */
      assert.deepEqual(hole.route[0].map(Math.round), [hole.tee[0], hole.tee[2]]);
      assert.deepEqual(hole.route[hole.route.length - 1].map(Math.round), [hole.hole[0], hole.hole[2]]);
      /* Une vraie route : plus longue que la ligne droite, et par 6 à 14 —
       * le double du par « deux coups de référence », parce qu'un trou de ces
       * maps se joue en contournant (voir `parForLength`). */
      const straight = Math.hypot(hole.tee[0] - hole.hole[0], hole.tee[2] - hole.hole[2]);
      assert.ok(polylineLength(hole.route) > straight * 1.1, "seed " + seed + ": route trop droite");
      assert.ok(hole.par >= 6 && hole.par <= 14, "seed " + seed + ": par " + hole.par);
      assert.equal(hole.par % 2, 0, "seed " + seed + ": un par impair (" + hole.par + ")");

      for (let j = i + 1; j < layout.length; j++) {
        const gap = polylineDistance(hole.route, layout[j].route);
        /* Deux bandes de 9 blocs de large : moins de `2 × 4` blocs entre les
         * axes, et elles se touchent. */
        /* Deux parcours opposés ne se contentent pas de ne pas se toucher : ils
         * restent à bonne distance l'un de l'autre (une soixantaine de blocs au
         * plus près), chacun sur son côté de la carte. */
        assert.ok(gap >= 40, "seed " + seed + ": routes " + i + " et " + j + " à " + gap.toFixed(1) + " blocs");
      }
      /* Et aucune route ne traverse le green d'un autre trou. */
      for (let j = 0; j < layout.length; j++) {
        if (i === j) continue;
        const reach = polylinePointDistance(hole.route, layout[j].hole[0], layout[j].hole[2]);
        assert.ok(reach > GEN.pads.greenRadius, "seed " + seed + ": route " + i + " dans le green " + j);
      }
    }

    /* Même seed, mêmes routes : c'est ce qui permet à la peinture de les
     * retrouver sans les enregistrer. */
    const again = layoutForPlan(planForSeed(seed, 256));
    for (let i = 0; i < again.length; i++) {
      assert.equal(polylineDistance(again[i].route, layout[i].route), 0, "seed " + seed + ": route instable");
      /* La peinture passe par `routeForHole` : le même tracé, ou rien. */
      const painted = routeForHole(plan, layout, layout[i].tee, layout[i].hole);
      assert.ok(painted, "seed " + seed + ": la peinture ne retrouve pas la route " + i);
      assert.equal(polylineDistance(painted, layout[i].route), 0, "seed " + seed + ": la peinture dessine une autre route");
    }
  }
});

test("les tabliers sont larges, et les bunkers rares mais gros", () => {
  /* Le joueur doit avoir de la place pour poser son tee, viser et atterrir : un
   * green de 22 blocs de diamètre, un anneau de 40. */
  assert.ok(GEN.pads.greenRadius >= 10, "green trop petit: " + GEN.pads.greenRadius);
  assert.ok(GEN.pads.finishRadius >= 18, "anneau du trou trop petit: " + GEN.pads.finishRadius);
  assert.ok(GEN.pads.teeRadius >= 8, "tablier de départ trop petit: " + GEN.pads.teeRadius);

  /* Un ou deux bunkers, mais de vrais bunkers. */
  assert.deepEqual(GEN.bunkers.count, [1, 2]);
  assert.ok(GEN.bunkers.radius[1] >= 6, "bunkers trop petits: " + GEN.bunkers.radius[1]);
  /* Ils restent autour du green, et n'atteignent jamais le trou. */
  assert.ok(GEN.bunkers.ring - GEN.bunkers.radius[1] > 4, "un bunker couvre le trou");
});

test("aucune route ne passe sur l'eau : le tracé fait le tour du lac", () => {
  let lakes = 0;
  let closest = Infinity;
  for (const size of [256]) {
    for (let seed = 1; seed <= 6; seed++) {
      const plan = planForSeed(seed, size);
      lakes += plan.lakes.length;
      const layout = layoutForPlan(plan);
      assert.equal(layout.length, 3, "seed " + seed + "/" + size + " : il manque un trou");
      for (let i = 0; i < layout.length; i++) {
        const route = layout[i].route;
        for (let k = 0; k < route.length; k++) {
          const gap = shoreDistance(plan, route[k][0], route[k][1]);
          closest = Math.min(closest, gap);
          assert.ok(gap >= 0, "seed " + seed + "/" + size + " trou " + i + " : la route passe sur l'eau en " + route[k][0] + "," + route[k][1]);
        }
        /* Et le tracé reste entre les deux marques : c'est un passage, pas un
         * lac traversé à la nage. */
        assert.deepEqual([route[0][0], route[0][1]], [layout[i].tee[0], layout[i].tee[2]]);
        assert.deepEqual(
          [route[route.length - 1][0], route[route.length - 1][1]],
          [layout[i].hole[0], layout[i].hole[2]],
        );
      }
    }
  }
  assert.ok(lakes >= 3, "aucun lac dans l'échantillon: " + lakes);
  assert.ok(closest >= 3, "une route frôle l'eau de trop près: " + closest.toFixed(2));

  /* Les zones plus petites restent sèches : on ne leur donne pas de lac. */
  for (const size of [96, 128, 192]) {
    for (let seed = 1; seed <= 6; seed++) {
      assert.equal(planForSeed(seed, size).lakes.length, 0, "un lac dans une zone de " + size + " blocs");
    }
  }
});
