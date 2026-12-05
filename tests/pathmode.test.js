/* Les modes du parcours : ligne, slalom, tourbillon × normal, large. */

import test from "node:test";
import assert from "node:assert/strict";

import { GEN } from "../src/config.js";
import { PATH_MODES, pathCells, pathHalfWidthOf } from "../src/core/gen.js";
import { createWorld } from "./support/harness.js";

const MODES = PATH_MODES.map((mode) => mode.label);

function join(world, id, pos) {
  world.addPlayer(id || "p1", "Alice", pos || [4.5, 21, 4.5]);
  world.callbacks.onPlayerJoin(id || "p1");
  world.tick(2);
}

/** Un sol plat de 41 × 41 et une map maison avec un trou. */
function floorCourse(world) {
  world.addFloor(0, 40, 0, 40, 20, "Grass Block");
  join(world);
  world.callbacks.playerCommand("p1", "/gr new links My course");
  world.tick(2);
  world.buy("p1", "create.tee");
  world.api.setPosition("p1", 30.5, 21, 30.5);
  world.buy("p1", "create.hole");
  world.tick(150);
  world.buy("p1", "create.add", "3");
  world.tick(5);
}

/**
 * Les colonnes de chemin actuellement peintes (le chemin d'une map maison).
 *
 * Le rough et le fairway sont le MÊME bloc (de l'herbe sur toutes les faces,
 * sans terre) : une colonne de chemin se reconnaît à sa tonte — elle est nue,
 * sans la touffe que le rough porte.
 */
function pathCellsIn(world) {
  const cells = new Set();
  const above = (x, y, z) => world.state.blocks.get(x + "," + y + "," + z);
  for (const [k, v] of world.state.blocks) {
    if (v !== GEN.blocks.fairway) continue;
    const parts = k.split(",").map(Number);
    if (above(parts[0], parts[1] + 1, parts[2]) === GEN.blocks.vegetation) continue;
    /* Le pad du départ et celui du trou partagent le bloc : on ne garde que
     * les colonnes de surface, jamais les pads eux-mêmes. */
    cells.add(parts[0] + "," + parts[2]);
  }
  return cells;
}

/** Applique un mode par le bouton du Shop et attend la fin du tracé. */
function applyMode(world, label) {
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  const item = world.shopItem("p1", "create.mode");
  assert.ok(item, "no Path mode item");
  /* Le message précédent peut porter le même libellé (on revient à un mode
   * déjà essayé) : seule la fin de la conversation compte. */
  const before = world.shopText().length;
  const re = new RegExp("Path redrawn · " + label);
  world.buy("p1", "create.mode", label);
  for (let i = 0; i < 900 && !re.test(world.shopText().slice(before)); i++) world.tick(1);
  assert.match(world.shopText().slice(before), re, "the redraw never finished");
  /* La forêt repasse juste après : on la laisse finir, sinon l'Apply suivant
   * serait refusé (une peinture à la fois). */
  world.tick(150);
}

function diff(before, after) {
  const gone = Array.from(before).filter((cell) => !after.has(cell));
  const added = Array.from(after).filter((cell) => !before.has(cell));
  return { gone: gone, added: added };
}

test("un mode décide de la forme et de la largeur du chemin", () => {
  /* Deux points fixes, un seed fixe : seule la forme change. */
  const from = [0, 0];
  const to = [0, 40];
  const shapes = {};
  for (let i = 0; i < PATH_MODES.length; i++) {
    const mode = PATH_MODES[i];
    const cells = pathCells(from, to, { seed: 5, trimEnd: 7, mode: mode.id });
    assert.ok(cells.length > 100, "empty path for " + mode.id);
    let maxX = 0;
    for (let j = 0; j < cells.length; j++) maxX = Math.max(maxX, Math.abs(cells[j][0]));
    shapes[mode.id] = { cells: cells.length, maxX: maxX };
  }

  /* Une ligne reste dans sa largeur : rien ne déborde au-delà du demi-tour. */
  assert.ok(shapes["normal-line"].maxX <= pathHalfWidthOf("normal"), "a line must be straight");
  assert.ok(shapes["large-line"].maxX <= pathHalfWidthOf("large"), "a large line must be straight");
  /* Slalom et tourbillon sortent de l'axe. */
  assert.ok(shapes["normal-slalom"].maxX > pathHalfWidthOf("normal") + 1, "the slalom must bend");
  assert.ok(shapes["normal-whirl"].maxX > pathHalfWidthOf("normal") + 1, "the whirl must bend");
  /* Large est bien plus large que normal, et plus long. */
  assert.ok(shapes["large-line"].cells > shapes["normal-line"].cells * 1.5, "large is not wider");
  assert.ok(pathHalfWidthOf("large") > pathHalfWidthOf("normal"));
  /* Trois formes, trois tracés. */
  const line = pathCells(from, to, { seed: 5, trimEnd: 7, mode: "normal-line" }).map((c) => c.join(","));
  const slalom = pathCells(from, to, { seed: 5, trimEnd: 7, mode: "normal-slalom" }).map((c) => c.join(","));
  const whirl = pathCells(from, to, { seed: 5, trimEnd: 7, mode: "normal-whirl" }).map((c) => c.join(","));
  assert.notDeepEqual(line, slalom);
  assert.notDeepEqual(slalom, whirl);
  assert.notDeepEqual(line, whirl);
});

test("appliquer un mode refait le parcours de zéro, sans le superposer", () => {
  const world = createWorld();
  floorCourse(world);

  /* La liste du Shop propose les six modes, avec Apply comme bouton. */
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  const item = world.shopItem("p1", "create.mode");
  assert.ok(item, "no Path mode item");
  assert.equal(item.buyButtonText, "Apply");
  assert.deepEqual(Array.from(item.userInput.dropdownOptions), MODES);

  /* Un large slalom, puis une ligne étroite : la ligne ne peut pas couvrir le
   * slalom, donc tout ce qu'elle ne reprend pas doit avoir été effacé. */
  applyMode(world, "Large Slalom");
  const wide = pathCellsIn(world);
  assert.ok(wide.size > 600, "the large slalom is too small: " + wide.size);

  applyMode(world, "Normal Line");
  const line = pathCellsIn(world);
  const gone = Array.from(wide).filter((cell) => !line.has(cell));
  assert.ok(gone.length > 100, "the old path is still there: " + gone.length + " columns left");
  /* La ligne est plus étroite que le slalom : tout ce qu'elle garde est du
   * chemin, et tout le reste a été effacé. */
  const kept = Array.from(wide).filter((cell) => line.has(cell)).slice(0, 40);
  for (let i = 0; i < kept.length; i++) {
    const parts = kept[i].split(",").map(Number);
    assert.equal(world.api.getBlock(parts[0], 20, parts[1]), GEN.blocks.fairway, "the line is missing at " + kept[i]);
  }

  /* Chaque colonne effacée est redevenue du fairway, avec son herbe dessus. */
  for (let i = 0; i < gone.length; i++) {
    const parts = gone[i].split(",").map(Number);
    assert.equal(world.api.getBlock(parts[0], 20, parts[1]), GEN.blocks.rough, "old path left at " + gone[i]);
    assert.equal(world.api.getBlock(parts[0], 21, parts[1]), GEN.blocks.vegetation, "no grass at " + gone[i]);
  }

  /* Revenir au large slalom redonne exactement le même tracé : les blocs ne
   * s'empilent pas d'une application à l'autre. */
  applyMode(world, "Large Slalom");
  const again = pathCellsIn(world);
  assert.equal(again.size, wide.size, "the second Large Slalom differs from the first");
  assert.ok(Array.from(wide).every((cell) => again.has(cell)), "the second Large Slalom is not the same path");
  assert.equal(world.state.lostWrites, 0, "a cell was painted outside a loaded chunk");

  /* Le mode est enregistré dans la map, et le Shop le sélectionne. */
  const saved = JSON.parse(world.state.lobbyDb.get("golfrush.courses.v1")).filter((entry) => entry.id === "links")[0];
  assert.equal(saved.mode, "large-slalom");
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  assert.equal(world.shopItem("p1", "create.mode").userInput.initialValue, "Large Slalom");
});

test("le mode s'applique à tous les trous, et ne part pas d'une map vide", () => {
  const world = createWorld();
  floorCourse(world);

  /* Deuxième trou sur la même map. */
  world.api.setPosition("p1", 8.5, 21, 34.5);
  world.buy("p1", "create.tee");
  world.api.setPosition("p1", 34.5, 21, 8.5);
  world.buy("p1", "create.hole");
  world.tick(150);
  world.buy("p1", "create.add", "3");
  world.tick(5);

  applyMode(world, "Large Slalom");
  assert.match(world.shopText(), /Path redrawn · Large Slalom/);
  const wide = pathCellsIn(world);
  assert.ok(wide.size > 400, "two large paths should cover a lot: " + wide.size);

  /* Le mode se choisit AVANT de construire : sur une map sans trou, il est
   * retenu sans rien redessiner — et c'est lui qui tracera le prochain trou. */
  world.callbacks.playerCommand("p1", "/gr new empty Empty field");
  world.tick(2);
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  const empty = world.shopItem("p1", "create.mode");
  assert.ok(empty, "the item must exist in Create");
  assert.equal(empty.hidden, undefined, "Path mode must be offered before a hole");
  assert.notEqual(empty.canBuy, false, "Path mode is disabled before a hole");
  const before = world.shopText().length;
  world.buy("p1", "create.mode", "Large Zigzag");
  world.tick(5);
  assert.match(world.shopText().slice(before), /Path mode · Large Zigzag/);

  /* Le trou suivant est tracé dans ce mode, du premier coup. */
  world.api.setPosition("p1", 4.5, 21, 4.5);
  world.buy("p1", "create.tee");
  world.api.setPosition("p1", 30.5, 21, 30.5);
  world.buy("p1", "create.hole");
  world.tick(200);
  const saved = JSON.parse(world.state.lobbyDb.get("golfrush.courses.v1")).filter((c) => c.name === "Empty field")[0];
  assert.equal(saved.mode, "large-zigzag", "the mode was not kept for the first hole");
  assert.equal(saved.holes.length, 1);
});

test("une zone neuve part en Normal Line", () => {
  const world = createWorld();
  join(world);
  world.buy("p1", "create.zone", "48");
  for (let i = 0; i < 900 && !/Zone ready/.test(world.text()); i++) world.tick(1);
  assert.match(world.text(), /Zone ready/);
  const saved = JSON.parse(world.state.lobbyDb.get("golfrush.courses.v1"));
  const mine = saved[saved.length - 1];
  assert.equal(mine.mode, "normal-line");
});
