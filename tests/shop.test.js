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
import { GEN } from "../src/config.js";
import { spotForSeed } from "../src/core/gen.js";

/* Les noms d'images autorisés : des BLOCS et des ITEMS de Bloxd uniquement,
 * recopiés de `Bloxdy/code-api/BLOCK_NAMES.txt` et `ITEM_NAMES.txt`. Une seule
 * famille d'images dans tout le Shop — jamais d'icône Font Awesome (`fa-…`),
 * jamais d'icône d'effet (`Damage`, `Speed`, …) : la grille doit rester
 * cohérente. Ce test attrape une faute de frappe, qui donnerait une case vide
 * dans le Shop et nulle part ailleurs. */
const VALID_IMAGES = [
  "White Wool",
  "Pine Grass",
  "Grass",
  "Bedrock",
  "Overgrown Grass Block",
  "Overgrown Pine Grass Block",
  "Overgrown Jungle Grass Block",
  "Iron Hoe",
  "Iron Hammer",
  "Wrench",
  "Homing Beacon",
  "Compass",
  "Book",
  "Stick",
  "Snowball",
  "Block of Gold",
  "Finish Block",
];

/** Le bloc solide le plus haut d'une colonne (la végétation ne compte pas). */
function topAt(world, x, z, top) {
  for (let y = top; y >= top - 14; y--) {
    const name = world.api.getBlock(x, y, z);
    /* « Unloaded » n'est pas un bloc : un chunk qu'on n'a pas touché ne dit
     * rien de la hauteur du terrain. */
    if (name === "Air" || name === "Unloaded" || name === GEN.blocks.vegetation) continue;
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

test("the shop has four categories, fourteen holes and free buttons", () => {
  const world = createWorld();
  world.tick(1);

  const categories = Array.from(world.state.categories.keys()).sort();
  assert.equal(categories.join(","), "golf.club,golf.create,golf.play,golf.tune");
  for (const key of categories) assert.ok(world.state.categories.get(key).customTitle, "no title for " + key);

  const holes = Array.from(world.state.shop.values()).filter((entry) => entry.key.indexOf("play.hole.") === 0);
  assert.equal(holes.length, 14, "one button per hole of the main course");
  assert.equal(holes[0].time, undefined);

  /* Aucun article n'a de prix : ce sont des boutons, rien n'est débité. */
  for (const entry of world.state.shop.values()) {
    assert.equal(entry.cost, undefined, "priced item: " + entry.key);
  }

  const zone = world.state.shop.get("golf.create/create.zone");
  assert.ok(zone, "no zone generator button");
  assert.equal(zone.userInput.type, "dropdown");
  assert.equal(Array.from(zone.userInput.dropdownOptions).join(","), "48,64,96,128,192");

  assert.ok(world.state.shop.get("golf.play/play.main"), "no full-course button");
  assert.ok(world.state.shop.get("golf.play/play.practice"));
  assert.ok(world.state.shop.get("golf.club/club.status"));
  assert.ok(world.state.shop.get("golf.tune/tune.chargeMs"));

  /* Les catégories sont décrites, pas vides. */
  for (const key of categories) assert.ok(world.state.categories.get(key).description, "no description for " + key);
});

test("every shop image is a real block or item name", () => {
  const world = createWorld();
  world.addFloor(0, 20, 0, 30, 20, "Grass");
  join(world);
  /* Un article par joueur existe aussi : les deux familles sont vérifiées. */
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  world.buy("p1", "create.new", "links");

  const items = Array.from(world.state.shop.values());
  for (const own of world.state.playerShop.values()) items.push(...Array.from(own.values()));
  assert.ok(items.length > 40, "not enough items to check");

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

test("buying a hole starts the round on that hole", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass");
  join(world);

  assert.equal(world.ballOf("p1"), null);
  world.buy("p1", "play.hole.3");
  world.tick(5);

  assert.match(world.text(), /Hole 3\/14/);
  assert.ok(world.ballOf("p1"), "the hole did not spawn a ball");

  /* Le bouton « Leave » n'apparaît qu'en partie, et il arrête le chrono. */
  assert.equal(world.shopItem("p1", "play.stop").hidden, undefined);
  world.buy("p1", "play.stop");
  assert.match(world.text(), /Round left/);
  assert.equal(world.ballOf("p1"), null);
  assert.equal(world.shopItem("p1", "play.stop").hidden, true);

  /* Le bouton « The main course » démarre au trou 1. */
  world.buy("p1", "play.main");
  world.tick(5);
  assert.match(world.text(), /Hole 1\/14/);
});

test("practice from the shop writes no block and drops a real ball", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass");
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
  world.addFloor(0, 20, 0, 30, 20, "Grass");
  join(world, "p1", [2.5, 21, 2.5]);

  world.buy("p1", "create.new", "links");
  assert.match(world.text(), /Map links created/);

  world.buy("p1", "create.tee");
  assert.match(world.text(), /Tee marked \[2, 20, 2\]/);
  world.api.setPosition("p1", 10.5, 21, 20.5);
  world.buy("p1", "create.hole");
  assert.match(world.text(), /Finish marked \[10, 20, 20\]/);
  world.buy("p1", "create.add", "3");
  assert.match(world.text(), /Hole 1 added to links/);

  /* La liste déroulante du bouton Play est à jour à l'ouverture du Shop. */
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  const mapButton = world.shopItem("p1", "play.map");
  assert.ok(mapButton.userInput, "no map dropdown");
  assert.ok(Array.from(mapButton.userInput.dropdownOptions).join(",").indexOf("links") >= 0);

  world.buy("p1", "play.map", "links · links");
  world.tick(5);
  assert.match(world.text(), /Hole 1\/1/);
  assert.ok(world.ballOf("p1"));
});

test("a player who is not the owner sees no build button", () => {
  const world = createWorld();
  world.api.ownerDbId = "db-p2";
  join(world);

  assert.equal(world.shopItem("p1", "create.zone").hidden, true);
  assert.equal(world.shopItem("p1", "tune.chargeMs").hidden, true);
  world.buy("p1", "create.zone", "48");
  assert.match(world.text(), /Only the world owner/);
  assert.equal(world.state.rectCalls, 0, "a non-owner must not write blocks");
});

test("a tuning button writes the value and updates its own label", () => {
  const world = createWorld();
  join(world);

  world.buy("p1", "tune.chargeMs", "1200");
  assert.match(world.text(), /chargeMs = 1200 \(saved\)/);

  world.callbacks.onPlayerToggledShopMenu("p1", true);
  assert.match(world.shopItem("p1", "tune.chargeMs").description, /^Now 1200 /);
  assert.equal(world.shopItem("p1", "tune.chargeMs").userInput.initialValue, "1200");

  /* Une valeur absurde est refusée, sans casser le Shop. */
  world.buy("p1", "tune.chargeMs", "nope");
  assert.match(world.text(), /Bad value: chargeMs = nope/);
});

test("a generated zone is hills of fairway, written only into loaded chunks", () => {
  const world = createWorld();
  join(world);

  /* Le moteur ne charge un chunk que s'il est demandé, au tick suivant : c'est
   * la règle de Bloxd, et la raison de tout le code de chargement. */
  world.simulateChunks();
  world.buy("p1", "create.zone", "48");
  assert.match(world.text(), /Generating a 48×48 zone/);
  world.tick(400);

  assert.match(world.text(), /Zone ready/);
  /* Tout vient du seed : la première zone libre est le seed 1, et son endroit
   * est `spotForSeed(1)`. Pas de tirage, donc reproductible. */
  assert.match(world.text(), /seed 1/);
  assert.equal(world.state.lostWrites, 0, "blocks were written into unloaded chunks");
  assert.ok(world.state.rectCalls > 0, "nothing was built");

  /* Une zone, c'est du fairway partout, et rien d'autre. */
  const palette = new Set([GEN.blocks.fairway, GEN.blocks.vegetation]);
  const placed = Array.from(world.state.blocks.values());
  assert.ok(placed.every((block) => palette.has(block)), "unexpected block: " + Array.from(new Set(placed)).join(","));
  assert.ok(placed.indexOf(GEN.blocks.fairway) >= 0);
  assert.ok(placed.indexOf(GEN.blocks.vegetation) >= 0);

  /* Pas de trou : c'est au joueur de décider où la map commence et finit. */
  assert.match(world.text(), /created with no hole yet/);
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
  assert.match(world.text(), /Tee painted/);
  assert.equal(world.api.getBlock(cx, south, cz - 20), GEN.blocks.tee, "no Block of Gold under the tee");
  assert.ok(Array.from(world.state.blocks.values()).indexOf(GEN.blocks.grass) >= 0, "no grass apron");

  /* Puis la fin, tout au nord (z = 20) : le chemin qui les relie est tracé à ce
   * moment-là, à partir du seed et des deux positions. */
  const north = topAt(world, cx, cz + 20, Math.floor(pos[1]) + 4);
  assert.ok(north !== null, "no ground at z = 20");
  world.api.setPosition("p1", cx + 0.5, north + 1.05, cz + 20.5);
  world.buy("p1", "create.hole");
  world.tick(120);
  assert.match(world.text(), /Finish painted/);
  assert.match(world.text(), /(straight|curved|S-shaped) path from the tee/);
  assert.match(world.text(), /seed 1/);
  assert.equal(world.api.getBlock(cx, north, cz + 20), GEN.blocks.finish, "no Finish Block");
  const blocks = Array.from(world.state.blocks.values());
  assert.ok(blocks.indexOf(GEN.blocks.green) >= 0, "no jungle-grass green");
  assert.equal(world.state.lostWrites, 0, "a mark was written into an unloaded chunk");

  /* Au milieu, ni le tablier du départ (r6) ni l'anneau du green (r13) ne
   * passent : seul le chemin peut y être. */
  const middle = topAt(world, cx, cz, Math.floor(pos[1]) + 4);
  assert.equal(world.api.getBlock(cx, middle, cz), GEN.blocks.path, "no path between the two marks");

  /* Même relief qu'avant les marques, partout : on a échangé des blocs, pas
   * déplacé le terrain. */
  const after = heights(world, cx, cz + 8, 20, Math.floor(pos[1]) + 4);
  assert.deepEqual(Array.from(after.entries()), Array.from(before.entries()), "the marks moved the terrain");

  /* Enfin le trou : la map devient jouable. */
  world.buy("p1", "create.add", "3");
  assert.match(world.text(), /Hole 1 added to gen-1/);
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  world.buy("p1", "play.map", "gen-1 · Procedural Zone 1");
  world.tick(10);
  assert.match(world.text(), /Hole 1\/1/);
  assert.ok(world.ballOf("p1"), "the marked hole must spawn a ball");
});

test("every selection button carries its own list and its own buy button", () => {
  const world = createWorld();
  world.addFloor(0, 20, 0, 30, 20, "Grass");
  join(world);
  world.buy("p1", "create.new", "alpha");
  world.buy("p1", "create.new", "beta");

  /* Le bouton affiche la map qu'il va utiliser : la map éditée. Plus de
   * sélection invisible à confirmer avant de pouvoir agir. */
  const tee = world.shopItem("p1", "create.tee");
  assert.equal(tee.buyButtonText, "Mark", "the tee button must ask to be pressed");
  assert.equal(tee.userInput.type, "dropdown");
  assert.equal(tee.userInput.initialValue, "beta · beta");
  assert.equal(world.shopItem("p1", "create.select").userInput.initialValue, "beta · beta");

  /* Chaque bouton qui agit sur une map porte la liste, et la liste contient
   * bien les deux maps : on choisit, puis on appuie sur son bouton. */
  for (const key of ["create.select", "create.tee", "create.hole", "create.undo", "create.remove", "create.autopar"]) {
    const entry = world.shopItem("p1", key);
    assert.ok(entry.userInput, "no list on " + key);
    const options = Array.from(entry.userInput.dropdownOptions).join(",");
    assert.ok(options.indexOf("alpha") >= 0 && options.indexOf("beta") >= 0, "options of " + key + ": " + options);
    assert.ok(options.indexOf(entry.userInput.initialValue) >= 0, "initialValue of " + key + " is not in its list");
  }

  /* Le bouton de génération a sa taille sélectionnée et son propre verbe. */
  const zone = world.shopItem("p1", "create.zone");
  assert.equal(zone.buyButtonText, "Generate");
  assert.equal(zone.userInput.initialValue, "128");
  assert.equal(world.shopItem("p1", "create.add").userInput.initialValue, "3");

  /* AUCUN article n'agit au simple fait de dérouler sa liste : sinon on ne
   * peut plus choisir sans lancer l'action. */
  const items = Array.from(world.state.shop.values());
  for (const own of world.state.playerShop.values()) items.push(...Array.from(own.values()));
  for (const entry of items) {
    if (!entry.userInput) continue;
    assert.equal(entry.userInput.autoSubmit, undefined, "autoSubmit on " + entry.key);
  }
});

test("a building button acts on the map named in its own list", () => {
  const world = createWorld();
  world.addFloor(0, 20, 0, 30, 20, "Grass");
  join(world, "p1", [2.5, 21, 2.5]);

  world.buy("p1", "create.new", "alpha");
  world.buy("p1", "create.new", "beta");
  assert.match(world.text(), /Map beta created/);

  /* Le brouillon est sur beta, mais on choisit alpha dans la liste du bouton :
   * c'est alpha qui est marquée, et le bouton suit. */
  world.buy("p1", "create.tee", "alpha · alpha");
  world.tick(30);
  assert.match(world.text(), /Tee marked .*map alpha/);
  assert.equal(world.shopItem("p1", "create.tee").userInput.initialValue, "alpha · alpha");
  assert.equal(world.api.getBlock(2, 20, 2), GEN.blocks.tee, "no Block of Gold on alpha");

  /* Une map disparue ne fait pas planter le Shop : le clic est refusé. */
  world.buy("p1", "create.hole", "ghost · Ghost");
  assert.match(world.text(), /Unknown map: ghost/);
});

test("a button values nothing without its input", () => {
  const world = createWorld();
  world.addFloor(0, 20, 0, 30, 20, "Grass");
  join(world);

  world.buy("p1", "create.zone", "");
  assert.match(world.text(), /Pick a size in the list, then press Generate/);
  assert.equal(world.state.rectCalls, 0, "a zone was generated without a size");

  /* Un nom vide ne crée rien : aucune map, donc les boutons qui en demandent
   * une sont désactivés au lieu de laisser le joueur tourner en rond. */
  world.buy("p1", "create.new", "   ");
  assert.match(world.text(), /Type a map name, then press Create/);
  assert.equal(world.shopItem("p1", "create.select").canBuy, false);
  assert.equal(world.shopItem("p1", "create.tee").canBuy, false);
  assert.equal(world.shopItem("p1", "create.tee").userInput, undefined);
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

    const style = (world.text().match(/(straight|curved|S-shaped) path from the tee/) || [])[1];
    return {
      style,
      blocks: JSON.stringify(Array.from(world.state.blocks.entries()).sort()),
      seed: world.shopItem("p1", "create.seed").userInput.initialValue,
    };
  };

  const first = build(7, 0.1);
  const second = build(7, 0.9);
  assert.ok(first.style, "no path was traced");
  /* Même seed, mêmes positions : les mêmes blocs, au bloc près — alors que
   * `Math.random` a changé entre les deux mondes. */
  assert.equal(second.blocks, first.blocks, "the same seed must rebuild the same world");
  assert.equal(second.style, first.style, "the path shape must not depend on luck");

  /* Un autre seed : un autre endroit, un autre relief. */
  const other = build(8, 0.5);
  assert.notEqual(other.blocks, first.blocks, "another seed must give another terrain");
  assert.notEqual(other.style, undefined);

  /* Le seed reste celui de la map : le bouton propose le suivant, et la map
   * garde le sien. */
  assert.equal(first.seed, "8");
});

test("the seed button takes a number or a word, never a draw", () => {
  const world = createWorld();
  world.addFloor(0, 20, 0, 30, 20, "Grass");
  join(world);

  const button = world.shopItem("p1", "create.seed");
  assert.ok(button, "no seed button");
  assert.equal(button.buyButtonText, "Set");
  assert.equal(button.userInput.type, "text");
  /* Le premier seed libre : 1, aucune map n'existe encore. */
  assert.equal(button.userInput.initialValue, "1");

  world.buy("p1", "create.seed", "golf");
  assert.match(world.text(), /Seed \d+ \(from "golf"\)/);
  const seed = world.shopItem("p1", "create.seed").userInput.initialValue;
  assert.equal(seed, String(world.shopItem("p1", "create.seed").userInput.initialValue));
  assert.notEqual(seed, "1");

  /* Le même mot redonne le même seed, toujours. */
  const twice = world.shopItem("p1", "create.seed").userInput.initialValue;
  world.buy("p1", "create.seed", "42");
  assert.match(world.text(), /Seed 42 /);
  world.buy("p1", "create.seed", "golf");
  assert.equal(world.shopItem("p1", "create.seed").userInput.initialValue, twice);

  /* Un seed vide est refusé, sans casser le Shop. */
  world.buy("p1", "create.seed", "   ");
  assert.match(world.text(), /Type a seed/);
  assert.equal(world.shopItem("p1", "create.seed").userInput.initialValue, twice);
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
   * pour refaire le terrain ailleurs. */
  world.buy("p1", "create.dump");
  assert.match(world.text(), /seed: 42/);
  assert.match(world.text(), /size: 48/);

  /* La map garde son seed ; le bouton propose le suivant (aucun tirage). */
  assert.equal(world.shopItem("p1", "create.seed").userInput.initialValue, "43");
});
