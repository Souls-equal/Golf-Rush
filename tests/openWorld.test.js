/*
 * Le monde ouvert : `world-code/openWorld.js`, un World Code À PART.
 *
 * Deux familles de vérifications, comme pour le jeu :
 *
 *   - le TERRAIN est pur (`src/openworld/terrain.js`) : le spawn est plat et
 *     à la bonne hauteur, le monde est déterministe, l'eau est sous le niveau
 *     de la mer, rien ne pousse près du spawn, et les arbres ne débordent pas
 *     du rectangle qu'on leur donne (c'est ce qui les fait tenir à cheval sur
 *     deux chunks) ;
 *   - le BUNDLE est chargé dans le même banc d'essai que le jeu, avec la même
 *     fausse `api` et les mêmes chunks : il pose le sol autour du joueur, il
 *     n'écrit jamais dans un chunk non chargé, et personne ne tombe dans le
 *     vide.
 */

import test from "node:test";
import assert from "node:assert/strict";

import { OPEN } from "../src/openworld/config.js";
import { columnAt, heightAt, treeBlocks, treesNear } from "../src/openworld/terrain.js";
import { createOpenWorld } from "./support/harness.js";

/** Le bloc solide du dessus d'une colonne, dans le monde simulé. */
function topAt(world, x, z) {
  /* Le monde tient dans le chunk de Y 0..31 : au-dessus, rien n'est chargé, et
   * « Unloaded » ne dit rien de la hauteur du terrain. */
  for (let y = 31; y >= -4; y--) {
    const name = world.api.getBlock(x, y, z);
    if (name === "Unloaded") return "Unloaded";
    if (name !== "Air") return name;
  }
  return "Air";
}

test("the spawn is exactly [20, 10, 20], on a flat plain", () => {
  assert.deepEqual(Array.from(OPEN.spawn), [20, 10, 20]);
  /* Le bloc du sol est en y = 9 : le joueur posé dessus est en y = 10. */
  assert.equal(heightAt(20, 20), OPEN.groundY);
  assert.equal(OPEN.groundY + 1, OPEN.spawn[1]);

  /* Toute la plaine est PLATE : on ne peut pas apparaître dans une pente. */
  for (let dx = -OPEN.flat; dx <= OPEN.flat; dx++) {
    for (let dz = -OPEN.flat; dz <= OPEN.flat; dz++) {
      if (Math.hypot(dx, dz) > OPEN.flat) continue;
      assert.equal(heightAt(20 + dx, 20 + dz), OPEN.groundY, "a hole in the spawn plain: " + [dx, dz]);
    }
  }

  /* Elle rejoint le relief du monde sans marche d'escalier : deux colonnes
   * voisines ne descendent jamais de plus d'un bloc autour du spawn. */
  for (let angle = 0; angle < 360; angle += 3) {
    const radians = (angle * Math.PI) / 180;
    for (let r = OPEN.flat; r < OPEN.blend + 24; r++) {
      const x = Math.round(20 + Math.cos(radians) * r);
      const z = Math.round(20 + Math.sin(radians) * r);
      const step = Math.abs(heightAt(x + 1, z) - heightAt(x, z));
      assert.ok(step <= 2, "a cliff in the spawn blend at " + [x, z] + ": " + step);
    }
  }
});

test("the terrain comes from the seed alone — same column, same blocks", () => {
  /* Deux lectures, deux objets : mêmes valeurs, au bloc près. C'est ce qui
   * permet de générer un chunk aujourd'hui et son voisin demain. */
  const column = columnAt(97, -31);
  const again = columnAt(97, -31);
  assert.deepEqual(again, column);

  /* Et le monde N'EST PAS plat : sur une grande étendue, les hauteurs varient
   * et les trois familles de colonnes existent (eau, plage, herbe). */
  let lowest = 99;
  let highest = -99;
  let water = 0;
  let sand = 0;
  let grass = 0;
  let total = 0;
  for (let x = -300; x <= 300; x += 5) {
    for (let z = -300; z <= 300; z += 5) {
      const cell = columnAt(x, z);
      lowest = Math.min(lowest, cell.y);
      highest = Math.max(highest, cell.y);
      if (cell.water > 0) water++;
      if (cell.top === "Sand") sand++;
      if (cell.top === "Grass Block") grass++;
      total++;
    }
  }
  assert.ok(highest - lowest >= 10, "the world is too flat: " + lowest + "…" + highest);
  assert.ok(water > 0, "no water anywhere");
  assert.ok(sand > 0, "no shore anywhere");
  assert.ok(grass > total * 0.4, "the world is not mostly grass: " + grass + "/" + total);
});

test("water stays below the sea level, and nothing reaches it", () => {
  for (let x = -120; x <= 120; x += 3) {
    for (let z = -120; z <= 120; z += 3) {
      const cell = columnAt(x, z);
      /* L'eau remplit jusqu'au niveau de la mer, jamais au-dessus. */
      assert.equal(cell.water, cell.water > 0 ? OPEN.sea : 0, "water level at " + [x, z]);
      if (cell.water > 0) assert.ok(cell.y <= OPEN.sea, "a water column above the sea");
      /* Ni plante ni arbre dans l'eau, sur la plage : rien ne pousse là. */
      if (cell.top !== "Grass Block") assert.equal(cell.plant, null, "a plant on sand or rock");
      /* La plaine du spawn reste nette : pas une touffe, pas une fleur. */
      if (Math.hypot(x - 20, z - 20) <= OPEN.clear) assert.equal(cell.plant, null, "a plant in the spawn plain");
    }
  }
});

test("trees keep clear of the spawn, and never leave the rectangle they are given", () => {
  const trees = treesNear(-120, -120, 120, 120);
  assert.ok(trees.length > 20, "no forest at all: " + trees.length);
  for (const tree of trees) {
    assert.ok(Math.hypot(tree.x - 20, tree.z - 20) >= OPEN.clear, "a tree in the spawn plain: " + [tree.x, tree.z]);
    const ground = columnAt(tree.x, tree.z);
    assert.equal(ground.top, "Grass Block", "a tree not on grass");
    assert.equal(tree.y, ground.y, "a tree floating above its ground");
    assert.ok(tree.top > tree.y, "a tree with no trunk");
  }

  /* Un arbre découpé : tous ses blocs tombent dans le rectangle demandé, donc
   * deux chunks voisins se partagent l'arbre sans jamais se marcher dessus.
   * Ici on ne garde que deux colonnes de large : le feuillage doit perdre le
   * reste, sans déborder. */
  for (const tree of trees.slice(0, 8)) {
    const minX = tree.x;
    const maxX = tree.x + 1;
    const minZ = tree.z;
    const maxZ = tree.z + 1;
    const cells = treeBlocks(tree, minX, minZ, maxX, maxZ);
    assert.ok(cells.length > 0, "the tree vanished when clipped");
    for (const cell of cells) {
      assert.ok(cell.x >= minX && cell.x <= maxX, "a tree block outside its rectangle: " + cell.x);
      assert.ok(cell.z >= minZ && cell.z <= maxZ, "a tree block outside its rectangle: " + cell.z);
    }
  }
});

test("the bundle puts the player at [20, 10, 20] on solid ground", () => {
  const world = createOpenWorld();
  world.simulateChunks();
  world.addPlayer("p1", "Alice", [500, 40, 500]);
  world.callbacks.onPlayerJoin("p1");

  /* Le spawn, EXACTEMENT, et tout de suite — avant même que le sol existe. */
  assert.deepEqual(Array.from(world.api.getPosition("p1")), [20, 10, 20]);

  /* Quelques ticks plus tard : le sol est là, sous ses pieds, et il n'est pas
   * tombé entre-temps. */
  world.tick(20);
  assert.equal(world.api.getBlock(20, OPEN.groundY, 20), "Grass Block", "no ground under the spawn");
  assert.equal(world.api.getBlock(20, OPEN.groundY - 1, 20), "Dirt", "the ground has no thickness");
  const pos = world.api.getPosition("p1");
  assert.ok(pos[1] > OPEN.groundY, "the player fell through the spawn: " + pos.join(","));
});

test("the world is built around the players, and never in an unloaded chunk", () => {
  const world = createOpenWorld();
  world.simulateChunks();
  world.addPlayer("p1", "Alice", [20, 10, 20]);
  world.callbacks.onPlayerJoin("p1");
  /* Le rayon d'un joueur fait 7 × 7 chunks : à 1 200 blocs par tick, une
   * centaine de ticks remplissent la vue. */
  world.tick(250);

  /* Autour du spawn : le sol est posé dans toutes les directions, et c'est le
   * TERRAIN qui l'a posé (herbe, sable, eau), pas un plancher de secours. */
  const names = new Set();
  for (let angle = 0; angle < 360; angle += 30) {
    const radians = (angle * Math.PI) / 180;
    for (const r of [16, 40, 64]) {
      const x = Math.round(20 + Math.cos(radians) * r);
      const z = Math.round(20 + Math.sin(radians) * r);
      names.add(topAt(world, x, z));
    }
  }
  assert.equal(names.has("Unloaded"), false, "a chunk was never loaded");
  assert.equal(names.has("Air"), false, "a column has no ground: " + Array.from(names).join(","));
  for (const name of names) {
    assert.ok(
      ["Grass Block", "Dirt", "Sand", "Stone", "Snowy Messy Stone", "Water", "Maple Log", "Jungle Log", "Maple Leaves", "Jungle Leaves", "Grass", "Tall Grass", "Dandelion", "Poppy", "Azure Bluet"].includes(name),
      "an unknown block was written: " + name,
    );
  }

  /* Aucune écriture perdue : tout ce qui a été posé l'a été dans un chunk
   * chargé (sinon Bloxd l'aurait ignoré, sans erreur). */
  assert.equal(world.state.lostWrites, 0, "writes were lost in unloaded chunks: " + world.state.lostWrites);

  /* Et le monde CONTINUE : le joueur marche, et le terrain arrive devant lui. */
  const before = world.state.blocks.size;
  world.api.setPosition("p1", 20 + 200, 40, 20);
  world.tick(200);
  assert.ok(world.state.blocks.size > before, "nothing was built further away");
  const far = topAt(world, 220, 20);
  assert.ok(far !== "Air" && far !== "Unloaded", "no ground 200 blocks away: " + far);
});

test("the same seed builds the same world, twice", () => {
  const a = createOpenWorld();
  const b = createOpenWorld();
  for (const world of [a, b]) {
    world.simulateChunks();
    world.addPlayer("p1", "Alice", [20, 10, 20]);
    world.callbacks.onPlayerJoin("p1");
    world.tick(40);
  }
  const sample = [];
  for (let x = 0; x <= 60; x += 3) {
    for (let z = 0; z <= 60; z += 3) sample.push([x, z]);
  }
  for (const [x, z] of sample) {
    assert.equal(a.api.getBlock(x, OPEN.groundY, z), b.api.getBlock(x, OPEN.groundY, z), "two worlds differ at " + [x, z]);
  }
});

test("nobody digs the world, and nobody stays under it", () => {
  const world = createOpenWorld();
  world.simulateChunks();
  world.addPlayer("p1", "Alice", [20, 10, 20]);
  world.callbacks.onPlayerJoin("p1");
  world.tick(30);

  /* Le sol est une coquille : on ne la perce pas. */
  assert.equal(world.callbacks.onPlayerAttemptChangeBlock("p1", 20, 9, 20, "Air"), "preventChange");

  /* Un joueur passé sous le monde revient au spawn. */
  world.api.setPosition("p1", 20, -40, 20);
  world.tick(2);
  assert.deepEqual(Array.from(world.api.getPosition("p1")), [20, 10, 20]);
  assert.match(world.text(), /Back to the spawn/);
});
