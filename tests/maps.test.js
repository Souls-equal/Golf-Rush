/* Les maps d'un joueur : sauvegarde personnelle, retour à l'arrivée, et
 * reconstruction du terrain quand il n'existe pas dans ce monde. */

import test from "node:test";
import assert from "node:assert/strict";

import { GEN } from "../src/config.js";
import { spotForSeed } from "../src/core/gen.js";
import { createWorld } from "./support/harness.js";

const MAPS_KEY = "golfrush.maps.v1";

function join(world, id, pos) {
  world.addPlayer(id || "p1", "Alice", pos || [0.5, 21, 0.5]);
  world.callbacks.onPlayerJoin(id || "p1");
  world.tick(2);
}

/** Le contenu de la sauvegarde personnelle d'un joueur. */
function archiveOf(world, playerId) {
  const bucket = world.state.playerDb.get(playerId);
  const raw = bucket ? bucket.get(MAPS_KEY) : null;
  return raw ? JSON.parse(raw) : null;
}

test("une map créée est sauvegardée dans la base personnelle de son auteur", () => {
  const world = createWorld();
  world.addFloor(0, 20, 0, 30, 20, "Grass");
  join(world, "p1", [2.5, 21, 2.5]);

  world.callbacks.playerCommand("p1", "/gr new links My course");
  assert.equal(archiveOf(world, "p1"), null, "an empty map must not be archived yet");

  world.buy("p1", "create.tee");
  world.api.setPosition("p1", 10.5, 21, 10.5);
  world.buy("p1", "create.hole");
  world.buy("p1", "create.add", "3");
  world.buy("p1", "create.publish", "Sunset Links");

  const archive = archiveOf(world, "p1");
  assert.ok(Array.isArray(archive), "no personal backup");
  assert.equal(archive.length, 1);
  const saved = archive[0];
  assert.equal(saved.id, "links");
  assert.equal(saved.name, "Sunset Links");
  assert.equal(saved.owner, "db-p1");
  assert.equal(saved.published, true);
  assert.equal(saved.holes.length, 1);
  assert.equal(Array.from(saved.holes[0].tee).join(","), "2,20,2");
  assert.equal(Array.from(saved.holes[0].hole).join(","), "10,20,10");

  /* Un autre joueur a son propre fichier, vide : la sauvegarde est personnelle. */
  join(world, "p2");
  assert.equal(archiveOf(world, "p2"), null);

  /* Supprimer la map la retire aussi de la sauvegarde. */
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  world.buy("p1", "create.remove", "Sunset Links");
  assert.deepEqual(archiveOf(world, "p1"), []);
});

test("à l'arrivée, ses maps reviennent pour tout le monde", () => {
  /* Un premier monde : le joueur y crée et publie une map. */
  const first = createWorld();
  first.addFloor(0, 20, 0, 30, 20, "Grass");
  join(first, "p1", [2.5, 21, 2.5]);
  first.callbacks.playerCommand("p1", "/gr new links My course");
  first.buy("p1", "create.tee");
  first.api.setPosition("p1", 10.5, 21, 10.5);
  first.buy("p1", "create.hole");
  first.buy("p1", "create.add", "3");
  first.buy("p1", "create.publish", "Sunset Links");
  const backup = archiveOf(first, "p1");
  assert.ok(backup && backup.length === 1, "the first world did not save the map");

  /* Un autre monde, où sa map n'existe pas : il rejoint, et elle revient. */
  const world = createWorld();
  world.state.playerDb.set("p1", new Map([[MAPS_KEY, JSON.stringify(backup)]]));
  join(world, "p1");
  assert.match(world.text(), /Your maps are back/);
  assert.match(world.text(), /Sunset Links/);

  /* Pour tout le monde : elle est dans la liste de Play de p2, qui n'a rien
   * construit. */
  join(world, "p2", [4.5, 21, 4.5]);
  world.callbacks.onPlayerToggledShopMenu("p2", true);
  const options = Array.from(world.shopItem("p2", "play.map").userInput.dropdownOptions);
  assert.ok(options.indexOf("Sunset Links") >= 0, "the restored map is not playable by others: " + options.join("|"));
});

test("jouer une map absente du monde la reconstruit depuis son seed", () => {
  /* Le monde d'origine : une vraie zone de 48, un trou, publiée. */
  const first = createWorld();
  first.simulateChunks();
  join(first, "p1");
  first.buy("p1", "create.zone", "48");
  let ticks = 0;
  while (!/Zone ready/.test(first.text()) && ticks < 1200) {
    first.tick(1);
    ticks++;
  }
  assert.match(first.text(), /Zone ready/);
  /* Le seed 1 dit où est la zone : le message ne donne plus la position. */
  const spawn = spotForSeed(1);
  const [cx, , cz] = spawn;

  /* Départ et trou dans la zone, puis publication. */
  function surface(x, z) {
    for (let y = spawn[1] + 4; y > spawn[1] - 12; y--) {
      const name = first.api.getBlock(x, y, z);
      if (name === "Air" || name === "Unloaded" || name === "Pine Grass") continue;
      return y;
    }
    return null;
  }
  const teeY = surface(cx, cz - 15);
  first.api.setPosition("p1", cx + 0.5, teeY + 1.05, cz - 14.5);
  first.buy("p1", "create.tee");
  first.tick(80);
  const holeY = surface(cx, cz + 15);
  first.api.setPosition("p1", cx + 0.5, holeY + 1.05, cz + 15.5);
  first.buy("p1", "create.hole");
  first.tick(300);
  first.buy("p1", "create.add", "3");
  first.buy("p1", "create.publish", "Sunset Links");

  const backup = archiveOf(first, "p1");
  assert.ok(backup && backup.length === 1);
  const saved = backup[0];
  assert.ok(Number(saved.seed) >= 1 && Number(saved.size) === 48, "the map lost its seed");

  /* Le monde du joueur a été redémarré : plus un bloc, mais la même map. */
  const world = createWorld();
  world.state.playerDb.set("p1", new Map([[MAPS_KEY, JSON.stringify(backup)]]));
  join(world, "p1");
  assert.equal(world.state.blocks.size, 0, "the new world should have no zone");

  world.callbacks.onPlayerToggledShopMenu("p1", true);
  world.buy("p1", "play.map", "Sunset Links");
  assert.match(world.text(), /Rebuilding Sunset Links/);

  ticks = 0;
  while (!/Hole 1\/1/.test(world.text()) && ticks < 2000) {
    world.tick(1);
    ticks++;
  }
  assert.match(world.text(), /Hole 1\/1 · par/, "the round never started on the rebuilt map");
  assert.match(world.text(), /Zone ready · Sunset Links/, "the ground was not rebuilt");

  /* Le terrain est là, et le départ aussi : le bloc d'or sous le joueur. */
  const tee = saved.holes[0].tee;
  assert.equal(world.api.getBlock(tee[0], tee[1], tee[2]), GEN.blocks.tee, "no tee block after the rebuild");
  const flat = Array.from(world.state.blocks.values());
  assert.ok(flat.indexOf(GEN.blocks.fairway) >= 0, "no fairway after the rebuild");

  /* Et une deuxième partie ne reconstruit pas : tout est déjà là. On laisse
   * d'abord la forêt finir de pousser, sinon ses blocs compteraient. */
  for (let i = 0; i < 800 && !/forest: \d+ planted/.test(world.text()); i++) world.tick(1);
  world.callbacks.playerCommand("p1", "/gr stop");
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  const before = world.state.rectCalls;
  world.buy("p1", "play.map", "Sunset Links");
  world.tick(20);
  assert.equal(world.state.rectCalls, before, "the map was rebuilt a second time");
  assert.match(world.text(), /Hole 1\/1/);
});
