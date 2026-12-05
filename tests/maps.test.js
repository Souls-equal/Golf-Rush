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

/** La première surface solide d'une colonne, vue du dessus. */
function surfaceOf(world, spot, x, z) {
  for (let y = spot[1] + 4; y > spot[1] - 12; y--) {
    const name = world.api.getBlock(x, y, z);
    if (name === "Air" || name === "Unloaded" || name === GEN.blocks.vegetation) continue;
    return y;
  }
  return null;
}

/** La fiche d'une map dans la base du LOBBY (là où l'emplacement est noté). */
function lobbyCourse(world, id) {
  const raw = world.state.lobbyDb.get("golfrush.courses.v1");
  const list = raw ? JSON.parse(raw) : [];
  for (let i = 0; i < list.length; i++) {
    if (list[i].id === id) return list[i];
  }
  return null;
}

/** Le contenu de la sauvegarde personnelle d'un joueur. */
function archiveOf(world, playerId) {
  const bucket = world.state.playerDb.get(playerId);
  const raw = bucket ? bucket.get(MAPS_KEY) : null;
  return raw ? JSON.parse(raw) : null;
}

test("une map créée est sauvegardée dans la base personnelle de son auteur", () => {
  const world = createWorld();
  world.addFloor(0, 20, 0, 30, 20, "Grass Block");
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
  first.addFloor(0, 20, 0, 30, 20, "Grass Block");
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
      if (name === "Air" || name === "Unloaded" || name === GEN.blocks.vegetation) continue;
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
  assert.ok(Array.isArray(saved.spot), "the map did not record where it was built");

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
  /* Le sol reconstruit ne s'annonce plus (« Zone ready » servait à demander de
   * marquer un départ) : c'est le départ du trou qui le prouve, juste en
   * dessous. */
  assert.match(world.text(), /Hole 1\/1 · par/, "the round never started on the rebuilt map");

  /* Le terrain est là, et le départ aussi : le bloc d'or sous le joueur.
   *
   * Ce lobby n'avait jamais construit cette map : il lui a donné un endroit à
   * lui, et les trous ont suivi du même décalage (voir `store.placeInLobby`).
   * Le décalage est noté dans SA base, donc retrouvé tel quel ensuite. */
  const here = lobbyCourse(world, saved.id);
  assert.ok(here && Array.isArray(here.spot), "the lobby did not remember where it built the map");
  const delta = [here.spot[0] - saved.spot[0], here.spot[1] - saved.spot[1], here.spot[2] - saved.spot[2]];
  const tee = [saved.holes[0].tee[0] + delta[0], saved.holes[0].tee[1] + delta[1], saved.holes[0].tee[2] + delta[2]];
  assert.equal(
    Array.from(here.holes[0].tee).join(","),
    tee.join(","),
    "the lobby copy of the map is not the archive translated to this lobby",
  );
  assert.equal(world.api.getBlock(tee[0], tee[1], tee[2]), GEN.blocks.tee, "no tee block after the rebuild");
  /* Et il n'a pas suivi le seed : une map posée par un autre lobby arrive
   * ailleurs, sinon tous les lobbies auraient la même forêt au même endroit. */
  assert.notEqual(here.spot.join(","), saved.spot.join(","), "the map did not move to a new spot");
  const flat = Array.from(world.state.blocks.values());
  assert.ok(flat.indexOf(GEN.blocks.rough) >= 0, "no fairway after the rebuild");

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

test("un lobby qui redémarre retrouve l'emplacement et ne refait pas son sol", () => {
  /* Le monde d'origine : une zone de 48, un trou, la map publiée. */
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

  const plan = spotForSeed(1);
  const teeY = surfaceOf(first, plan, plan[0], plan[2] - 15);
  first.api.setPosition("p1", plan[0] + 0.5, teeY + 1.05, plan[2] - 14.5);
  first.buy("p1", "create.tee");
  first.tick(80);
  const holeY = surfaceOf(first, plan, plan[0], plan[2] + 15);
  first.api.setPosition("p1", plan[0] + 0.5, holeY + 1.05, plan[2] + 15.5);
  first.buy("p1", "create.hole");
  first.tick(300);
  first.buy("p1", "create.publish", "Sunset Links");

  const known = JSON.parse(first.state.lobbyDb.get("golfrush.courses.v1"));
  let saved = null;
  for (let i = 0; i < known.length; i++) if (known[i].name === "Sunset Links") saved = known[i];
  assert.ok(saved, "the map is not in the lobby table");
  assert.ok(Array.isArray(saved.spot), "the lobby did not save where it built the map");
  assert.equal(saved.spot.join(","), plan.join(","), "the spot is not the centre of the zone");

  /* Le même lobby, plus tard : ses collines sont dans le monde, sa base aussi.
   * Rien à re-générer — mais le monde, lui, ne se souvient de rien. */
  const world = createWorld();
  world.state.blocks = new Map(first.state.blocks);
  world.state.lobbyDb.set("golfrush.courses.v1", JSON.stringify(known));

  join(world, "p2");
  world.callbacks.onPlayerToggledShopMenu("p2", true);
  world.buy("p2", "play.map", "Sunset Links");
  ticks = 0;
  while (!/Hole 1\/1/.test(world.text()) && ticks < 2000) {
    world.tick(1);
    ticks++;
  }
  assert.match(world.text(), /Hole 1\/1 · par/, "the round never started");
  assert.doesNotMatch(world.text(), /Zone ready/, "the ground was generated again instead of being found");
  assert.equal(
    world.api.getBlock(saved.holes[0].tee[0], saved.holes[0].tee[1], saved.holes[0].tee[2]),
    GEN.blocks.tee,
    "the tee is not where the lobby remembered it",
  );
});

test("un lobby oublie les maps qu'il a vues il y a le plus longtemps", () => {
  /* Un monde où deux joueurs construisent chacun leur map. */
  const first = createWorld();
  first.addFloor(0, 20, 0, 40, 20, "Grass Block");
  for (const id of ["p1", "p2"]) {
    join(first, id, [2.5, 21, 2.5]);
    first.callbacks.playerCommand(id, "/gr new " + id + "-links My course");
    first.buy(id, "create.tee");
    first.api.setPosition(id, 10.5, 21, 10.5);
    first.buy(id, "create.hole");
    first.buy(id, "create.publish", "Map " + id);
  }
  const archive1 = archiveOf(first, "p1");
  const archive2 = archiveOf(first, "p2");
  assert.ok(archive1 && archive1.length === 1 && archive2 && archive2.length === 1);

  /* Un lobby qui ne garde qu'une map attrapée au passage : la première arrive,
   * la seconde prend sa place. */
  const world = createWorld();
  world.addFloor(0, 20, 0, 40, 20, "Grass Block");
  world.state.lobbyDb.set("golfrush.tuning.v1", JSON.stringify({ maxLobbyMaps: 1 }));
  world.state.playerDb.set("p1", new Map([[MAPS_KEY, JSON.stringify(archive1)]]));
  join(world, "p1");
  assert.match(world.text(), /Your maps are back/);

  world.state.playerDb.set("p2", new Map([[MAPS_KEY, JSON.stringify(archive2)]]));
  join(world, "p2");

  const list = JSON.parse(world.state.lobbyDb.get("golfrush.courses.v1"));
  /* Seules les maps ATTRAPÉES comptent : celles `config.js` et celles créées
   * sur place ne partent jamais. */
  const names = list
    .filter(function (entry) {
      return entry.imported;
    })
    .map(function (entry) {
      return entry.name;
    });
  assert.equal(names.length, 1, "the lobby kept more maps than it may: " + names.join("|"));
  assert.equal(names[0], "Map p2", "the lobby forgot the map it saw last, not the oldest one");

  /* Les maps qu'il a attrapées ne sont pas dans `Play` pour autant si leur
   * auteur republie... elles le sont, mais l'ancienne a bien disparu. */
  join(world, "p3", [4.5, 21, 4.5]);
  world.callbacks.onPlayerToggledShopMenu("p3", true);
  const options = Array.from(world.shopItem("p3", "play.map").userInput.dropdownOptions);
  assert.equal(options.indexOf("Map p1"), -1, "the forgotten map is still playable");
  assert.ok(options.indexOf("Map p2") >= 0, "the kept map is not playable: " + options.join("|"));

  /* Une map que le lobby a oubliée est toujours à son auteur : le prochain
   * enregistrement de p1 ne doit pas l'effacer de sa sauvegarde personnelle. */
  join(world, "p1");
  world.callbacks.playerCommand("p1", "/gr new p1-again My other course");
  world.buy("p1", "create.tee");
  world.api.setPosition("p1", 10.5, 21, 10.5);
  world.buy("p1", "create.hole");
  world.buy("p1", "create.publish", "Map p1 again");
  const kept2 = archiveOf(world, "p1").map(function (entry) {
    return entry.name;
  });
  assert.ok(kept2.indexOf("Map p1") >= 0, "the forgotten map was erased from its author's backup: " + kept2.join("|"));
  assert.ok(kept2.indexOf("Map p1 again") >= 0, "the new map is not saved: " + kept2.join("|"));
});
