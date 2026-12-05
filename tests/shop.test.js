/*
 * Le Shop, de bout en bout.
 *
 * Tout ce que le joueur peut faire passe par un article de shop : ces tests
 * cliquent les articles comme le ferait un joueur, et vérifient l'effet dans le
 * monde — un trou qui démarre, une map qui se construit en marchant, une zone
 * générée qui n'écrit QUE dans des chunks chargés, un réglage qui change.
 *
 * Aucune commande n'est utilisée : si elle disparaissait demain, ces tests
 * passeraient encore.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { createWorld } from "./support/harness.js";
import { GEN, MESSAGES } from "../src/config.js";
import { cellAt, discCells, layoutForPlan, planForSeed, routeCells, spotForSeed, treesInPlan } from "../src/core/gen.js";
import * as marks from "../src/game/marks.js";

/* Les noms d'images autorisés : des BLOCS et des ITEMS de Bloxd uniquement,
 * recopiés de `Bloxdy/code-api/BLOCK_NAMES.txt` et `ITEM_NAMES.txt`. Une seule
 * famille d'images dans tout le Shop — jamais d'icône Font Awesome (`fa-…`),
 * jamais d'icône d'effet (`Damage`, `Speed`, …) : la grille doit rester
 * cohérente. Ce test attrape une faute de frappe, qui donnerait une case vide
 * dans le Shop et nulle part ailleurs. */
const VALID_IMAGES = [
  "White Wool",
  "Grass Block",
  "Grass",
  "Bedrock",
  "Overgrown Grass Block",
  "Overgrown Jungle Grass Block",
  "Iron Hoe",
  "Iron Hammer",
  "Iron Spade",
  "Wrench",
  "Homing Beacon",
  "Compass",
  "Book",
  "Stick",
  "Snowball",
  "Snowdash",
  "Block of Gold",
  "Finish Block",
];

/** Le bloc solide le plus haut d'une colonne (la végétation ne compte pas). */
/* Ce qui pousse n'est pas le sol : ni la végétation, ni les arbres. */
const PLANTS = new Set([GEN.blocks.vegetation]);
for (const kind of GEN.trees.species) {
  PLANTS.add(kind.log);
  PLANTS.add(kind.leaves);
}

function topAt(world, x, z, top) {
  for (let y = top; y >= top - 14; y--) {
    const name = world.api.getBlock(x, y, z);
    /* « Unloaded » n'est pas un bloc : un chunk qu'on n'a pas touché ne dit
     * rien de la hauteur du terrain. */
    if (name === "Air" || name === "Unloaded" || PLANTS.has(name)) continue;
    return y;
  }
  return null;
}

/** La hauteur de surface de chaque colonne d'un carré, pour comparer avant /
 * après une marque : le relief ne doit pas bouger d'un seul bloc. */
function heights(world, x0, z0, radius, top) {
  const out = new Map();
  for (let x = x0 - radius; x <= x0 + radius; x++) {
    for (let z = z0 - radius; z <= z0 + radius; z++) {
      const y = topAt(world, x, z, top);
      if (y !== null) out.set(x + "," + z, y);
    }
  }
  return out;
}

function join(world, id, pos) {
  world.addPlayer(id || "p1", "Alice", pos || [0.5, 21, 0.5]);
  world.callbacks.onPlayerJoin(id || "p1");
  world.tick(2);
}

test("the shop has three categories, one Play button and free buttons", () => {
  const world = createWorld();
  world.tick(1);

  /* Play + Create + Race, et rien d'autre : le Clubhouse et le Tuning sont
   * partis. Race est arrivée avec la course entre joueurs. */
  const categories = Array.from(world.state.categories.keys()).sort();
  assert.equal(categories.join(","), "golf.create,golf.play,golf.race");
  assert.equal(world.state.categories.get("golf.race").customTitle, "Race");
  assert.equal(world.state.categories.get("golf.create").description, "You can build your own courses here.");
  for (const key of categories) assert.ok(world.state.categories.get(key).customTitle, "no title for " + key);

  /* Plus UN SEUL trou écrit à la main : le bouton Play génère sa map. */
  const holes = Array.from(world.state.shop.values()).filter((entry) => entry.key.indexOf("play.hole.") === 0);
  assert.equal(holes.length, 0, "the hand-built holes are still in the shop");
  /* Les deux boutons fixes, toujours les mêmes, toujours en haut. */
  const play = world.state.shop.get("golf.play/play.generated");
  assert.ok(play, "no Quick Create button");
  assert.equal(play.customTitle, "Quick Create");
  assert.equal(play.description, "Play in a generated map, may take some time to generate.");
  assert.equal(play.image, "Snowdash");
  const practice = world.state.shop.get("golf.play/play.practice");
  assert.equal(practice.customTitle, "Practice");
  assert.equal(practice.description, "Spawn a ball here, practice with it");
  assert.equal(practice.image, "Grass Block");
  assert.ok(play.sortPriority > practice.sortPriority, "Quick Create comes first");

  /* Aucun article n'a de prix : ce sont des boutons, rien n'est débité. */
  for (const entry of world.state.shop.values()) {
    assert.equal(entry.cost, undefined, "priced item: " + entry.key);
  }

  const zone = world.state.shop.get("golf.create/create.zone");
  assert.ok(zone, "no zone generator button");
  assert.equal(zone.userInput.type, "dropdown");
  assert.equal(Array.from(zone.userInput.dropdownOptions).join(","), "48,64,96,128,192,256");

  assert.equal(world.state.shop.get("golf.play/play.main"), undefined, "the hand-built course is still there");
  /* Plus de liste déroulante unique : une case PAR map, écrite pour chaque
   * joueur (`play.map.<id>`), avec son menu « seul / compétition ». */
  assert.equal(world.state.shop.get("golf.play/play.map"), undefined, "the old map dropdown is still there");
  assert.equal(world.state.shop.get("golf.play/race.join"), undefined, "the old Race gate button is still there");

  /* Les six items de sabotage (cachés hors compétition) restent seuls dans
   * leur catégorie. */
  const sabotage = Array.from(world.state.shop.values()).filter((entry) => entry.categoryKey === "golf.race");
  assert.equal(sabotage.length, 6, "expected six sabotage items, got " + sabotage.length);
  for (const entry of sabotage) {
    assert.equal(entry.hidden, true, "a sabotage item is visible out of a race: " + entry.key);
    assert.equal(entry.cost, undefined, "priced item: " + entry.key);
  }

  /* Le seed est le PREMIER bouton de Create, puis Generate ; plus de bouton
   * d'info (« Editing … ») ni de « New map ». */
  const create = Array.from(world.state.shop.values())
    .filter((entry) => entry.categoryKey === "golf.create" && !entry.hidden)
    .sort((a, b) => b.sortPriority - a.sortPriority);
  assert.equal(create[0].key, "create.seed");
  assert.equal(create[1].key, "create.zone");
  assert.equal(world.state.shop.get("golf.create/create.draft"), undefined);
  assert.equal(world.state.shop.get("golf.create/create.new"), undefined);
  assert.equal(world.state.shop.get("golf.create/create.seed").description, "The map number.");
  assert.equal(world.state.shop.get("golf.create/create.seed").userInput.type, "number");
  assert.match(world.state.shop.get("golf.create/create.zone").description, /teleported into a zone of the chosen size/);
  assert.equal(world.state.shop.get("golf.create/create.tee").description, "Select the tee spot.");
  assert.equal(world.state.shop.get("golf.create/create.hole").description, "Select the hole spot.");
  /* Le par ne se tape plus : le trou se pose en marquant, et son par vient de
   * la manche de validation. Plus de bouton « Add the hole ». */
  assert.equal(world.state.shop.get("golf.create/create.add"), undefined, "Add the hole is still in the shop");

  /* Les catégories sont décrites, pas vides. */
  for (const key of categories) assert.ok(world.state.categories.get(key).description, "no description for " + key);
});

test("every shop image is a real block or item name", () => {
  const world = createWorld();
  world.addFloor(0, 20, 0, 30, 20, "Grass Block");
  join(world);
  /* Un article par joueur existe aussi : les deux familles sont vérifiées. */
  world.callbacks.onPlayerToggledShopMenu("p1", true);

  const items = Array.from(world.state.shop.values());
  for (const own of world.state.playerShop.values()) items.push(...Array.from(own.values()));
  assert.ok(items.length > 20, "not enough items to check");

  const seen = new Set();
  for (const entry of items) {
    assert.equal(typeof entry.image, "string", "no image on " + entry.key);
    assert.ok(entry.image.indexOf("fa-") !== 0, "Font Awesome icon on " + entry.key + ": " + entry.image);
    assert.ok(VALID_IMAGES.indexOf(entry.image) >= 0, "unknown image on " + entry.key + ": " + entry.image);
    if (!entry.hidden) seen.add(entry.image);
  }
  /* Assez de variété pour que la grille se lise. */
  assert.ok(seen.size >= 8, "only " + seen.size + " different images");
});

test("Play generates a whole map and starts the round on it", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass Block");
  join(world);
  world.simulateChunks();

  assert.equal(world.ballOf("p1"), null);
  world.buy("p1", "play.generated");
  /* Le terrain fait 256 × 256 : il se construit par paquets, quelques milliers
   * de ticks. On attend la manche, pas un nombre de ticks. */
  for (let i = 0; i < 6000 && !/Hole 1\/\d/.test(world.text()); i++) world.tick(1);
  world.tick(5);
  assert.match(world.text(), /Hole 1\/\d/);
  assert.ok(world.ballOf("p1"), "the generated map did not spawn a ball");

  /* La map générée : trois trous, un seed, un nom, et le genre qui va avec. */
  const saved = () => world.lobbyJson().filter((entry) => entry.kind === "generated");
  const first = saved();
  assert.equal(first.length, 1, "expected exactly one generated map");
  assert.equal(first[0].name, "Course 1", "the first generated map is Course 1");
  assert.equal(first[0].holes.length, 3, "the generated map must have three holes");
  assert.ok(first[0].seed >= 1);
  assert.equal(first[0].size, 256, "the generated map is 256 × 256");

  /* Elle est à son auteur : la sauvegarde du joueur la porte, trous compris.
   * C'est ce qui la ramène sur le serveur où il revient. */
  const mine = JSON.parse(world.api.getPlayerDbValue("p1", "golfrush.maps.v1") || "[]");
  assert.equal(mine.filter((entry) => entry.id === first[0].id).length, 1, "the map was not saved with its author");
  assert.equal(mine.find((entry) => entry.id === first[0].id).holes.length, 3, "the saved map has no holes");

  /* Le bouton « Leave » n'apparaît qu'en partie, et il arrête le chrono. */
  assert.equal(world.shopItem("p1", "play.stop").hidden, undefined);
  world.buy("p1", "play.stop");
  assert.match(world.text(), /Round left/);
  assert.equal(world.ballOf("p1"), null);
  assert.equal(world.shopItem("p1", "play.stop").hidden, true);

  /* Un deuxième clic : une map de PLUS. La première reste, trous et seed
   * compris — c'est ce qui permet de la rejouer. */
  const before = world.text().length;
  world.buy("p1", "play.generated");
  for (let i = 0; i < 6000 && !/Hole 1\/\d/.test(world.text().slice(before)); i++) world.tick(1);
  world.tick(5);
  const after = saved();
  assert.equal(after.length, 2, "two clicks, two maps");
  assert.deepEqual(after.map((entry) => entry.name).sort(), ["Course 1", "Course 2"], "maps are named Course 1, Course 2");
  const again = after.find((entry) => entry.name === "Course 2");
  assert.notEqual(again.seed, first[0].seed, "Play must deal a new map each time");
  assert.equal(again.holes.length, 3, "the second map has its three holes too");
  const kept = after.find((entry) => entry.name === "Course 1");
  assert.equal(kept.holes.length, 3, "the first map was emptied by the second click");
  assert.equal(kept.seed, first[0].seed, "the first map lost its seed");

  /* Deux maps, c'est déjà ~900 caractères : la liste ne tient plus dans une
   * seule écriture de base. Bloxd refuse un argument trop long
   * (`InternalError: Argument too large`) — une erreur qui ne se rattrape pas,
   * qui tue le tick du clic. Elle part donc en morceaux (`clé#1`, `clé#2`…)
   * derrière un en-tête `chunks:<n>`, et aucun appel ne dépasse 800
   * caractères (le harnais lève au-delà de 2 000, comme le moteur). */
  assert.ok(world.state.maxDbArg <= 800, "une écriture de base de " + world.state.maxDbArg + " caractères");
  assert.match(String(world.state.lobbyDb.get("golfrush.courses.v1")), /^chunks:\d+$/, "the map list is not split in pieces");

  /* Et elle revient entière — les morceaux se recollent — dans un monde neuf
   * où seuls les blocs et la base sont repris. */
  const fresh = createWorld();
  for (const [dbKey, value] of world.state.lobbyDb) fresh.state.lobbyDb.set(dbKey, value);
  fresh.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
  fresh.callbacks.onPlayerJoin("p1");
  fresh.tick(3);
  assert.deepEqual(
    fresh.lobbyJson().filter((entry) => entry.kind === "generated").map((entry) => entry.name).sort(),
    ["Course 1", "Course 2"],
    "the map list did not survive the trip",
  );
});

test("Play takes the player to the site on the click, and the ground is built after it", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass Block");
  join(world);
  world.simulateChunks();
  world.callbacks.onPlayerToggledShopMenu("p1", true);

  const saved = () => world.lobbyJson().filter((entry) => entry.kind === "generated");

  /* Le clic répond tout de suite (« InternalError: interrupted », sinon), et
   * la map existe déjà dans le lobby — mais sans trou : le tracé, lui, attend
   * le tick suivant. */
  world.buy("p1", "play.generated");
  assert.match(world.text(), /Course 1 · cutting the ground/);
  const posted = saved();
  assert.equal(posted.length, 1, "the map is not in the lobby");
  assert.equal(posted[0].holes.length, 0, "the whole layout was built inside the click");

  /* Et le joueur est EMMENÉ sur place, debout sur une plaque temporaire au
   * milieu de la zone : il voit sa map se construire. */
  world.tick(3);
  const course = posted[0];
  const plan = planForSeed(course.seed, course.size, course.spot);
  const pos = world.api.getPosition("p1");
  assert.equal(Math.floor(pos[0]), plan.centre[0], "the player was not taken to the site");
  assert.equal(Math.floor(pos[2]), plan.centre[2], "the player was not taken to the site");
  assert.equal(world.api.getBlock(plan.centre[0], Math.floor(pos[1]) - 1, plan.centre[2]), GEN.blocks.rough, "there is no temporary block under the player");

  /* Le terrain démarre tout de suite — le joueur voit sa map sortir de terre —
   * et le parcours se calcule à côté, par petits pas (`layoutSteps`), pas dans
   * le clic. */
  world.tick(10);
  assert.ok(world.state.rectCalls > 0, "the ground did not start right after the click");

  /* Un second clic pendant la construction ne relance rien : une seule map se
   * génère à la fois. */
  world.buy("p1", "play.generated");
  assert.match(world.text(), /Your map is being built/);
  world.tick(3);
  assert.equal(saved().length, 1, "a second build was started");

  /* La manche démarre ensuite, sur le départ du trou 1 : le joueur y est
   * téléporté pour de bon. */
  for (let i = 0; i < 6000 && !/Hole 1\/\d/.test(world.text()); i++) world.tick(1);
  assert.match(world.text(), /Hole 1\/\d/);
  assert.equal(saved().length, 1, "two clicks must leave one map");
  assert.equal(saved()[0].holes.length, 3, "the map has no holes");
  const tee = saved()[0].holes[0].tee;
  const at = world.api.getPosition("p1");
  assert.equal(Math.floor(at[0]), tee[0], "the round did not take the player to the tee");
  assert.equal(Math.floor(at[2]), tee[2], "the round did not take the player to the tee");
  /* Chaque trou garde le SECTEUR de son tracé : c'est ce qui permet à la
   * peinture de retrouver la route du plan au lieu d'en recalculer une autre. */
  for (const hole of saved()[0].holes) {
    assert.equal(typeof hole.angle0, "number", "the hole lost its sector");
    assert.equal(typeof hole.angle1, "number", "the hole lost its sector");
  }
});

test("deux trous d'une map générée ne peignent JAMAIS la même colonne", () => {
  /* La règle du parcours : trois trous, trois routes, pas un bloc en commun.
   *
   * Elle se joue en DEUX temps, et le second est celui qui a lâché : le plan
   * trace des routes qui ne se croisent pas (`layoutForPlan`), et la peinture
   * doit REPRENDRE ces routes-là (`routeForHole`, via le plan ET ses trous).
   * Quand `holeOperations` oubliait de passer les trous, `linkOperations` ne
   * retrouvait plus le plan et retombait sur un tracé tiré du seed : chaque
   * trou partait de son départ à son green en coupant ce qu'il trouvait — les
   * chemins se croisaient sur la map, alors que le plan, lui, était propre.
   *
   * On peint donc la map trou par trou, exactement comme `rebuild`, et on
   * compare les colonnes peintes : tabliers, fairway, greens, bunkers. */
  for (const seed of [1, 2, 4, 11]) {
    const plan = planForSeed(seed, 256);
    const layout = layoutForPlan(plan);
    const holes = layout.map((hole) => ({
      tee: hole.tee,
      hole: hole.hole,
      par: hole.par,
      angle0: hole.angle0,
      angle1: hole.angle1,
    }));
    assert.equal(holes.length, 3, "seed " + seed + ": trois trous");

    const painted = holes.map((hole) => {
      const ops = marks.holeOperations(seed, hole.tee, hole.hole, "normal-line", {
        size: 256,
        generated: true,
        plan: plan,
        holes: holes,
      });
      const grid = new Map();
      for (const op of ops) {
        if (op.kind === "marker") continue;
        const cells =
          op.kind === "cells" ? op.cells : op.kind === "bunker" ? op.cells : op.kind === "disc" ? discCells(op.x, op.z, op.radius, op.wobble, op.seed) : null;
        if (!cells) continue;
        for (const cell of cells) grid.set(cell[0] + "," + cell[1], op.kind + ":" + op.block);
      }
      return grid;
    });

    /* Et la bande peinte est CELLE DU PLAN, pas un tracé recalculé : la même
     * liste de colonnes, au bloc près. C'est le maillon qui manquait — le plan
     * et les trous doivent descendre ensemble jusqu'à `linkOperations`. */
    const width = Math.max(1, Math.round(Number(GEN.course.halfWidth) || 4));
    holes.forEach((hole, index) => {
      const ops = marks.holeOperations(seed, hole.tee, hole.hole, "normal-line", {
        size: 256,
        generated: true,
        plan: plan,
        holes: holes,
      });
      const band = ops.find((op) => op.kind === "cells");
      assert.ok(band, "seed " + seed + "/" + index + ": aucune bande peinte");
      const key = (cell) => cell[0] + "," + cell[1];
      const expected = new Set(routeCells(layout[index].route, width).map(key));
      expected.delete(key([Math.floor(hole.tee[0]), Math.floor(hole.tee[2])]));
      const paintedKeys = new Set(band.cells.map(key));
      assert.equal(paintedKeys.size, expected.size, "seed " + seed + "/" + index + ": la bande peinte n'a pas la longueur du plan");
      for (const cell of expected) {
        assert.ok(paintedKeys.has(cell), "seed " + seed + "/" + index + ": colonne du plan non peinte en " + cell);
      }
    });

    for (let i = 0; i < painted.length; i++) {
      for (let j = i + 1; j < painted.length; j++) {
        const shared = [];
        for (const key of painted[i].keys()) {
          if (painted[j].has(key)) shared.push(key);
        }
        assert.equal(
          shared.length,
          0,
          "seed " + seed + ": les trous " + i + " et " + j + " peignent les mêmes colonnes (" + shared.slice(0, 3).join(" / ") + ")",
        );
      }
    }
  }
});

test("a generated map has its lakes of sand, and its bunkers around the greens", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass Block");
  join(world);
  world.simulateChunks();

  /* Le seed 2 porte un lac : c'est le seed qui décide, pas nous. */
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  world.buy("p1", "create.seed", "2");
  world.buy("p1", "play.generated");
  for (let i = 0; i < 8000 && !/Hole 1\/\d/.test(world.text()); i++) world.tick(1);
  /* L'herbe des trous passe après le sol, la forêt après l'herbe. */
  world.tick(400);

  const saved = world.lobbyJson().filter((entry) => entry.kind === "generated");
  assert.equal(saved.length, 1);
  const course = saved[0];
  const plan = planForSeed(course.seed, course.size, course.spot);
  assert.equal(plan.lakes.length, 1, "the seed 2 map must have a lake");

  const block = (x, y, z) => world.api.getBlock(x, y, z);
  /* Sous TOUS les blocs d'eau : du sable. */
  const lake = plan.lakes[0];
  let cells = 0;
  for (let x = lake.x - lake.radius; x <= lake.x + lake.radius; x++) {
    for (let z = lake.z - lake.radius; z <= lake.z + lake.radius; z++) {
      const cell = cellAt(plan, x, z);
      if (!cell.water) continue;
      cells++;
      assert.equal(block(x, cell.y, z), GEN.blocks.sand, "no sand under the water at " + x + "," + z);
      for (let y = cell.y + 1; y <= cell.water; y++) {
        assert.equal(block(x, y, z), "Water", "missing water at " + x + "," + y + "," + z);
      }
    }
  }
  assert.ok(cells > 100, "the lake is empty: " + cells + " columns of water");

  /* Les bunkers : du sable au ras de l'herbe, autour du green. */
  const hole = course.holes[0];
  let sand = 0;
  let isolated = 0;
  for (let x = hole.hole[0] - 18; x <= hole.hole[0] + 18; x++) {
    for (let z = hole.hole[2] - 18; z <= hole.hole[2] + 18; z++) {
      /* Le SOL, pas les plantes : une touffe ou un feuillage de maple au-dessus
       * d'une case n'est pas un accident de terrain (et un arbre a le droit de
       * penché au-dessus d'un bunker). */
      const plants = ["Air", GEN.blocks.vegetation, "Maple Leaves", "Maple Log"];
      let top = null;
      for (let y = hole.hole[1] + 3; y >= hole.hole[1] - 5; y--) {
        const block = world.api.getBlock(x, y, z);
        if (block && plants.indexOf(block) < 0) {
          top = { y: y, block: block };
          break;
        }
      }
      if (!top || top.block !== GEN.blocks.sand) continue;
      sand++;
      let neighbours = 0;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        let side = null;
        for (let y = top.y + 3; y >= top.y - 4; y--) {
          const block = world.api.getBlock(x + dx, y, z + dz);
          if (block && plants.indexOf(block) < 0) {
            side = { y: y, block: block };
            break;
          }
        }
        /* Le sable touche l'herbe : jamais de vide. D'un bloc de sable à l'autre
         * (ou à l'herbe) l'écart suit le terrain — un cran, plus le tapis du
         * fairway qui est posé un bloc au-dessus —, jamais un trou de deux
         * blocs creusé par la peinture : c'était ça, le vide au bord des
         * bunkers. */
        assert.ok(side, "a void next to the sand at " + x + "," + z);
        const limit = side.block === GEN.blocks.sand ? 1 : 2;
        assert.ok(Math.abs(side.y - top.y) <= limit, "a hole next to the sand at " + x + "," + z);
        if (side.block === GEN.blocks.sand) neighbours++;
      }
      if (!neighbours) isolated++;
    }
  }
  assert.ok(sand >= 4, "no bunker around the green: " + sand);
  assert.equal(isolated, 0, "sand laid in isolated cells");

  /* Les marques du parcours sont là : le départ en or, le trou en Finish. */
  assert.equal(block(hole.tee[0], hole.tee[1], hole.tee[2]), GEN.blocks.tee);
  assert.equal(block(hole.hole[0], hole.hole[1], hole.hole[2]), GEN.blocks.finish);
});

test("practice from the shop writes no block and drops a real ball", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass Block");
  join(world);
  const before = JSON.stringify(Array.from(world.state.blocks.entries()));

  world.buy("p1", "play.practice");
  world.tick(10);

  assert.equal(JSON.stringify(Array.from(world.state.blocks.entries())), before, "practice must not touch the world");
  assert.ok(world.ballOf("p1"), "practice did not spawn a ball");
  assert.match(world.text(), /Practice mode/);
});

test("a map built by walking with the shop buttons shows up in Play", () => {
  const world = createWorld();
  world.addFloor(0, 20, 0, 30, 20, "Grass Block");
  join(world, "p1", [2.5, 21, 2.5]);

  /* Plus de bouton « New map » : une map se crée en générant sa zone. Ici on
   * la crée par la console du propriétaire, ce qui teste la même fonction. */
  world.callbacks.playerCommand("p1", "/gr new links");
  assert.match(world.text(), /Map links created/);

  world.buy("p1", "create.tee");
  assert.match(world.text(), /Tee marked\./);
  world.api.setPosition("p1", 10.5, 21, 20.5);
  world.buy("p1", "create.hole");
  assert.match(world.text(), /Hole 1 added\./);

  /* La case de la map est là à l'ouverture du Shop, avec son menu « seul ou
   * compétition ». */
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  const mapCase = world.courseCase("p1", "links");
  assert.ok(mapCase, "no case for the map");
  assert.equal(Array.from(mapCase.userInput.dropdownOptions).join(","), "Play alone,Start a competition");

  world.playMap("p1", "links");
  world.tick(5);
  assert.match(world.text(), /Hole 1\/1/);
  assert.ok(world.ballOf("p1"));
});

test("une map jouée SEUL disparaît du Shop des autres — et personne n'y entre", () => {
  const world = createWorld();
  world.addFloor(-20, 40, -20, 40, 20, "Grass Block");
  join(world, "p1", [2.5, 21, 2.5]);
  join(world, "p2", [4.5, 21, 4.5]);

  world.callbacks.playerCommand("p1", "/gr new links My course");
  world.buy("p1", "create.tee");
  world.api.setPosition("p1", 10.5, 21, 10.5);
  world.buy("p1", "create.hole");
  world.tick(10);

  /* La case est là pour tout le monde, avec ses deux choix. */
  world.callbacks.onPlayerToggledShopMenu("p2", true);
  assert.ok(world.courseCase("p2", "My course"), "p2 should see the map");
  assert.equal(world.courseCase("p2", "My course").buyButtonText, "Play");

  /* p1 la joue SEUL (le choix par défaut du menu déroulant). */
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  world.playMap("p1", "My course");
  world.tick(5);
  assert.match(world.text(), /Hole 1\/1/, "the map did not start");

  /* La case disparaît du Shop des autres : il y est seul, comme demandé. */
  world.callbacks.onPlayerToggledShopMenu("p2", true);
  assert.equal(world.courseCase("p2", "My course"), null, "the case is still there for others");
  /* Et le chemin détourné est fermé aussi (une case cachée, cliquée). */
  world.buy("p2", "play.map.links");
  world.tick(3);
  assert.match(world.shopText(), /Someone is playing that map alone/, "another player walked into a solo map");
  const balls = Array.from(world.state.mobs.values()).filter((mob) => mob.type === "NPC");
  assert.equal(balls.length, 1, "p2 got a ball on someone else's solo map");

  /* Le joueur seul, lui, voit sa case et son état. */
  assert.match(world.courseCase("p1", "My course").description, /alone/);

  /* Il sort de la manche : la case revient pour les autres. */
  world.buy("p1", "play.stop");
  world.tick(3);
  assert.ok(world.courseCase("p2", "My course"), "the case did not come back");
});

test("every player builds their own map, and only their own", () => {
  const world = createWorld();
  /* p2 est le propriétaire du monde : p1 n'a AUCUN privilège de ce côté — et
   * pourtant il construit, comme tout le monde. */
  world.api.ownerDbId = "db-p2";
  world.addFloor(0, 60, 0, 60, 20, "Grass Block");
  join(world, "p1", [2.5, 21, 2.5]);
  join(world, "p2", [40.5, 21, 40.5]);

  /* p1 voit les boutons de construction, et génère une zone. */
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  assert.equal(world.shopItem("p1", "create.zone").hidden, undefined, "a guest must be able to build");
  world.simulateChunks();
  world.buy("p1", "create.zone", "48");
  for (let i = 0; i < 900 && !/Zone ready/.test(world.text()); i++) world.tick(1);
  assert.match(world.text(), /Zone ready/);
  assert.ok(world.state.rectCalls > 0, "a guest must be allowed to write blocks");

  const zone = world.lobbyJson().pop();
  assert.equal(zone.owner, "db-p1", "the map must belong to the player who built it");

  /* p1 marque son trou : c'est SA map. */
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  world.buy("p1", "create.tee");
  const centre = spotForSeed(zone.seed);
  world.api.setPosition("p1", centre[0] + 0.5, centre[1] + 1.05, centre[2] - 12.5);
  world.buy("p1", "create.hole");
  world.tick(200);
  world.buy("p1", "create.publish", "Guest Links");
  /* Publier annonce la map à tout le monde ET la fait jouer : p1 part de son
   * départ, une manche de validation commence. */
  assert.match(world.text(), /New course: Guest Links/);
  assert.match(world.text(), /Hole 1\/1/);
  /* `Leave the round`, le bouton de tout le monde : p1 n'est pas le
   * propriétaire de ce monde. */
  world.buy("p1", "play.stop");

  /* p2 la voit dans Play et peut la jouer… */
  world.callbacks.onPlayerToggledShopMenu("p2", true);
  const playable = world.courseCases("p2").map((entry) => entry.customTitle).join("|");
  assert.match(playable, /Guest Links/);

  /* …mais il n'a aucun chantier : ses boutons de construction n'ont pas de
   * map, et rien ne peut toucher celle de p1. */
  assert.equal(world.shopItem("p2", "create.tee").userInput, undefined, "p2 must not get a list of maps");
  assert.equal(world.shopItem("p2", "create.tee").canBuy, false, "p2 has no map to mark");
  assert.equal(world.shopItem("p2", "create.remove").canBuy, false, "p2 has no map to delete");
  const before = world.lobbyJson().filter((entry) => entry.name === "Guest Links");
  assert.equal(before.length, 1, "p1's map must be there");
  world.buy("p2", "create.remove");
  const stillThere = world.lobbyJson().filter((entry) => entry.name === "Guest Links");
  assert.equal(stillThere.length, 1, "another player's map was deleted");
  assert.match(world.text(), /No map to delete\./);

  /* De son côté, p2 construit la sienne sans déranger celle de p1. */
  world.callbacks.onPlayerToggledShopMenu("p2", true);
  world.buy("p2", "create.zone", "48");
  for (let i = 0; i < 900 && !/Zone ready · Sunset/.test(world.text()) && world.lobbyJson().length < 3; i++) {
    world.tick(1);
  }
  const all = world.lobbyJson();
  assert.equal(all.length, 2, "the second player's map was not created");
  assert.equal(all[1].owner, "db-p2", "the second map must belong to the second player");
  assert.notEqual(all[1].seed, zone.seed, "two players must not build on the same ground");
});

test("two players build at the same time, each on their own ground", () => {
  const world = createWorld();
  world.api.ownerDbId = "db-p2";
  world.addFloor(0, 80, 0, 80, 20, "Grass Block");
  join(world, "p1", [2.5, 21, 2.5]);
  join(world, "p2", [70.5, 21, 70.5]);
  world.simulateChunks();

  /* Deux zones, deux seeds : le premier libre, puis le suivant. */
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  world.buy("p1", "create.zone", "48");
  for (let i = 0; i < 900 && !/Zone ready/.test(world.text()); i++) world.tick(1);
  world.callbacks.onPlayerToggledShopMenu("p2", true);
  world.buy("p2", "create.zone", "48");
  for (let i = 0; i < 900 && /Zone ready · Procedural Zone 2/.test(world.text()) === false; i++) world.tick(1);
  for (let i = 0; i < 900 && /Zone ready · Procedural Zone 2/.test(world.text()) === false; i++) world.tick(1);

  const all = world.lobbyJson();
  const one = all.filter((entry) => entry.name === "Procedural Zone 1")[0];
  const two = all.filter((entry) => entry.name === "Procedural Zone 2")[0];
  assert.ok(one && two, "both zones must exist: " + all.map((e) => e.name).join(","));
  assert.notEqual(one.seed, two.seed, "two players must not share a ground");
  assert.equal(one.owner, "db-p1");
  assert.equal(two.owner, "db-p2");

  /* Les deux marquent leur départ sans attendre que l'autre ait fini : les
   * clics se suivent dans la même fenêtre de peinture. */
  const c1 = spotForSeed(one.seed);
  const c2 = spotForSeed(two.seed);
  /* Le sol est en collines : on demande au monde où est la surface, colonne par
   * colonne (comme un joueur qui marche dessus). */
  const t1 = topAt(world, c1[0], c1[2] - 12, c1[1] + 8);
  const t2 = topAt(world, c2[0], c2[2] - 12, c2[1] + 8);
  const h1 = topAt(world, c1[0], c1[2] + 12, c1[1] + 8);
  const h2 = topAt(world, c2[0], c2[2] + 12, c2[1] + 8);
  assert.ok(t1 !== null && t2 !== null && h1 !== null && h2 !== null, "no ground in the zones");

  world.callbacks.onPlayerToggledShopMenu("p1", true);
  world.callbacks.onPlayerToggledShopMenu("p2", true);
  world.api.setPosition("p1", c1[0] + 0.5, t1 + 1.05, c1[2] - 12.5);
  world.buy("p1", "create.tee");
  world.api.setPosition("p2", c2[0] + 0.5, t2 + 1.05, c2[2] - 12.5);
  world.buy("p2", "create.tee");
  world.tick(200);
  world.api.setPosition("p1", c1[0] + 0.5, h1 + 1.05, c1[2] + 12.5);
  world.buy("p1", "create.hole");
  world.api.setPosition("p2", c2[0] + 0.5, h2 + 1.05, c2[2] + 12.5);
  world.buy("p2", "create.hole");
  world.tick(300);
  world.tick(10);

  /* Chaque map a UN trou, le sien : les deux travaux ne se sont pas mélangés. */
  const after = world.lobbyJson();
  const mineOne = after.filter((entry) => entry.name === "Procedural Zone 1")[0];
  const mineTwo = after.filter((entry) => entry.name === "Procedural Zone 2")[0];
  assert.equal(mineOne.holes.length, 1);
  assert.equal(mineTwo.holes.length, 1);
  /* Le par est provisoire (3) : il vient de la manche de validation, pas d'un
   * chiffre tapé à la main. */
  assert.equal(mineOne.holes[0].par, 3);
  assert.equal(mineTwo.holes[0].par, 3);
  /* Le joueur se tenait à z - 12.5 : la colonne marquée est celle du sol. */
  assert.equal(mineOne.holes[0].tee[2], c1[2] - 13, "the first tee is not where its author stood");
  assert.equal(mineTwo.holes[0].tee[2], c2[2] - 13, "the second tee is not where its author stood");
  assert.equal(world.state.lostWrites, 0, "a block was painted outside a loaded chunk");
});

test("settings left the shop: the console still sets them", () => {
  const world = createWorld();
  join(world);

  /* Aucun article de réglage dans le Shop, ni catégorie Tuning. */
  const tuning = Array.from(world.state.shop.values()).filter((entry) => entry.key.indexOf("tune.") === 0);
  assert.equal(tuning.length, 0, "the tuning buttons are still in the shop");
  assert.equal(world.state.categories.get("golf.tune"), undefined);

  /* Le propriétaire garde la console. */
  world.callbacks.playerCommand("p1", "/gr set chargeMs 1200");
  assert.match(world.text(), /chargeMs = 1200 \(saved\)/);
  world.callbacks.playerCommand("p1", "/gr set chargeMs nope");
  assert.match(world.text(), /Bad value: chargeMs = nope/);
});

test("les trois routes peintes d'une map générée ne se croisent pas", () => {
  /* La géométrie est vérifiée dans `gen.test.js` ; ici on vérifie la PEINTURE :
   * `marks` doit prendre le tracé du plan, pas retomber sur un tirage au sort
   * qui, lui, croise tout ce qu'il veut. */
  const plan = planForSeed(12, 256);
  const holes = layoutForPlan(plan);
  const painted = holes.map((hole) =>
    marks.linkOperations(hole.tee, hole.hole, plan.seed, "normal-line", {
      size: 256,
      generated: true,
      plan: plan,
      holes: holes,
    }),
  );
  const seen = new Set();
  for (let i = 0; i < painted.length; i++) {
    const list = painted[i].filter((op) => op && op.kind === "cells");
    assert.ok(list.length, "trou " + i + " : aucune route peinte");
    for (const op of list) {
      for (const cell of op.cells) {
        const key = cell[0] + ":" + cell[1];
        assert.ok(!seen.has(key), "deux routes se croisent au bloc " + key);
        seen.add(key);
      }
    }
  }
  /* Et le tracé du plan n'est pas vide : trois routes distinctes. */
  assert.equal(holes.length, 3);
});

test("a generated zone is hills of rough, written only into loaded chunks", () => {
  const world = createWorld();
  join(world);

  /* Le moteur ne charge un chunk que s'il est demandé, au tick suivant : c'est
   * la règle de Bloxd, et la raison de tout le code de chargement. */
  world.simulateChunks();
  world.buy("p1", "create.zone", "128");
  assert.match(world.text(), /Generating a 128×128 zone/);
  world.tick(400);

  assert.match(world.text(), /Zone ready/);
  /* Tout vient du seed : la première zone libre est le seed 1, et son endroit
   * est `spotForSeed(1)`. Pas de tirage, donc reproductible. */
  assert.match(world.text(), /seed 1/);
  assert.equal(world.state.lostWrites, 0, "blocks were written into unloaded chunks");
  assert.ok(world.state.rectCalls > 0, "nothing was built");

  /* Une zone, c'est du rough partout et sa végétation : rien d'autre. Pas un
   * arbre — la forêt attend que l'herbe du parcours soit posée. */
  const palette = new Set([GEN.blocks.rough, GEN.blocks.vegetation]);
  const placed = Array.from(world.state.blocks.values());
  assert.ok(placed.every((block) => palette.has(block)), "unexpected block: " + Array.from(new Set(placed)).join(","));
  assert.ok(placed.indexOf(GEN.blocks.rough) >= 0);
  assert.ok(placed.indexOf(GEN.blocks.vegetation) >= 0);
  for (const kind of GEN.trees.species) {
    assert.equal(placed.indexOf(kind.log), -1, "a tree grew before the grass: " + kind.log);
    assert.equal(placed.indexOf(kind.leaves), -1, "a tree grew before the grass: " + kind.leaves);
  }
  assert.doesNotMatch(world.text(), /trees/);

  /* Pas de trou : c'est au joueur de décider où la map commence et finit. */
  assert.match(world.text(), /mark the tee, then the hole/);
  const pos = world.api.getPosition("p1");
  const centre = spotForSeed(1);
  assert.equal(Math.floor(pos[0]), centre[0], "the zone is not where its seed says");
  assert.equal(Math.floor(pos[2]), centre[2], "the zone is not where its seed says");
  const cx = centre[0];
  const cz = centre[2];

  /* Le relief est photographié AVANT : il ne doit pas bouger d'un bloc. */
  const before = heights(world, cx, cz + 8, 20, Math.floor(pos[1]) + 4);

  /* Il va marquer le départ au sud de la zone (z = -20) : bloc d'or sous lui,
   * tablier d'herbe autour. */
  const south = topAt(world, cx, cz - 20, Math.floor(pos[1]) + 4);
  assert.ok(south !== null, "no ground at z = -20");
  world.api.setPosition("p1", cx + 0.5, south + 1.05, cz - 19.5);
  world.buy("p1", "create.tee");
  world.tick(60);
  assert.equal(world.api.getBlock(cx, south, cz - 20), GEN.blocks.tee, "no Block of Gold under the tee");
  assert.ok(Array.from(world.state.blocks.values()).indexOf(GEN.blocks.fairway) >= 0, "no grass apron");

  /* Puis la fin, tout au nord (z = 20) : le chemin qui les relie est tracé à ce
   * moment-là, à partir du seed et des deux positions. */
  const north = topAt(world, cx, cz + 20, Math.floor(pos[1]) + 4);
  assert.ok(north !== null, "no ground at z = 20");
  world.api.setPosition("p1", cx + 0.5, north + 1.05, cz + 20.5);
  world.buy("p1", "create.hole");
  world.tick(120);
  assert.match(world.text(), /Hole 1 added\./);
  assert.equal(world.api.getBlock(cx, north, cz + 20), GEN.blocks.finish, "no Finish Block");
  const blocks = Array.from(world.state.blocks.values());
  assert.ok(blocks.indexOf(GEN.blocks.green) >= 0, "no jungle-grass green");
  assert.equal(world.state.lostWrites, 0, "a mark was written into an unloaded chunk");

  /* C'est SEULEMENT maintenant que la forêt pousse : l'herbe est posée. */
  world.tick(400);
  assert.match(world.text(), /forest: [1-9]\d* planted/);
  const grown = Array.from(world.state.blocks.values());
  for (const kind of GEN.trees.species) {
    assert.ok(grown.indexOf(kind.log) >= 0, "no " + kind.log + " in the zone");
    assert.ok(grown.indexOf(kind.leaves) >= 0, "no " + kind.leaves + " in the zone");
  }
  assert.equal(world.state.lostWrites, 0, "a tree was written into an unloaded chunk");

  /* La forêt contourne le parcours : aucun tronc sur une colonne peinte (le
   * bloc d'or, l'herbe tondue du chemin, le green, la fin). Le rough et le
   * fairway sont le MÊME bloc depuis que le rough n'a plus de terre : une
   * colonne peinte se reconnaît à ce qu'elle est NUE (plus de touffe), pas à
   * son bloc. */
  const painted = new Set([GEN.blocks.tee, GEN.blocks.green, GEN.blocks.finish]);
  const trees = treesInPlan(planForSeed(1, 128));
  /* Quatre arbres par 50 × 50 : une zone de 128 en porte quelques dizaines, pas
   * une forêt. */
  assert.ok(trees.length >= 10, "not enough trees: " + trees.length);
  for (const tree of trees) {
    const ground = world.api.getBlock(tree.x, tree.y, tree.z);
    const above = world.api.getBlock(tree.x, tree.y + 1, tree.z);
    assert.ok(!(above === tree.log && painted.has(ground)), "a trunk on the gold, the green or the finish");
    /* L'arbre a passé son tour : sa colonne est TONDUE, donc nue. Une colonne
     * qui porte encore sa touffe aurait reçu son arbre. */
    if (above === tree.log) continue;
    assert.notEqual(above, GEN.blocks.vegetation, "a tree skipped a column that still had its tuft");
  }
  /* Un arbre qui pousse vraiment : un tronc qui monte, une couronne au-dessus. */
  const standing = trees.filter((tree) => world.api.getBlock(tree.x, tree.y + 1, tree.z) === tree.log);
  assert.ok(standing.length >= 8, "too few trees: " + standing.length);
  const tree = standing[0];
  assert.equal(world.api.getBlock(tree.x, tree.y + tree.height + 1, tree.z), tree.leaves, "no canopy above the trunk");

  /* Marquer le trou une deuxième fois ne replante pas la forêt : elle est là. */
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  world.buy("p1", "create.hole");
  world.tick(200);
  assert.equal((world.text().match(/forest: [1-9]\d* planted/g) || []).length, 1, "the forest was planted twice");
  assert.equal(world.state.lostWrites, 0, "the second mark wrote into an unloaded chunk");

  /* Au milieu, ni le tablier du départ (r6) ni l'anneau du green (r13) ne
   * passent : seul le chemin peut y être. */
  const middle = topAt(world, cx, cz, Math.floor(pos[1]) + 4);
  assert.equal(world.api.getBlock(cx, middle, cz), GEN.blocks.fairway, "no path between the two marks");

  /* Même relief qu'avant les marques, partout : on a échangé des blocs, pas
   * déplacé le terrain. */
  const after = heights(world, cx, cz + 8, 20, Math.floor(pos[1]) + 4);
  assert.deepEqual(Array.from(after.entries()), Array.from(before.entries()), "the marks moved the terrain");

  /* Enfin le trou : la map devient jouable. */
  assert.match(world.text(), /Hole 1 added\./);
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  world.playMap("p1", "Procedural Zone 1");
  world.tick(10);
  assert.match(world.text(), /Hole 1\/1/);
  assert.ok(world.ballOf("p1"), "the marked hole must spawn a ball");

  /* ------------------------------------------------------------------ *
   * Et quand les marques changent, les arbres suivent.
   * ------------------------------------------------------------------ */

  /* Un arbre bien debout, loin de l'herbe déjà posée. */
  const forest = treesInPlan(planForSeed(1, 128)).filter(
    (tree) =>
      world.api.getBlock(tree.x, tree.y + 1, tree.z) === tree.log &&
      world.api.getBlock(tree.x, tree.y, tree.z) === GEN.blocks.rough,
  );
  assert.ok(forest.length > 8, "not enough trees to move the hole into");
  /* Les lectures ci-dessus ont demandé les chunks : un tick les charge. */
  world.tick(2);
  const logs = new Set(GEN.trees.species.map((kind) => kind.log));

  /* Le joueur se tient à quatre blocs, sur la terre ferme et à l'air libre : le
   * green (r6) passe sur le tronc, pas sur lui. */
  let victim = null;
  let standX = 0;
  let standY = null;
  for (let i = forest.length - 1; i >= 0 && !victim; i--) {
    const tree = forest[i];
    for (const dx of [4, -4, 5, -5]) {
      const x = tree.x + dx;
      const y = topAt(world, x, tree.z, Math.floor(pos[1]) + 4);
      if (y === null) continue;
      if (logs.has(world.api.getBlock(x, y + 1, tree.z)) || logs.has(world.api.getBlock(x, y + 2, tree.z))) continue;
      victim = tree;
      standX = x;
      standY = y;
      break;
    }
  }
  assert.ok(victim, "nowhere to stand next to a tree");
  world.api.setPosition("p1", standX + 0.5, standY + 1.05, victim.z + 0.5);
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  world.buy("p1", "create.hole");
  world.tick(400);

  assert.match(world.text(), /forest: \d+ planted, [1-9]\d* cleared/);
  assert.equal(world.state.lostWrites, 0, "the forest wrote into an unloaded chunk");
  /* Le tronc et son houppier ont été débités par la marque. */
  assert.notEqual(world.api.getBlock(victim.x, victim.y + 1, victim.z), victim.log, "a trunk left in the new green");
  assert.notEqual(
    world.api.getBlock(victim.x, victim.y + victim.height + 1, victim.z),
    victim.leaves,
    "a canopy left in the new green",
  );
  /* Et le reste de la forêt est toujours là : on a retiré quelques arbres, pas
   * la forêt. */
  world.tick(2);
  const standing2 = forest.filter((tree) => world.api.getBlock(tree.x, tree.y + 1, tree.z) === tree.log);
  assert.ok(standing2.length > 20, "the forest was wiped instead of refreshed");
  assert.ok(standing2.length < forest.length, "nothing was cleared");
});

test("Create has no map picker: you build on the map you just made", () => {
  const world = createWorld();
  world.addFloor(0, 20, 0, 30, 20, "Grass Block");
  join(world, "p1", [2.5, 21, 2.5]);
  world.callbacks.playerCommand("p1", "/gr new alpha");
  world.callbacks.playerCommand("p1", "/gr new beta");

  /* Aucune liste de maps : le bouton agit sur la dernière, sans rien choisir. */
  const tee = world.shopItem("p1", "create.tee");
  assert.equal(tee.buyButtonText, "Mark", "the tee button must ask to be pressed");
  for (const key of ["create.tee", "create.hole", "create.remove"]) {
    assert.equal(world.shopItem("p1", key).userInput, undefined, "a map list is still on " + key);
  }
  assert.equal(world.shopItem("p1", "create.remove").description, "Deletes your last map.");
  assert.equal(world.shopItem("p1", "create.select"), null, "Edit a map is still in the shop");

  /* Le chantier, c'est beta : c'est elle que le Shop nomme, et c'est elle que
   * le clic marque. */
  assert.match(world.shopItem("p1", "create.publish").description, /Names beta · plays it\./);
  world.buy("p1", "create.tee");
  world.tick(30);
  assert.match(world.text(), /Tee marked\./);
  assert.equal(world.api.getBlock(2, 20, 2), GEN.blocks.tee, "the newest map is not the one being built");

  /* Générer une zone change de chantier TOUTE SEULE : la nouvelle map devient
   * la dernière, donc celle des boutons, sans un clic de plus. */
  world.simulateChunks();
  world.buy("p1", "create.zone", "48");
  for (let i = 0; i < 900 && !/Zone ready/.test(world.text()); i++) world.tick(1);
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  assert.match(
    world.shopItem("p1", "create.publish").description,
    /Procedural Zone 1/,
    "the new zone did not become the map being built",
  );

  /* Le bouton de génération a sa taille sélectionnée et son propre verbe. */
  const zone = world.shopItem("p1", "create.zone");
  assert.equal(zone.buyButtonText, "Generate");
  assert.equal(zone.userInput.initialValue, "128");
  assert.equal(world.shopItem("p1", "create.add"), null, "Add the hole is still in the shop");

  /* AUCUN article n'agit au simple fait de dérouler sa liste : sinon on ne
   * peut plus choisir sans lancer l'action. */
  const items = Array.from(world.state.shop.values());
  for (const own of world.state.playerShop.values()) items.push(...Array.from(own.values()));
  for (const entry of items) {
    if (!entry.userInput) continue;
    assert.equal(entry.userInput.autoSubmit, undefined, "autoSubmit on " + entry.key);
  }
});

test("a zone that finishes wakes the Create buttons by itself", () => {
  const world = createWorld();
  world.addFloor(0, 20, 0, 30, 20, "Grass Block");
  join(world, "p1", [2.5, 21, 2.5]);
  world.callbacks.onPlayerToggledShopMenu("p1", true);

  /* Aucune map : les boutons du chantier sont gris. */
  assert.equal(world.shopItem("p1", "create.tee").canBuy, false);
  assert.equal(world.shopItem("p1", "create.remove").canBuy, false);

  /* La génération se termine des centaines de ticks APRÈS le clic. Le Shop
   * n'est pas rouvert : les articles sont réécrits par la fin du travail, sinon
   * le joueur devrait fermer/rouvrir le menu pour marquer son départ. */
  world.simulateChunks();
  world.buy("p1", "create.zone", "48");
  for (let i = 0; i < 900 && !/Zone ready/.test(world.text()); i++) world.tick(1);
  assert.match(world.text(), /Zone ready/);
  assert.notEqual(world.shopItem("p1", "create.tee").canBuy, false, "the tee button is still grey");
  assert.notEqual(world.shopItem("p1", "create.remove").canBuy, false, "nothing can be deleted");
  assert.equal(world.shopItem("p1", "create.tee").userInput, undefined, "a map list appeared");
});

test("Delete a map removes the last one, and the previous one takes over", () => {
  const world = createWorld();
  world.addFloor(0, 20, 0, 30, 20, "Grass Block");
  join(world, "p1", [2.5, 21, 2.5]);
  world.callbacks.playerCommand("p1", "/gr new alpha");
  world.callbacks.playerCommand("p1", "/gr new beta");
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  assert.match(world.shopItem("p1", "create.publish").description, /beta · plays it\./);

  /* Un clic, aucune choix : c'est beta (la dernière) qui part. */
  world.buy("p1", "create.remove");
  assert.match(world.text(), /beta deleted\./);
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  assert.match(world.shopItem("p1", "create.publish").description, /alpha · plays it\./);
  assert.notEqual(world.shopItem("p1", "create.tee").canBuy, false, "the previous map cannot be marked");

  /* Plus une seule map : les boutons se désactivent, et le clic ne casse
   * rien. */
  world.buy("p1", "create.remove");
  assert.match(world.text(), /alpha deleted\./);
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  assert.equal(world.shopItem("p1", "create.tee").canBuy, false, "a map can still be marked");
  assert.equal(world.shopItem("p1", "create.remove").canBuy, false, "a map can still be deleted");
  world.buy("p1", "create.remove");
  assert.match(world.text(), /No map to delete\./);
});

test("a button values nothing without its input", () => {
  const world = createWorld();
  world.addFloor(0, 20, 0, 30, 20, "Grass Block");
  join(world);

  world.buy("p1", "create.zone", "");
  assert.match(world.text(), /Pick a size\./);
  assert.equal(world.state.rectCalls, 0, "a zone was generated without a size");

  /* Sans map, les boutons qui en demandent une sont désactivés au lieu de
   * laisser le joueur tourner en rond. */
  assert.equal(world.shopItem("p1", "create.tee").canBuy, false);
  assert.equal(world.shopItem("p1", "create.tee").userInput, undefined);

  /* Marquer le départ ne suffit pas à poser un trou : il faut les deux
   * points. Le trou apparaît au second, avec un par provisoire. */
  world.callbacks.playerCommand("p1", "/gr new links");
  world.api.setPosition("p1", 1.5, 21, 1.5);
  world.buy("p1", "create.tee");
  assert.match(world.text(), /Tee marked\./);
  const mine = world.lobbyJson().filter((entry) => entry.name === "links").pop();
  assert.equal(mine.holes.length, 0, "a hole appeared without its finish");
});

test("a zone and its marks are a pure function of the seed and the two spots", () => {
  /** Construit une zone au seed donné, puis marque le départ et le trou aux
   * mêmes endroits (relatifs au centre du plan). `random` change le
   * `Math.random` du monde : il ne doit RIEN changer aux blocs. */
  const build = function (seed, random) {
    const world = createWorld();
    world.state.random = random;
    join(world);
    world.simulateChunks();

    world.buy("p1", "create.seed", String(seed));
    world.buy("p1", "create.zone", "48");
    world.tick(600);
    assert.match(world.text(), /Zone ready/);

    const centre = spotForSeed(seed);
    const teeZ = centre[2] - 20;
    const holeZ = centre[2] + 20;
    const teeY = topAt(world, centre[0], teeZ, centre[1] + 8);
    const holeY = topAt(world, centre[0], holeZ, centre[1] + 8);
    assert.ok(teeY !== null && holeY !== null, "no ground for the marks");

    world.api.setPosition("p1", centre[0] + 0.5, teeY + 1.05, teeZ + 0.5);
    world.buy("p1", "create.tee");
    world.tick(150);
    world.api.setPosition("p1", centre[0] + 0.5, holeY + 1.05, holeZ + 0.5);
    world.buy("p1", "create.hole");
    world.tick(300);

    const blocks = Array.from(world.state.blocks.entries()).sort();
    const saved = world.lobbyJson().pop();
    world.callbacks.onPlayerToggledShopMenu("p1", true);
    return {
      /* Le chemin tracé relie les deux marques : sans lui, pas de parcours. */
      path: blocks.filter((entry) => entry[1] === GEN.blocks.fairway).length,
      blocks: JSON.stringify(blocks),
      seed: saved.seed,
      proposed: world.shopItem("p1", "create.seed").userInput.initialValue,
    };
  };

  const first = build(7, 0.1);
  const second = build(7, 0.9);
  assert.ok(first.path > 200, "no path was traced: " + first.path);
  /* Même seed, mêmes positions : les mêmes blocs, au bloc près — alors que
   * `Math.random` a changé entre les deux mondes. */
  assert.equal(second.blocks, first.blocks, "the same seed must rebuild the same world");
  assert.equal(second.path, first.path, "the path must not depend on luck");

  /* Un autre seed : un autre endroit, un autre relief. */
  const other = build(8, 0.5);
  assert.notEqual(other.blocks, first.blocks, "another seed must give another terrain");
  assert.equal(first.seed, 7, "the zone must keep the seed the player typed");
  assert.equal(second.seed, 7);
  assert.ok(other.path > 200);

  /* La map garde le seed tapé, et le prochain Generate prendra un autre
   * terrain : le premier seed libre (ici 1, puisque 7 est pris). */
  assert.equal(first.proposed, "1");
});

test("the seed button takes digits only, never a draw", () => {
  const world = createWorld();
  world.addFloor(0, 20, 0, 30, 20, "Grass Block");
  join(world);

  const button = world.shopItem("p1", "create.seed");
  assert.ok(button, "no seed button");
  assert.equal(button.buyButtonText, "Set");
  assert.equal(button.userInput.type, "number");
  assert.equal(button.description, "The map number.");
  /* Le premier seed libre : 1, aucune map n'existe encore. */
  assert.equal(button.userInput.initialValue, "1");

  world.buy("p1", "create.seed", "42");
  assert.match(world.text(), /Seed 42/);
  assert.equal(world.shopItem("p1", "create.seed").userInput.initialValue, "42");

  /* Des lettres ne passent pas : c'est un numéro, pas un mot. */
  world.buy("p1", "create.seed", "golf");
  assert.match(world.text(), /Digits only\./);
  world.buy("p1", "create.seed", "");
  assert.match(world.text(), /Digits only\./);
  assert.equal(world.shopItem("p1", "create.seed").userInput.initialValue, "42");
});
test("the exported map table carries the seed, so a zone can be replayed", () => {
  const world = createWorld();
  join(world);
  world.simulateChunks();

  world.buy("p1", "create.seed", "42");
  world.buy("p1", "create.zone", "48");
  world.tick(600);
  assert.match(world.text(), /Zone ready/);

  /* Export the map table : `seed` + `size` + les trous, tout ce qu'il faut
   * pour refaire le terrain ailleurs. Plus de bouton dans le Shop : c'est
   * `/gr dump`, en cachette du propriétaire. */
  assert.equal(world.shopItem("p1", "create.dump"), null);
  world.callbacks.playerCommand("p1", "/gr dump");
  assert.match(world.text(), /seed: 42/);
  assert.match(world.text(), /size: 48/);

  /* La map garde son seed 42. Le bouton propose le premier seed LIBRE (1) :
   * un seed est recalculé à chaque fois, jamais mémorisé « pour plus tard » —
   * deux joueurs qui construisent ensemble ne peuvent pas atterrir sur le même
   * terrain. */
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  assert.equal(world.shopItem("p1", "create.seed").userInput.initialValue, "1");
});

test("the ground of a generated zone is complete: missing columns are rebuilt", () => {
  const world = createWorld();
  join(world);
  world.simulateChunks();

  /* Le moteur « perd » les 60 premiers rectangles : la zone sort de terre
   * trouée. La génération doit relire ses colonnes et tout reposer avant de
   * téléporter qui que ce soit. */
  world.state.rectsToDrop = 60;
  world.buy("p1", "create.zone", "48");
  world.tick(900);

  assert.match(world.text(), /Zone ready/);
  assert.ok(world.state.droppedWrites >= 60, "the test did not lose any rect: " + world.state.droppedWrites);

  /* Chaque colonne de la zone a du sol : pas un trou, pas une case d'air. Le
   * sol attendu vient de la CASE (de l'herbe, ou le sable d'un lit de lac). */
  const plan = planForSeed(1, 48);
  let missing = 0;
  for (let x = plan.minX; x <= plan.maxX; x++) {
    for (let z = plan.minZ; z <= plan.maxZ; z++) {
      const cell = cellAt(plan, x, z);
      if (world.api.getBlock(x, cell.y, z) !== cell.block) missing++;
    }
  }
  assert.equal(missing, 0, missing + " columns of the zone have no ground");
});

test("Bring my ball sits in Bloxd's utilities category, only with a ball", () => {
  const world = createWorld();
  world.addFloor(0, 20, 0, 30, 20, "Grass Block");
  join(world, "p1", [2.5, 21, 2.5]);

  /* Sans balle : l'article existe, mais il est caché. Et il vit dans la
   * catégorie par défaut de Bloxd, pas dans les nôtres (on ne la configure
   * pas : elle garde son titre et son icône). */
  const idle = world.shopItem("p1", "util.ball");
  assert.ok(idle, "no 'Bring my ball' item");
  assert.equal(idle.categoryKey, "classicGame:utilities");
  assert.equal(idle.hidden, true);
  assert.equal(world.state.categories.get("classicGame:utilities"), undefined, "the default category must not be reconfigured");

  /* Un trou sur le sol d'essai, puis une partie : là, le joueur a une balle. */
  world.callbacks.playerCommand("p1", "/gr new links");
  world.buy("p1", "create.tee");
  world.api.setPosition("p1", 10.5, 21, 20.5);
  world.buy("p1", "create.hole");
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  world.playMap("p1", "links");
  world.tick(10);
  const ball = world.ballOf("p1");
  assert.ok(ball, "no ball on the hole");

  world.callbacks.onPlayerToggledShopMenu("p1", true);
  const shown = world.shopItem("p1", "util.ball");
  assert.notEqual(shown.hidden, true, "the item must show when the player has a ball");
  assert.equal(shown.buyButtonText, "Bring");
  assert.equal(shown.image, "White Wool");

  /* La balle traîne plus loin : le clic la ramène aux pieds du joueur. */
  world.api.setPosition(ball.id, 15.5, 21.3, 15.5);
  world.api.setPosition("p1", 4.5, 21, 4.5);
  world.buy("p1", "util.ball");
  world.tick(5);
  assert.match(world.text(), /Ball brought to your feet/);
  const back = world.ballOf("p1");
  assert.ok(back, "no ball after 'Bring my ball'");
  const pos = world.api.getPosition(back.id);
  assert.ok(Math.hypot(pos[0] - 4.5, pos[2] - 4.5) < 4, "the ball did not come back: " + pos.join(","));

  /* Plus de balle (partie quittée) : l'article disparaît. */
  world.buy("p1", "play.stop");
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  assert.equal(world.shopItem("p1", "util.ball").hidden, true);
});

test("export, reload, recompute and undo left the shop for the owner console", () => {
  const world = createWorld();
  world.addFloor(0, 20, 0, 30, 20, "Grass Block");
  join(world, "p1", [2.5, 21, 2.5]);

  /* Plus aucun de ces quatre boutons dans le Shop. */
  for (const key of ["create.dump", "create.reload", "create.autopar", "create.undo"]) {
    assert.equal(world.shopItem("p1", key), null, key + " is still in the shop");
  }

  /* Une map avec un trou, puis `/gr undo` : le dernier trou part. */
  world.callbacks.playerCommand("p1", "/gr new links");
  world.buy("p1", "create.tee");
  world.api.setPosition("p1", 10.5, 21, 20.5);
  world.buy("p1", "create.hole");
  assert.match(world.text(), /Hole 1 added\./);

  world.callbacks.playerCommand("p1", "/gr undo");
  assert.match(world.text(), /Hole 1 removed from links/);

  /* Et les trois autres répondent toujours, en cachette. */
  world.callbacks.playerCommand("p1", "/gr autopar");
  world.callbacks.playerCommand("p1", "/gr dump");
  assert.match(world.text(), /Map table/);
  world.callbacks.playerCommand("p1", "/gr reload");
  assert.match(world.text(), /reloaded from the lobby database/);
});

test("a map with a hole is everyone's at once: Play, and the tee", () => {
  const world = createWorld();
  world.addFloor(0, 20, 0, 30, 20, "Grass Block");
  join(world, "p1", [2.5, 21, 2.5]);
  /* Un second joueur : la map doit être à lui aussi, sans rien publier. */
  world.addPlayer("p2", "Bob", [3.5, 21, 3.5]);
  world.callbacks.onPlayerJoin("p2");
  world.tick(2);

  world.callbacks.playerCommand("p1", "/gr new links");

  /* Une map sans trou ne se joue pas : pas de bouton pour la nommer. */
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  assert.equal(world.shopItem("p1", "create.publish").hidden, true);

  world.buy("p1", "create.tee");
  world.api.setPosition("p1", 10.5, 21, 20.5);
  world.buy("p1", "create.hole");

  /* Un trou ajouté : le bouton apparaît, avec une saisie de nom au clavier. Il
   * ne « publie » pas — la map est déjà jouable — il lui donne son nom. */
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  const publish = world.shopItem("p1", "create.publish");
  assert.equal(publish.hidden, undefined);
  assert.equal(publish.buyButtonText, "Name");
  assert.equal(publish.userInput.type, "text");
  assert.equal(publish.userInput.initialValue, "");
  assert.match(publish.description, /links/);

  /* Tout de suite dans PLAY, pour TOUT LE MONDE — pas seulement pour son
   * auteur, et sans avoir rien publié. */
  const mine = world.courseCases("p1").map((entry) => entry.customTitle).join(",");
  assert.ok(mine.indexOf("links") >= 0, "the author must see their map in Play");
  world.callbacks.onPlayerToggledShopMenu("p2", true);
  const theirs = world.courseCases("p2").map((entry) => entry.customTitle).join(",");
  assert.ok(theirs.indexOf("links") >= 0, "everybody must see the new map in Play: " + theirs);
  assert.notEqual(world.courseCase("p2", "links").canBuy, false, "the map's case must be clickable");
  /* …et elle démarre quand l'autre marche sur son départ. */
  world.callbacks.onBlockStandStart("p2", 2, 20, 2);
  world.tick(3);
  assert.ok(world.ballOf("p2"), "a map with a hole must start for somebody else");
  world.buy("p2", "play.stop");

  /* Nommer : le nom choisi est enregistré, et il est annoncé à tous. */
  world.buy("p1", "create.publish", "Sunset Links");
  assert.match(world.text(), /New course: Sunset Links/);
  /* Valider, c'est jouer : la manche de validation part de son départ. */
  assert.match(world.text(), /Hole 1\/1 · par 3 · \d+ blocks · Sunset Links/);
  world.buy("p1", "play.stop");

  const saved = world.lobbyJson();
  const links = saved.filter((entry) => entry.id === "links")[0];
  assert.equal(links.name, "Sunset Links");
  assert.equal(links.published, true);
  assert.equal(links.owner, "db-p1");

  /* Le nom est celui de tout le monde, tout de suite. */
  world.callbacks.onPlayerToggledShopMenu("p2", true);
  const shared = world.courseCases("p2").map((entry) => entry.customTitle).join(",");
  assert.equal(shared, "Sunset Links");

  /* Nommée une deuxième fois : le bouton devient un renommage, avec le nom
   * actuel dedans. */
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  const rename = world.shopItem("p1", "create.publish");
  assert.equal(rename.buyButtonText, "Rename");
  assert.equal(rename.userInput.initialValue, "Sunset Links");
  world.buy("p1", "create.publish", "Sunset Links II");
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  assert.equal(world.shopItem("p1", "create.publish").userInput.initialValue, "Sunset Links II");
});

test("une map s'appelle par le nom que le joueur a choisi, jamais par son identifiant", () => {
  const world = createWorld();
  world.addFloor(0, 20, 0, 30, 20, "Grass Block");
  join(world, "p1", [2.5, 21, 2.5]);

  /* `links` est l'identifiant interne ; le nom, c'est « My course ». */
  world.callbacks.playerCommand("p1", "/gr new links My course");
  assert.match(world.text(), /Map My course created/);
  world.buy("p1", "create.tee");
  world.api.setPosition("p1", 10.5, 21, 10.5);
  world.buy("p1", "create.hole");
  world.tick(30);

  /* Le bouton ne montre que le nom. */
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  const options = world.courseCases("p1").map((entry) => entry.customTitle).join("|");
  assert.equal(options, "My course");
  /* Le menu déroulant de la case, lui, choisit le mode : seul, ou compétition. */
  assert.equal(world.courseCase("p1", "My course").userInput.initialValue, "Play alone");

  /* Et le nom suffit à lancer la map. */
  world.playMap("p1", "My course");
  world.tick(10);
  assert.match(world.text(), /Hole 1\/1/);
  /* `Leave the round`, le bouton de tout le monde : p1 n'est pas le
   * propriétaire de ce monde. */
  world.buy("p1", "play.stop");

  /* Publier sous un nom choisi : nulle part l'identifiant n'apparaît. */
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  world.buy("p1", "create.publish", "Sunset Links");
  assert.match(world.text(), /New course: Sunset Links/);
  assert.match(world.text(), /Hole 1\/1 · par 3 · \d+ blocks · Sunset Links/);
  world.buy("p1", "play.stop");
  assert.equal(world.text().indexOf("links"), -1, "the internal id leaked into the chat");
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  const publish = world.shopItem("p1", "create.publish");
  assert.ok(publish.description.indexOf("links") < 0, "the id leaked into the shop: " + publish.description);
  assert.ok(publish.description.indexOf("Sunset Links") >= 0, "the shop does not name the map: " + publish.description);
  assert.equal(publish.userInput.initialValue, "Sunset Links");

  /* Une map neuve portant le même nom prend la suite : le chantier bascule
   * dessus tout seul, sans liste et sans identifiant affiché. */
  world.callbacks.playerCommand("p1", "/gr new alt Sunset Links");
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  world.api.setPosition("p1", 5.5, 21, 5.5);
  world.buy("p1", "create.tee");
  world.tick(30);
  assert.equal(world.api.getBlock(5, 20, 5), GEN.blocks.tee, "the new map did not become the one being built");
  assert.equal(world.text().indexOf("alt"), -1, "the internal id leaked into the chat");
});

test("two maps with the same name are told apart in the Play list", () => {
  const world = createWorld();
  world.addFloor(0, 20, 0, 30, 20, "Grass Block");
  join(world, "p1", [2.5, 21, 2.5]);

  /* Deux maps publiées sous le même nom : la liste de Play les numérote. */
  const build = function (id, name) {
    world.callbacks.playerCommand("p1", "/gr new " + id + " Twin Links");
    world.callbacks.onPlayerToggledShopMenu("p1", true);
    world.api.setPosition("p1", 2.5, 21, 2.5);
    world.buy("p1", "create.tee");
    world.api.setPosition("p1", 10.5, 21, 10.5);
    world.buy("p1", "create.hole");
    world.tick(40);
    world.buy("p1", "create.publish", name);
  };
  build("one", "Twin Links");
  build("two", "Twin Links");

  world.callbacks.onPlayerToggledShopMenu("p1", true);
  const options = world.courseCases("p1").map((entry) => entry.customTitle).join("|");
  assert.match(options, /Twin Links\|Twin Links \(2\)/, "duplicate names are not told apart: " + options);
});

test("un retour de bouton s'affiche dans le Shop, pas dans le chat", () => {
  const world = createWorld();
  world.addFloor(0, 20, 0, 30, 20, "Grass Block");
  join(world, "p1", [2.5, 21, 2.5]);
  world.callbacks.playerCommand("p1", "/gr new links My course");

  /* Shop ouvert : le retour des boutons passe par `api.sendOverShopInfo`, il ne
   * touche pas au chat. */
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  world.buy("p1", "create.tee");
  world.tick(30);
  assert.match(world.shopText(), /Tee marked\./);
  assert.equal(world.text().length > 0, true);
  assert.equal(/Tee marked/.test(world.chat()), false, "the button feedback flooded the chat");

  /* La ligne du Shop est courte et SOMBRE : le fond du Shop est vert lime, les
   * couleurs du chat (jaune, bleu clair, vert fluo) s'y perdent. Une seule
   * teinte par ligne, et le texte se lit sur ce fond. */
  const okLine = world.state.shopRaw[world.state.shopRaw.length - 1][1];
  assert.equal(Array.isArray(okLine) ? okLine.length : 1, 1, "the shop line must be one piece");
  assert.equal((Array.isArray(okLine) ? okLine[0] : okLine).style.color, MESSAGES.shop.ok);
  assert.ok((Array.isArray(okLine) ? okLine[0] : okLine).str.length <= 60, "the shop line is too long");

  /* Un clic qui ne peut pas aboutir répond dans le Shop aussi, en rouge sombre. */
  world.buy("p1", "create.publish", "Sunset Links");
  assert.match(world.shopText(), /Add a hole first\./);
  const badLine = world.state.shopRaw[world.state.shopRaw.length - 1][1];
  assert.equal((Array.isArray(badLine) ? badLine[0] : badLine).style.color, MESSAGES.shop.bad);
  assert.equal(/Add a hole first/.test(world.chat()), false, "the refusal flooded the chat");

  /* Shop fermé : le message doit bien arriver quelque part, donc dans le
   * chat. */
  world.api.setPosition("p1", 10.5, 21, 10.5);
  world.callbacks.onPlayerToggledShopMenu("p1", false);
  world.buy("p1", "create.hole");
  world.tick(60);
  assert.match(world.chat(), /Hole 1 added\./);

  /* Une partie qui commence reste dans le chat, même Shop ouvert : c'est la
   * partie, pas un bouton. */
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  world.playMap("p1", "My course");
  world.tick(10);
  assert.match(world.chat(), /Hole 1\/1/);
});
