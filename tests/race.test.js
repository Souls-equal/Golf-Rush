/* La course entre joueurs : la salle d'attente, le départ groupé, les items de
 * sabotage et le classement.
 *
 * Tout passe par le Shop, comme pour un joueur : `race.join` pour entrer dans
 * la salle, `race.item.<id>` pour lancer un item. Aucun raccourci interne.
 */

import test from "node:test";
import assert from "node:assert/strict";

import { createWorld } from "./support/harness.js";

function join(world, id, name, pos) {
  world.addPlayer(id, name, pos || [0.5, 21, 0.5]);
  world.callbacks.onPlayerJoin(id);
  world.tick(2);
}

/**
 * L'id de la balle d'un joueur : la seule identité d'une balle blanche est son
 * étiquette de nom (elle porte le nom de son propriétaire).
 */
function ballOfName(world, name) {
  const tags = new Map();
  for (const entry of world.state.entitySettings) {
    if (entry[1] === "nameTagInfo") tags.set(entry[0], entry[2]);
  }
  for (const [id, tag] of tags) {
    const head = tag && Array.isArray(tag.content) && tag.content[0] ? String(tag.content[0].str) : "";
    if (head === name && world.state.mobs.has(id)) return id;
  }
  return null;
}

/** La dernière étiquette de nom posée sur la balle d'un joueur. */
function tagOf(world, name) {
  let tag = null;
  for (const entry of world.state.entitySettings) {
    if (entry[1] !== "nameTagInfo" || !entry[2] || !Array.isArray(entry[2].content)) continue;
    if (String(entry[2].content[0].str) !== name) continue;
    tag = entry[2];
  }
  return tag;
}

function subtitleOf(tag) {
  if (!tag || !Array.isArray(tag.subtitle)) return "";
  return tag.subtitle.map((part) => String(part.str)).join("");
}

function waitFor(world, pattern, max) {
  let ticks = 0;
  while (!pattern.test(world.text()) && ticks < (max || 600)) {
    world.tick(1);
    ticks++;
  }
  return ticks;
}

/**
 * Un monde avec un sol, une map d'un trou publiée (« Sunset Links », départ
 * [2, 20, 2], trou [10, 20, 10]) et deux joueurs prêts à courir.
 */
function twoRacers() {
  const world = createWorld();
  world.addFloor(-20, 40, -20, 40, 20, "Grass Block");
  join(world, "p1", "Alice", [2.5, 21, 2.5]);
  join(world, "p2", "Bob", [4.5, 21, 4.5]);

  world.callbacks.playerCommand("p1", "/gr new links My course");
  world.buy("p1", "create.tee");
  world.api.setPosition("p1", 10.5, 21, 10.5);
  world.buy("p1", "create.hole");
  world.buy("p1", "create.publish", "Sunset Links");
  /* Publier démarre la manche de validation : on en sort pour pouvoir courir. */
  world.callbacks.playerCommand("p1", "/gr stop");
  world.tick(2);
  return world;
}

/** Les deux joueurs entrent dans la salle d'attente, et le départ tombe. */
function startRace(world) {
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  world.callbacks.onPlayerToggledShopMenu("p2", true);
  world.buy("p1", "race.join", "Sunset Links");
  world.buy("p2", "race.join", "Sunset Links");
  waitFor(world, /Go!/, 500);
}

/** Pose une balle dans le trou : le trou se valide en deux ticks. */
function sink(world, ballId) {
  world.api.setVelocity(ballId, 0, 0, 0);
  world.api.setPosition(ballId, 10.5, 20.5, 10.5);
}

test("two players who join the gate start together, on the same hole", () => {
  const world = twoRacers();
  world.callbacks.onPlayerToggledShopMenu("p1", true);

  world.buy("p1", "race.join", "Sunset Links");
  assert.match(world.shopText(), /Race · Sunset Links · 1 player/, "the gate did not open");

  world.buy("p2", "race.join", "Sunset Links");
  assert.match(world.text(), /Bob joins · 2 players/, "the first player was not told about the second");

  const ticks = waitFor(world, /Go!/, 500);
  assert.ok(ticks < 500, "the countdown never fired");
  assert.match(world.text(), /Race · Sunset Links · 2 players/, "the start line does not name the race");

  /* Une balle chacun, et le kit d'items. */
  const balls = Array.from(world.state.mobs.values()).filter((mob) => mob.type === "NPC");
  assert.equal(balls.length, 2, "one ball per racer, got " + balls.length);
  assert.notEqual(world.api.findItem("p1", "Splash Knockback Potion"), null, "no knockback potion for p1");
  assert.notEqual(world.api.findItem("p2", "Snowdash"), null, "no Snowdash for p2");

  /* Le Shop propose les six items, deux exemplaires chacun. */
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  assert.match(world.shopItem("p1", "race.item.push").description, /^2 left · Blow the ball/);

  /* La place de chacun est écrite sur l'étiquette de sa balle : c'est ce qui
   * fait d'une partie parallèle une course. */
  const alice = tagOf(world, "Alice");
  const bob = tagOf(world, "Bob");
  assert.match(subtitleOf(alice), /1\/2/, "Alice has no race position on her ball");
  assert.match(subtitleOf(bob), /2\/2/, "Bob has no race position on his ball");
});

test("a sabotage item hits the racer just ahead, and warns them", () => {
  const world = twoRacers();
  startRace(world);

  const aliceBall = ballOfName(world, "Alice");
  assert.ok(aliceBall, "Alice has no ball");
  world.api.setVelocity(aliceBall, 0, 0, 0);

  /* Bob est derrière (même trou, aucun coup) : son item vise Alice. */
  world.callbacks.onPlayerToggledShopMenu("p2", true);
  world.buy("p2", "race.item.push");

  assert.match(world.shopText(), /Gust Fan on Alice\./, "the actor was not told who was hit");
  const velocity = world.api.getVelocity(aliceBall);
  const speed = Math.sqrt(velocity[0] * velocity[0] + velocity[2] * velocity[2]);
  assert.ok(speed > 5, "Alice's ball was not blown away: " + speed);
  assert.match(world.text(), /gusted your ball/, "the victim was not warned");

  /* L'item est consommé. */
  assert.match(world.shopItem("p2", "race.item.push").description, /^1 left/);
});

test("an item is not spent when there is nobody to hit", () => {
  const world = twoRacers();
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  world.buy("p1", "race.join", "Sunset Links");
  waitFor(world, /Go!/, 500);

  world.buy("p1", "race.item.pull");
  assert.match(world.shopText(), /You are alone in this race/, "the item was used on nobody");
  assert.match(world.shopItem("p1", "race.item.pull").description, /^2 left/, "the item was spent anyway");
});

test("items are not offered out of a race", () => {
  const world = twoRacers();
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  const entry = world.shopItem("p1", "race.item.freeze");
  assert.ok(entry, "the item does not exist in the shop");
  assert.equal(entry.hidden, true, "a sabotage item is visible out of a race");
  /* Et le clic ne fait rien : ce n'est pas une partie. */
  world.buy("p1", "race.item.freeze");
  assert.match(world.shopText(), /Join a race to use items/);
});

test("arrivals are announced with their place, and the race closes", () => {
  const world = twoRacers();
  startRace(world);

  const aliceBall = ballOfName(world, "Alice");
  assert.ok(aliceBall);
  sink(world, aliceBall);
  waitFor(world, /Alice finishes 1\/2/, 300);
  assert.match(world.text(), /Alice finishes 1\/2/, "the arrival was not announced");

  /* Bob arrive dernier : la course se ferme sur une table. */
  const bobBall = ballOfName(world, "Bob");
  assert.ok(bobBall);
  sink(world, bobBall);
  waitFor(world, /Race over/, 300);
  assert.match(world.text(), /Race over · Sunset Links/, "the race never closed");
  assert.match(world.text(), /1\. Alice/, "no board for the winner");
  assert.match(world.text(), /2\. Bob/, "no board for the second");

  /* Les items rendus par la course s'en vont avec elle. */
  assert.equal(world.api.findItem("p1", "Splash Knockback Potion"), null, "the potion was left behind");
});

test("Ice Cube freezes the ball of the racer ahead", () => {
  const world = twoRacers();
  startRace(world);

  const aliceBall = ballOfName(world, "Alice");
  world.api.setVelocity(aliceBall, 12, 4, -6);

  world.callbacks.onPlayerToggledShopMenu("p2", true);
  world.buy("p2", "race.item.freeze");
  assert.match(world.shopText(), /Ice Cube on Alice/);

  world.tick(3);
  const velocity = world.api.getVelocity(aliceBall);
  assert.equal(velocity[0], 0, "the frozen ball is still moving");
  assert.equal(velocity[1], 0);
  assert.equal(velocity[2], 0);
});

test("Fog Horn hides the arrow to the hole, then gives it back", () => {
  const world = twoRacers();
  startRace(world);
  /* La flèche d'Alice a été posée au départ du trou. */
  const before = world.state.directionArrows.filter((arrow) => arrow.playerId === "p1");
  assert.ok(before.length >= 1, "no arrow before the fog");

  world.callbacks.onPlayerToggledShopMenu("p2", true);
  world.buy("p2", "race.item.fog");
  assert.ok(
    world.state.directionCleared.some((entry) => entry[0] === "p1"),
    "the arrow was not cleared",
  );

  /* 8 s plus tard, elle revient. */
  world.tick(200);
  const after = world.state.directionArrows.filter((arrow) => arrow.playerId === "p1");
  assert.ok(after.length > before.length, "the arrow never came back");
});

test("the sabotage items come back on their own", () => {
  const world = twoRacers();
  startRace(world);

  world.callbacks.onPlayerToggledShopMenu("p2", true);
  world.buy("p2", "race.item.push");
  assert.match(world.shopItem("p2", "race.item.push").description, /^1 left/);

  /* 30 s plus tard, la recharge passe : deux exemplaires de nouveau. */
  world.tick(650);
  world.callbacks.onPlayerToggledShopMenu("p2", true);
  assert.match(world.shopItem("p2", "race.item.push").description, /^2 left/, "the item was never refilled");
});
