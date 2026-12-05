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
import { courseAt, courseCount, courses, insideWorld, nearestCourse, worldHalf, worldSize } from "../src/openworld/courses.js";
import { baseHeight, columnAt, heightAt, treeBlocks, treesNear, wallLift } from "../src/openworld/terrain.js";
import { bar, compact, etaSeconds, percent, render, text } from "../src/openworld/panel.js";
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

test("a chunk that is already there is skipped, not rewritten", () => {
  /* Un monde construit normalement... */
  const built = createOpenWorld();
  built.simulateChunks();
  built.addPlayer("p1", "Alice", [20, 10, 20]);
  built.callbacks.onPlayerJoin("p1");
  built.tick(400);

  /* ... et un monde neuf qui reçoit ses blocs : c'est un serveur qui a déjà la
   * carte, construite par une version précédente du code. */
  const world = createOpenWorld();
  world.simulateChunks();
  for (const [key, name] of built.state.blocks) world.state.blocks.set(key, name);
  const before = world.state.blocks.size;
  world.addPlayer("p1", "Alice", [20, 10, 20]);
  world.callbacks.onPlayerJoin("p1");
  world.tick(80);

  /* Rien n'est réécrit : ni un bloc nouveau, ni un bloc changé. */
  assert.equal(world.state.blocks.size, before, "the map was written again");
  assert.equal(world.state.lostWrites, 0, "writes were lost: " + world.state.lostWrites);

  /* Et le panneau dit ce qu'il fait : des chunks reconnus, pas reconstruits. */
  const panel = panelText(world, "p1");
  assert.match(panel, /were already built · skipped/, "the panel does not say the map was already there: " + panel);
  const adopted = Number(/(\d+) were already built/.exec(panel)[1]);
  assert.ok(adopted >= 40, "hardly any chunk was recognised: " + adopted);
});

test("the map builds itself: nobody has to walk", () => {
  const world = createOpenWorld();
  world.simulateChunks();
  world.addPlayer("p1", "Alice", [20, 10, 20]);
  world.callbacks.onPlayerJoin("p1");
  const start = Array.from(world.api.getPosition("p1"));

  /* Le joueur ne bouge pas d'un bloc : c'est la génération qui travaille. */
  world.tick(700);
  assert.deepEqual(Array.from(world.api.getPosition("p1")), start, "the player moved during the test");

  /* Bien au-delà de sa vue (224 × 224 blocs), le sol est déjà écrit. */
  assert.ok(world.state.blocks.size > 300000, "the world hardly built anything: " + world.state.blocks.size);
  const count = /(\d+) \/ 1,024 chunks/.exec(panelText(world, "p1"));
  assert.ok(count && Number(count[1]) >= 100, "the panel does not count the map: " + panelText(world, "p1"));

  /* Le chunk de (200, 0) n'a jamais été demandé : on le demande, et il est
   * déjà plein — construit sans que personne n'aille voir. */
  topAt(world, 200, 0);
  world.tick(1);
  const ground = topAt(world, 200, 0);
  assert.ok(ground !== "Air" && ground !== "Unloaded", "no ground 200 blocks away: " + ground);
  assert.equal(world.state.lostWrites, 0, "writes were lost: " + world.state.lostWrites);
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
      ["Grass Block", "Dirt", "Sand", "Stone", "Snowy Messy Stone", "Water", "Maple Log", "Jungle Log", "Maple Leaves", "Jungle Leaves", "Grass", "Tall Grass", "Dandelion", "Poppy", "Azure Bluet", "Overgrown Grass Block", "Overgrown Jungle Grass Block", "Finish Block", "Maple Fence", "Red Wool"].includes(name),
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

/* ------------------------------------------------------------------ *\
 * Le monde borné, et ses parcours
 * ------------------------------------------------------------------ */

test("the world is a 1,000 × 1,000 square, with about a hundred courses", () => {
  assert.equal(worldSize(), 1000, "the world is not 1 000 blocks wide");
  assert.equal(worldHalf(), 500);
  assert.equal(insideWorld(499, -499), true);
  assert.equal(insideWorld(500, 0), false, "the world has no x = 500");
  assert.equal(insideWorld(0, -500), true, "the world starts at -500");
  assert.equal(insideWorld(0, 500), false, "the world stops at 500");

  const all = courses();
  assert.ok(all.length >= 80 && all.length <= 120, "unexpected number of courses: " + all.length);
  assert.equal(courseCount(), all.length);

  /* La montagne du bord reste libre, et le spawn reste une plaine nette. */
  const limit = worldHalf() - OPEN.world.wall - OPEN.courses.blend;
  for (const course of all) {
    assert.ok(Math.abs(course.x) + course.radius <= limit, "a course reaches the border mountain: " + [course.x, course.z]);
    assert.ok(Math.abs(course.z) + course.radius <= limit, "a course reaches the border mountain: " + [course.x, course.z]);
    const toSpawn = Math.hypot(course.x - OPEN.spawn[0], course.z - OPEN.spawn[2]);
    assert.ok(toSpawn >= OPEN.courses.clear + course.radius, "a course sits on the spawn: " + [course.x, course.z]);
    assert.ok(course.green >= OPEN.courses.minGreen && course.green <= course.radius, "a green does not fit its course");
    assert.ok(course.diameter === course.radius * 2);
  }

  /* Deux parcours ne se chevauchent jamais : il reste de l'herbe entre eux. */
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      const apart = Math.hypot(all[i].x - all[j].x, all[i].z - all[j].z);
      assert.ok(apart >= all[i].radius + all[j].radius, "two courses overlap: " + i + " and " + j);
    }
  }

  /* Le placement est CALCULÉ : le même seed donne les mêmes parcours. */
  const again = courses();
  for (let i = 0; i < all.length; i++) {
    assert.equal(again[i].x, all[i].x);
    assert.equal(again[i].z, all[i].z);
    assert.equal(again[i].radius, all[i].radius);
  }
});

test("courses grow the farther they are from the middle", () => {
  const all = courses();
  const distanceOf = (course) => Math.hypot(course.x, course.z);

  /* La règle du monde : 60 blocs plus loin, c'est plus grand. */
  for (const a of all) {
    for (const b of all) {
      if (distanceOf(a) + 60 >= distanceOf(b)) continue;
      assert.ok(a.radius < b.radius, "a course closer to the middle is bigger: " + [a.x, a.z, a.radius, ">", b.x, b.z, b.radius]);
    }
  }

  /* Les quatre coins sont les plus grands parcours du monde. */
  const corner = OPEN.courses.corners;
  const corners = all.filter((c) => Math.abs(c.x) === corner && Math.abs(c.z) === corner);
  assert.equal(corners.length, 4, "the four corners have no course");
  const biggest = Math.max.apply(null, all.map((c) => c.radius));
  for (const one of corners) assert.equal(one.radius, biggest);

  /* Et la moyenne monte d'une bande à l'autre, du milieu vers le bord. */
  const bands = [0, 100, 200, 300, 400, 600];
  let previous = 0;
  for (let i = 0; i + 1 < bands.length; i++) {
    const inBand = all.filter((c) => distanceOf(c) >= bands[i] && distanceOf(c) < bands[i + 1]);
    assert.ok(inBand.length > 0, "no course between " + bands[i] + " and " + bands[i + 1]);
    const average = inBand.reduce((sum, c) => sum + c.diameter, 0) / inBand.length;
    assert.ok(average > previous, "the courses do not grow with the distance: " + average + " <= " + previous);
    previous = average;
  }
});

test("a course is a flat green with a hole, a flag and bunkers", () => {
  const course = courses().find((c) => c.radius >= 30);

  /* Le trou, une seule colonne, au centre : un `Finish Block` et un mât. */
  const centre = columnAt(course.x, course.z);
  assert.equal(centre.top, OPEN.courses.hole);
  assert.equal(centre.flag, 3);

  /* Le plateau est PLAT : aucune bosse sous les pieds, sur tout le parcours. */
  const height = heightAt(course.x, course.z);
  assert.ok(height > OPEN.sea, "the course is under water: " + height);
  for (let dx = -course.radius; dx <= course.radius; dx += 3) {
    for (let dz = -course.radius; dz <= course.radius; dz += 3) {
      if (Math.hypot(dx, dz) > course.radius) continue;
      assert.equal(heightAt(course.x + dx, course.z + dz), height, "the course is not flat at " + [dx, dz]);
    }
  }

  /* Le green, puis le tablier tondu, puis l'herbe du monde. */
  assert.equal(columnAt(course.x + course.green - 1, course.z).top, OPEN.courses.green);
  assert.equal(columnAt(course.x + course.green + 2, course.z).top, OPEN.courses.plate);
  assert.equal(columnAt(course.x + course.radius + 20, course.z).top, "Grass Block");

  /* Les bunkers sont du sable. */
  for (const bunker of course.bunkers) {
    assert.equal(columnAt(bunker.x, bunker.z).top, OPEN.courses.sand);
  }

  /* Rien ne pousse et il n'y a pas d'eau sur un parcours. */
  for (let dx = -course.radius; dx <= course.radius; dx += 2) {
    for (let dz = -course.radius; dz <= course.radius; dz += 2) {
      if (Math.hypot(dx, dz) > course.radius) continue;
      const column = columnAt(course.x + dx, course.z + dz);
      assert.equal(column.plant, null, "a plant grows on a course at " + [dx, dz]);
      assert.equal(column.water, 0, "water on a course at " + [dx, dz]);
    }
  }
  /* Aucun arbre SUR le parcours (le raccord, lui, peut en porter : c'est de
   * l'herbe du monde, pas du tablier). */
  const trees = treesNear(course.x - course.radius, course.z - course.radius, course.x + course.radius, course.z + course.radius);
  for (const tree of trees) {
    const under = courseAt(tree.x, tree.z);
    assert.ok(!under || under.distance > under.course.radius, "a tree grows on the fairway: " + [tree.x, tree.z]);
    /* Et un arbre ne pousse que sur de l'herbe du monde. */
    assert.equal(columnAt(tree.x, tree.z).top, "Grass Block", "a tree grows on " + columnAt(tree.x, tree.z).top);
  }

  /* Le raccord au relief ne fait pas de falaise : deux blocs au plus entre
   * deux colonnes voisines, tout autour du parcours. */
  for (let angle = 0; angle < 360; angle += 5) {
    const radians = (angle * Math.PI) / 180;
    for (let r = course.radius - 2; r < course.radius + OPEN.courses.blend + 6; r++) {
      const x = Math.round(course.x + Math.cos(radians) * r);
      const z = Math.round(course.z + Math.sin(radians) * r);
      assert.ok(Math.abs(heightAt(x + 1, z) - heightAt(x, z)) <= 2, "a cliff at the edge of a course: " + [x, z]);
    }
  }

  /* Et `courseAt` répond juste : sur le parcours, à côté, et loin. */
  assert.ok(courseAt(course.x, course.z));
  assert.equal(courseAt(course.x + course.radius + OPEN.courses.blend + 40, course.z), null);
  const near = nearestCourse(course.x + 5, course.z + 5);
  assert.equal(near.course.id, course.id, "the nearest course is the wrong one");
});

test("the border is a mountain you cannot climb", () => {
  const half = worldHalf();
  assert.equal(wallLift(0, 0), 0, "the middle of the world is lifted");

  /* Le bord monte, et de plus en plus raide : on ne le franchit pas à pied. */
  assert.ok(heightAt(half - 1, 0) > heightAt(half - 30, 0) + 20, "the border is not a mountain");
  const steps = [];
  for (let x = half - 14; x < half - 1; x++) steps.push(Math.abs(heightAt(x + 1, 7) - heightAt(x, 7)));
  assert.ok(Math.max.apply(null, steps) >= 2, "the border is walkable: " + steps.join(","));

  /* La montagne est de la roche puis de la neige, pas de l'herbe. */
  assert.equal(columnAt(half - 2, 0).rock, true, "the border mountain is not rock");

  /* Le bord est hors du monde : rien n'y est calculé. */
  assert.equal(insideWorld(half, 0), false);
  assert.equal(insideWorld(-half - 1, 0), false);
  assert.equal(baseHeight(0, 0) > 0, true);
});

test("a course is built with its flag, and nothing outside the world", () => {
  const world = createOpenWorld();
  world.simulateChunks();
  world.addPlayer("p1", "Alice", [20, 10, 20]);
  world.callbacks.onPlayerJoin("p1");
  world.tick(20);

  const course = courses().find((c) => c.radius >= 30);
  const ground = heightAt(course.x, course.z);
  world.api.setPosition("p1", course.x, ground + 2, course.z);
  world.tick(320);

  /* Le trou est là, avec son mât et son fanion. */
  assert.equal(world.api.getBlock(course.x, ground, course.z), OPEN.courses.hole, "no hole at the centre of a course");
  for (let i = 1; i <= 3; i++) {
    assert.equal(world.api.getBlock(course.x, ground + i, course.z), OPEN.courses.pole, "no flag pole at " + i);
  }
  assert.equal(world.api.getBlock(course.x, ground + 4, course.z), OPEN.courses.flag, "no flag on the pole");

  /* Le green au sol, et le sable du bunker. */
  assert.equal(world.api.getBlock(course.x + 2, ground, course.z), OPEN.courses.green, "no green around the hole");
  const bunker = course.bunkers[0];
  const bunkerY = heightAt(bunker.x, bunker.z);
  assert.equal(world.api.getBlock(bunker.x, bunkerY, bunker.z), OPEN.courses.sand, "no sand in the bunker");

  /* Le monde est borné : on peut aller au bord, mais rien n'est construit
   * au-delà. */
  world.api.setPosition("p1", worldHalf() - 40, heightAt(worldHalf() - 40, 40) + 2, 40);
  world.tick(320);
  let outside = 0;
  for (const key of world.state.blocks.keys()) {
    const parts = key.split(",");
    const x = Number(parts[0]);
    const z = Number(parts[2]);
    if (x >= worldHalf() || x < -worldHalf() || z >= worldHalf() || z < -worldHalf()) outside++;
  }
  assert.equal(outside, 0, "blocks were built outside the world");
  assert.equal(world.state.lostWrites, 0, "writes were lost in unloaded chunks: " + world.state.lostWrites);

  /* La montagne est bien là, sous le joueur, à quelques blocs du bord. */
  const wall = wallLift(worldHalf() - 5, 0);
  assert.ok(wall > 20, "no mountain at the border: " + wall);
});

/* ------------------------------------------------------------------ *\
 * Le panneau de droite
 * ------------------------------------------------------------------ */

/** L'état d'un panneau à un instant donné, tel que le joueur le lit. */
function panelText(world, playerId) {
  const all = world.state.clientOptions.filter((option) => option[1] === "RightInfoText" && option[0] === playerId);
  const last = all[all.length - 1];
  if (!last) return null;
  const parts = last[2];
  if (typeof parts === "string") return parts;
  return parts.map((piece) => piece.str).join("\n");
}

/** Le pourcentage lu dans le panneau (« [####------] 43% »). */
function panelPercent(textOfPanel) {
  const found = /(\d+)%/.exec(textOfPanel || "");
  return found ? Number(found[1]) : -1;
}

test("the panel: numbers, bar and speed read right", () => {
  /* Un compteur court : le panneau est étroit. */
  assert.equal(compact(0), "0");
  assert.equal(compact(982), "982");
  assert.equal(compact(4100), "4.1k");
  assert.equal(compact(24000), "24k");
  assert.equal(compact(2300000), "2.3M");

  /* Un pourcentage ne dit « 100 % » que quand c'est fini. */
  assert.equal(percent(0, 49), 0);
  assert.equal(percent(24, 49), 48);
  assert.equal(percent(49, 49), 100);
  assert.equal(percent(48, 49), 97);
  assert.equal(percent(3, 0), 100);

  /* La barre : dix cases, remplies à proportion. */
  assert.equal(bar(0, 10), "[----------]");
  assert.equal(bar(5, 10), "[#####-----]");
  assert.equal(bar(10, 10), "[##########]");
  assert.equal(bar(1, 3), "[###-------]");

  /* L'estimation : les chunks qui restent, à la taille moyenne mesurée. */
  assert.equal(etaSeconds(10, { perSecond: 20000, sessionChunks: 20, sessionBlocks: 100000 }), 3);
  assert.equal(etaSeconds(0, { perSecond: 20000, sessionChunks: 20, sessionBlocks: 100000 }), 0);
  assert.equal(etaSeconds(10, { perSecond: 0, sessionChunks: 0, sessionBlocks: 0 }), 0);

  /* Le rendu complet, avec tout ce qu'il faut comme information. */
  const panel = text({
    phase: "ground",
    done: 240,
    wanted: 1024,
    around: 31,
    chunkPercent: 55,
    perTick: 1200,
    perSecond: 24000,
    sessionChunks: 24,
    sessionBlocks: 135000,
    queue: 25,
    memory: 24,
    keep: 4096,
    position: [312, 14, -88],
    ground: 13,
    biome: "forest",
    world: { size: 1000, courses: 96 },
    nearest: { diameter: 64, distance: 22 },
    players: 2,
    error: "",
  });
  assert.match(panel, /Open World/);
  assert.match(panel, /\[##--------\] 23%/);
  assert.match(panel, /Ground · chunk 55%/);
  /* La barre compte la CARTE ENTIÈRE, et la ligne dit ce qui est déjà là. */
  assert.match(panel, /240 \/ 1,024 chunks · 31 around you/);
  assert.match(panel, /1\.2k blocks\/tick · 24k\/s/);
  assert.match(panel, /Queue 25 · ~\d+s to fill/);
  assert.match(panel, /Session 24 chunks · 135k blocks/);
  assert.match(panel, /Memory 24 \/ 4\.1k chunks/);
  assert.match(panel, /1,000 × 1,000 · 96 courses/);
  assert.match(panel, /312, 14, -88 · forest · nearest 64 wide, 22 away/);
  assert.match(panel, /2 players/);

  /* Sur un parcours : c'est sa taille qui s'affiche, pas celle du voisin. */
  const onCourse = text({ phase: "idle", done: 49, wanted: 49, queue: 0, memory: 49, position: [360, 10, 360], biome: "on a green", world: { size: 1000, courses: 96 }, here: { diameter: 144, green: 30 } });
  assert.match(onCourse, /360, 10, 360 · on a green, 144 wide/);

  /* À l'arrêt : la carte est complète, et la phase le dit. */
  const idle = text({ phase: "idle", done: 1024, wanted: 1024, around: 49, queue: 0, memory: 1024, keep: 4096, position: [20, 10, 20], biome: "plain" });
  assert.match(idle, /\[##########\] 100%/);
  assert.match(idle, /Idle · chunk -/);
  assert.match(idle, /World complete · queue 0/);

  /* Une erreur prend la dernière ligne, et rien d'autre ne la remplace. */
  const broken = render({ phase: "idle", done: 1, wanted: 49, position: [0, 0, 0], error: "Interrupted" });
  assert.equal(broken.lines[broken.lines.length - 1], "Interrupted");
});

test("the panel uses only the style keys Bloxd accepts", () => {
  /* `StyledText` de Bloxd n'accepte que ces clés (`TextStyle`) : tout le reste
   * est refusé par le client — et une seule clé inventée suffit à casser le
   * panneau. C'est ce qui est arrivé avec un `bold: true` : le gras, c'est
   * `fontWeight: "bold"`. */
  const allowed = ["color", "colour", "fontWeight", "fontSize", "fontStyle", "opacity"];
  const panel = render({
    phase: "ground",
    done: 240,
    wanted: 1024,
    around: 31,
    adopted: 12,
    chunkPercent: 55,
    perTick: 1200,
    perSecond: 24000,
    sessionChunks: 24,
    sessionBlocks: 135000,
    queue: 784,
    memory: 240,
    keep: 4096,
    position: [312, 14, -88],
    biome: "forest",
    world: { size: 1000, courses: 96 },
    nearest: { diameter: 64, distance: 22 },
  });
  assert.ok(panel.parts.length >= 8, "the panel is empty: " + panel.parts.length);
  for (const piece of panel.parts) {
    assert.equal(typeof piece.str, "string", "a part without text");
    assert.ok(piece.str.length > 0, "an empty part");
    const style = piece.style || {};
    for (const key of Object.keys(style)) {
      assert.ok(allowed.indexOf(key) >= 0, 'Bloxd refuses the style key "' + key + '"');
    }
    assert.equal(typeof style.color, "string");
    assert.match(String(style.fontSize), /^\d+px$/, "fontSize must be a CSS size: " + style.fontSize);
  }
  /* Le titre est en gras, par `fontWeight`. */
  assert.equal(panel.parts[0].str, "Open World");
  assert.equal(panel.parts[0].style.fontWeight, "bold");
  assert.equal(panel.parts[0].style.fontSize, "23px");
  /* Et la ligne des chunks sautés est là quand il y en a. */
  assert.ok(panel.lines.some((line) => /^12 were already built · skipped$/.test(line)), panel.lines.join(" | "));
});

test("the panel says where the construction is, and keeps moving", () => {
  const world = createOpenWorld();
  world.simulateChunks();
  world.addPlayer("p1", "Alice", [20, 10, 20]);
  world.callbacks.onPlayerJoin("p1");

  /* À l'arrivée, avant même le premier tick : le panneau est là. */
  const first = panelText(world, "p1");
  assert.ok(first, "no panel when the player arrives");
  assert.match(first, /Open World/);
  assert.match(first, /\d+ \/ 1,024 chunks/);
  assert.match(first, /20, 10, 20 · /);
  assert.equal(panelPercent(first), 0, "the view is complete before anything is built: " + first);

  /* Il se rafraîchit souvent, mais pas à chaque tick : cinq fois par seconde
   * (`OPEN.panelEveryTicks`), et seulement si le texte change. */
  const sentBefore = world.state.clientOptions.filter((option) => option[1] === "RightInfoText").length;
  world.tick(80);
  const sent = world.state.clientOptions.filter((option) => option[1] === "RightInfoText").length - sentBefore;
  assert.ok(sent > 5, "the panel never refreshed: " + sent);
  assert.ok(sent <= Math.ceil(80 / OPEN.panelEveryTicks), "the panel spams the client: " + sent);

  /* Le pourcentage monte, et il monte sans mentir. */
  const middle = panelPercent(panelText(world, "p1"));
  assert.ok(middle > 0 && middle < 100, "the panel does not progress: " + panelText(world, "p1"));
  assert.match(panelText(world, "p1"), /Ground|Trees|Waiting for a chunk/);

  /* Les 49 chunks de sa vue sont là bien avant la carte entière : le joueur
   * n'attend jamais la fin du monde pour jouer. */
  world.tick(200);
  const around = panelText(world, "p1");
  assert.match(around, /49 around you/, "the chunks around the player are not all built: " + around);
  assert.ok(panelPercent(around) < 100, "the whole map is already built: " + around);

  /* Le panneau suit le joueur : il annonce sa position et le biome SOUS lui. */
  world.api.setPosition("p1", 20 + 200, 40, 20);
  world.tick(12);
  const moved = panelText(world, "p1");
  assert.match(moved, /220, 40, 20 · /);

  /* Et il disparaît quand le joueur s'en va. */
  world.callbacks.onPlayerLeave("p1");
  assert.equal(panelText(world, "p1"), "");
});

test("the map is exactly the same, whatever order it is built in", () => {
  /* Deux mondes, deux façons de les construire : l'un reste au spawn, l'autre
   * va d'abord se balader au loin. Les chunks ne sortent donc pas dans le même
   * ordre — et pourtant, au même endroit, ce doit être exactement les mêmes
   * blocs. */
  const still = createOpenWorld();
  const roaming = createOpenWorld();
  for (const world of [still, roaming]) {
    world.simulateChunks();
    world.addPlayer("p1", "Alice", [20, 10, 20]);
    world.callbacks.onPlayerJoin("p1");
  }
  still.tick(600);

  roaming.api.setPosition("p1", 20 + 300, 40, 20 + 300);
  roaming.tick(200);
  roaming.api.setPosition("p1", 20, 10, 20);
  roaming.tick(400);

  /* Autour du spawn, tout est construit dans les deux : on compare. */
  let compared = 0;
  for (let x = -100; x <= 140; x += 5) {
    for (let z = -100; z <= 140; z += 5) {
      for (const y of [OPEN.groundY, OPEN.groundY - 2]) {
        const a = still.api.getBlock(x, y, z);
        const b = roaming.api.getBlock(x, y, z);
        assert.notEqual(a, "Unloaded", "a column was never built: " + [x, y, z]);
        assert.equal(a, b, "the two worlds differ at " + [x, y, z] + ": " + a + " / " + b);
        compared++;
      }
    }
  }
  assert.ok(compared > 4000, "nothing was compared: " + compared);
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
