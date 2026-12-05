/*
 * Test de bout en bout du bundle réel.
 *
 * `world-code/worldCode.js` est chargé dans un contexte `vm` avec une fausse
 * `api` : c'est exactement le fichier qui sera collé dans Bloxd, exécuté avec
 * une vraie boucle de ticks. Ce test attrape ce que les tests unitaires ne
 * peuvent pas voir — une fonction d'API mal appelée, un callback qui lève, un
 * état de session qui ne se réinitialise pas — sans avoir à ouvrir le jeu.
 *
 * Limite assumée : la physique est simulée (la balle ne bouge que si le test
 * la déplace). Ce test vérifie la LOGIQUE du jeu, pas le rendu du moteur.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { firstAirCell, randomBallSpawn } from "../src/game/course.js";
import { BALL, COURSES, GEN, MESSAGES } from "../src/config.js";
import { layoutForPlan, planForSeed, polylineLength, spotForSeed } from "../src/core/gen.js";
import { createWorld, flatten } from "./support/harness.js";

test("the bundle loads and defines every expected callback", () => {
  const world = createWorld();
  for (const name of [
    "tick",
    "onPlayerJoin",
    "onPlayerLeave",
    "onPlayerClick",
    "onPlayerClickUp",
    "onPlayerDamagingMob",
    "onPlayerDamagingOtherPlayer",
    "onAttemptKillPlayer",
    "onPlayerAttemptChangeBlock",
    "onPlayerDropItem",
    "onWorldAttemptSpawnMob",
    "onMobDespawned",
    "onBlockStandStart",
    "playerCommand",
  ]) {
    assert.equal(typeof world.callbacks[name], "function", "missing callback: " + name);
  }
});

test("nothing spawns by itself: only the ball (an NPC) may be born", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass Block");
  world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
  world.callbacks.onPlayerJoin("p1");
  world.tick(2);

  /* Le monde refuse tout ce qui n'est pas la balle : animaux, monstres,
   * projectiles, quel que soit leur nom. */
  for (const type of ["Cow", "Zombie", "Pig", "Sheep", "", undefined, null]) {
    assert.equal(world.callbacks.onWorldAttemptSpawnMob(type, 0, 20, 0), "preventSpawn", "a mob got through: " + type);
  }

  /* La balle, elle, est un NPC : sans elle, plus de golf. */
  assert.equal(world.callbacks.onWorldAttemptSpawnMob(BALL.mobType, 0, 20, 0), undefined);
  world.callbacks.playerCommand("p1", "/gr practice");
  world.tick(10);
  assert.ok(world.ballOf("p1"), "practice mode could not spawn the ball");
  assert.equal(world.ballOf("p1").mob.type, BALL.mobType);
});

test("the ball is always white, carries a coloured name tag, and the player gets an arrow", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass Block");
  world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
  world.callbacks.onPlayerJoin("p1");
  world.tick(2);
  assert.match(world.text(), /Welcome/);

  const before = JSON.stringify(Array.from(world.state.blocks.entries()));
  /* Practice mode: a real ball, a real arrow, and NOT a single block written. */
  world.callbacks.playerCommand("p1", "/gr practice");
  world.tick(10);
  assert.equal(JSON.stringify(Array.from(world.state.blocks.entries())), before, "/gr practice must not touch the world");

  const ball = world.ballOf("p1");
  assert.ok(ball, "practice mode did not spawn a ball");

  /* White, and only white: the player's identity never lives in the ball. */
  assert.equal(BALL.block, "White Wool");
  const attachment = world.state.attachments.find((item) => item[0] === ball.id);
  assert.ok(attachment, "the ball has no head block");
  assert.equal(attachment[3].blockName, "White Wool");

  /* A physical body that passes through players, no AI, tiny. */
  const spawnCall = world.state.spawnedWith.find((item) => item[0] === ball.id);
  assert.equal(spawnCall[1].physicsOpts.collidesEntities, false);
  assert.equal(spawnCall[1].physicsOpts.width, BALL.hitbox);
  assert.equal(world.state.scales[0][1], BALL.scale);

  /* The name tag carries the identity instead: owner, hole, strokes, colour. */
  const tag = world.state.entitySettings.filter((item) => item[1] === "nameTagInfo").pop();
  assert.ok(tag, "no name tag on the ball");
  assert.equal(tag[2].content[0].str, "Alice");
  assert.match(tag[2].subtitle[0].str, /Hole 1\/1 · 0 strokes/);
  assert.match(tag[2].border.colour, /^#[0-9a-f]{6}$/i);

  /* The ground arrow points at the ball, in the player's colour. */
  const arrow = world.state.clientOptions.filter((item) => item[1] === "groundArrowPath").pop();
  assert.ok(arrow, "no ground arrow path");
  assert.equal(arrow[2].target[0], world.api.getPosition(ball.id)[0]);
  assert.equal(arrow[2].colour, tag[2].border.colour);

  /* Leaving clears the arrow: a leftover chevron across the map is a bug. */
  world.callbacks.playerCommand("p1", "/gr leave");
  const cleared = world.state.clientOptions.filter((item) => item[1] === "groundArrowPath").pop();
  assert.equal(cleared[2], null);
});

test("a built hole: tee, charge, shot, hole, end of course", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass Block");
  world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
  world.callbacks.onPlayerJoin("p1");

  world.callbacks.playerCommand("p1", "/gr new links My course");
  world.callbacks.playerCommand("p1", "/gr tee"); /* standing on [0,20,0] */
  world.api.setPosition("p1", 10.5, 21, 10.5);
  world.callbacks.playerCommand("p1", "/gr holepos"); /* [10,20,10] */
  /* Les deux marques posent le trou : plus de `/gr add`, plus de bouton. Son par
   * viendra de la manche de validation. */
  assert.match(world.text(), /Hole 1 added\./);

  world.callbacks.playerCommand("p1", "/gr dump");
  assert.match(world.text(), /tee: \[0, 20, 0\]/);
  assert.match(world.text(), /hole: \[10, 20, 10\]/);

  /* Walking onto the tee block starts the round, with no command. */
  world.callbacks.onBlockStandStart("p1", 0, 20, 0, "Grass Block");
  world.tick(5);
  assert.match(world.text(), /Starting "My course"/);
  assert.match(world.text(), /Hole 1\/1/);
  assert.equal(world.state.mobs.size, 1, "the tee must spawn a ball");

  const ball = world.ballOf("p1");
  /* The ball is scattered in a circle around the tee, but stays near it. */
  const pos = ball.mob.pos;
  assert.ok(Math.hypot(pos[0] - 0.5, pos[2] - 0.5) <= 3.5, "ball spawned outside the circle");

  world.callbacks.onPlayerClick("p1", false, 0, 0, 0, "Air", null);
  assert.equal(world.state.bars.filter((bar) => bar[0] === "start").length, 1, "charge bar did not start");
  world.state.clock += 1000;
  world.callbacks.onPlayerClickUp("p1");
  assert.ok(world.state.bars.some((bar) => bar[0] === "stop"), "charge bar was not removed");
  assert.match(world.text(), /Shot 1/);

  const velocity = world.api.getVelocity(ball.id);
  const speed = Math.sqrt(velocity[0] ** 2 + velocity[1] ** 2 + velocity[2] ** 2);
  assert.ok(speed > 25, "the ball was not hit hard enough: " + speed);
  assert.ok(velocity[1] > 0, "the ball must climb (base loft)");

  /* Drop it in the hole: the centre of the marked block. */
  world.api.setVelocity(ball.id, 0, 0, 0);
  world.api.setPosition(ball.id, 10.5, 20.5, 10.5);
  world.tick(2);
  assert.match(world.text(), /Hole 1\/1 in 1/, "the hole was not validated");

  world.tick(40);
  assert.match(world.text(), /Course complete/, "the end of the course never came");
  assert.ok(world.api.getPlayerDbValue("p1", "golfrush.pb.v1.links"), "no personal best saved");
  world.callbacks.playerCommand("p1", "/gr top");
  assert.match(world.text(), /Alice/);
});

test("hitting someone else's ball counts the stroke for its owner", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass Block");
  world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
  world.addPlayer("p2", "Bob", [0.5, 21, 0.5]);
  world.callbacks.onPlayerJoin("p1");
  world.callbacks.onPlayerJoin("p2");
  /* Both play: a spectator cannot push a player's ball. */
  world.callbacks.playerCommand("p1", "/gr practice");
  world.callbacks.playerCommand("p2", "/gr practice");
  world.tick(10);

  const mobs = Array.from(world.state.mobs.keys());
  assert.equal(mobs.length, 2, "one ball per player");
  const ballId = mobs[0];
  const otherId = mobs[1];
  /* Bob stands one block from Alice's ball and three from his own: charging
   * needs his own ball in reach, and the NEAREST ball is Alice's, so the
   * stroke is hers. That is the rule: you swing from your ball, and whichever
   * ball is closest takes the hit. */
  world.api.setPosition(ballId, 10.5, 21, 10.5);
  world.api.setPosition(otherId, 10.5, 21, 13.5);
  world.api.setPosition("p2", 10.5, 21, 9.5);
  const before = world.text().length;
  world.callbacks.onPlayerClick("p2", false, 0, 0, 0, "Air", null);
  world.state.clock += 400;
  world.callbacks.onPlayerClickUp("p2");

  const said = world.text().slice(before);
  assert.match(said, /Your ball was hit by Bob/, "Alice was not told");
  assert.match(said, /\+1 stroke/, "the stroke was not counted for the owner");
  world.callbacks.playerCommand("p1", "/gr status");
  assert.match(world.text(), /1 stroke/);
  assert.ok(world.api.getPosition(ballId), "Alice's ball must still exist");
});

test("water costs a stroke and puts the ball back at the last safe spot", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass Block");
  world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
  world.callbacks.onPlayerJoin("p1");
  world.callbacks.playerCommand("p1", "/gr practice");
  world.tick(10);

  const ball = world.ballOf("p1");
  assert.ok(ball);
  const safe = ball.mob.pos.slice();

  world.setBlock(ball.mob.pos[0], 20, ball.mob.pos[2] + 2, "Water");
  world.api.setPosition(ball.id, ball.mob.pos[0], 21, ball.mob.pos[2] + 2);
  world.tick(2);

  assert.match(world.text(), /Ball lost in water/, "the penalty was not announced");
  assert.match(world.text(), /\+1 stroke/);
  const respawned = world.ballOf("p1");
  assert.ok(respawned, "the penalty removed the ball without replacing it");
  assert.ok(
    Math.abs(respawned.mob.pos[0] - safe[0]) < 2 && Math.abs(respawned.mob.pos[2] - safe[2]) < 2,
    "the ball did not go back to the last safe spot",
  );
});

test("a click with no ball in reach breaks nothing and says so", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass Block");
  world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
  world.callbacks.onPlayerJoin("p1");
  world.callbacks.playerCommand("p1", "/gr practice");
  world.tick(10);

  const ball = world.ballOf("p1");
  world.api.setPosition("p1", 18.5, 21, 18.5);
  world.api.setPosition(ball.id, -10.5, 21, -10.5);

  world.callbacks.onPlayerClick("p1", false, 0, 0, 0, "Air", null);
  world.state.clock += 500;
  world.callbacks.onPlayerClickUp("p1");
  assert.match(world.text(), /Walk to your ball/);
});

test("no charge without a club in hand", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass Block");
  world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
  world.callbacks.onPlayerJoin("p1");
  world.callbacks.playerCommand("p1", "/gr practice");
  world.tick(5);

  const ball = world.ballOf("p1");
  const pos = world.api.getPosition(ball.id);
  world.api.setPosition("p1", pos[0] + 1, 21, pos[2]);

  /* A block in hand is not a club: the bar must not start. */
  world.setHeld("p1", "Dirt");
  world.callbacks.onPlayerClick("p1", false, 0, 0, 0, "Air", null);
  assert.equal(world.state.bars.filter((bar) => bar[0] === "start").length, 0, "the bar started without a club");
  assert.match(world.text(), /Hold a club/);

  /* The same click with a club works. */
  world.setHeld("p1", "Iron Hoe");
  world.callbacks.onPlayerClick("p1", false, 0, 0, 0, "Air", null);
  assert.equal(world.state.bars.filter((bar) => bar[0] === "start").length, 1, "the bar did not start with a club");
});

test("no charge when the player is not next to their own ball", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass Block");
  world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
  world.callbacks.onPlayerJoin("p1");
  world.callbacks.playerCommand("p1", "/gr practice");
  world.tick(5);

  const ball = world.ballOf("p1");
  world.api.setPosition(ball.id, 15.5, 21, 15.5);
  world.api.setPosition("p1", 0.5, 21, 0.5);

  world.callbacks.onPlayerClick("p1", false, 0, 0, 0, "Air", null);
  assert.equal(world.state.bars.filter((bar) => bar[0] === "start").length, 0, "the bar started from 20 blocks away");
  assert.match(world.text(), /Walk to your ball/);

  /* The hint is rate-limited: a second click right away stays quiet. */
  const before = world.text().length;
  world.callbacks.onPlayerClick("p1", false, 0, 0, 0, "Air", null);
  assert.equal(world.text().length, before);
});

test("walking away mid-charge cancels the shot without a stroke", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass Block");
  world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
  world.callbacks.onPlayerJoin("p1");
  world.callbacks.playerCommand("p1", "/gr practice");
  world.tick(5);

  const ball = world.ballOf("p1");
  const pos = world.api.getPosition(ball.id);
  world.api.setPosition("p1", pos[0] + 1, 21, pos[2]);
  world.callbacks.onPlayerClick("p1", false, 0, 0, 0, "Air", null);
  world.state.clock += 900;

  world.api.setPosition("p1", 0.5, 21, 30.5);
  world.callbacks.onPlayerClickUp("p1");

  assert.match(world.text(), /Shot cancelled/);
  assert.deepEqual(Array.from(world.api.getVelocity(ball.id)), [0, 0, 0], "the ball must not move");
  world.callbacks.playerCommand("p1", "/gr status");
  assert.match(world.text(), /0 stroke/);
});

test("clubs only exist during a round, given renamed", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass Block");
  world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
  world.setItems("p1", []); /* empty inventory: nothing to skip */
  world.callbacks.onPlayerJoin("p1");
  world.tick(25);

  /* Hors partie, pas de clubs : on construit, on ne frappe pas. */
  assert.equal(world.state.givenItems.length, 0, "clubs given before a round");

  /* La pratique est une partie : les quatre clubs arrivent au départ. */
  world.callbacks.playerCommand("p1", "/gr practice");
  world.tick(5);
  assert.match(world.text(), /Clubs: Putter, Iron, Driver, Wedge/);

  const given = world.state.givenItems.filter((entry) => entry.playerId === "p1");
  assert.equal(given.length, 4, "the four clubs must be given");
  const names = given.map((entry) => entry.attributes && entry.attributes.customDisplayName).sort();
  assert.deepEqual(names, ["Driver", "Iron", "Putter", "Wedge"]);
  for (const entry of given) {
    assert.ok(entry.attributes.customDescription.length > 10, "no description on " + entry.itemName);
  }
  /* The item itself stays the Bloxd item: renaming must not break the mapping. */
  assert.deepEqual(given.map((entry) => entry.itemName).sort(), ["Homing Beacon", "Iron Hammer", "Iron Hoe", "Wrench"]);

  /* Old plain items can be reissued as named clubs. */
  world.callbacks.playerCommand("p1", "/gr clubs rename");
  assert.ok(world.state.removedItems.length >= 4, "the plain items were not replaced");
  assert.match(world.text(), /Clubs renamed/);

  /* Quitter le parcours range les clubs : l'inventaire redevient celui du
   * constructeur. */
  const before = world.state.removedItems.length;
  world.callbacks.playerCommand("p1", "/gr stop");
  assert.equal(world.state.removedItems.length, before + 4, "the four clubs must be taken back");
  for (const entry of world.state.removedItems.slice(before)) assert.equal(entry.playerId, "p1");
  assert.equal(world.api.findItem("p1", "Iron Hoe"), null, "the putter stayed in the inventory");
});

test("the wind pushes the ball in the air, never on the ground", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass Block");
  world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
  world.callbacks.onPlayerJoin("p1");
  world.callbacks.playerCommand("p1", "/gr practice");
  world.tick(5);

  const ball = world.ballOf("p1");
  const rest = world.api.getPosition(ball.id);

  /* `Math.random = 0.5` → 180°, i.e. a wind blowing toward -X (west). Le vent
   * vit dans le panneau de droite (`RightInfoText`), pas dans le chat : il y
   * reste lisible pendant toute la partie, et rien ne vient couper les coups. */
  const sidebar = () => {
    let value = null;
    for (const [id, option, text] of world.state.clientOptions) {
      if (id === "p1" && option === "RightInfoText") value = text;
    }
    return flatten(value);
  };
  assert.match(sidebar(), /Wind west · [\d.]+ b\/s/);
  assert.ok(world.text().indexOf("Wind:") < 0, "the wind must not be announced in the chat: " + world.text());

  /* On the ground: no push at all. */
  world.api.setVelocity(ball.id, 5, 0, 0);
  world.api.setPosition(ball.id, rest[0], rest[1], rest[2]);
  world.tick(1);
  let v = Array.from(world.api.getVelocity(ball.id));
  assert.equal(v[0], 5, "a rolling ball must not be pushed by the wind");

  /* Sixteen blocks up: full push, toward -X only. */
  world.api.setVelocity(ball.id, 5, 0, 0);
  world.api.setPosition(ball.id, rest[0], rest[1] + 16, rest[2]);
  world.tick(1);
  v = Array.from(world.api.getVelocity(ball.id));
  assert.ok(v[0] < 5, "the wind must slow the ball going against it: " + v[0]);
  assert.ok(Math.abs(v[1]) < 1e-9, "the wind must not change the arc");

  /* White particles carried by the wind: the only visible sign of it. */
  assert.ok(world.state.particles.length > 0, "no wind particles");
  const burst = world.state.particles[world.state.particles.length - 1];
  assert.equal(burst.texture, "drift");
  assert.ok(burst.dir1[0] < 0, "the particles must follow the wind");
  assert.equal(Array.from(burst.colorGradients[0].minColor).slice(0, 3).join(","), "255,255,255");

  /* `/gr wind off` stops the push and the particles, and the panel says so
   * straight away — sans une ligne de plus dans le chat. */
  world.callbacks.playerCommand("p1", "/gr wind off");
  assert.match(sidebar(), /Wind off/);
  const before = world.state.particles.length;
  world.tick(10);
  assert.equal(world.state.particles.length, before, "particles must stop when the wind is off");
});

test("practice can have a hole, placed wherever the player wants", () => {
  const world = createWorld();
  world.addFloor(-40, 20, -40, 40, 20, "Grass Block");
  world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
  world.callbacks.onPlayerJoin("p1");
  world.tick(2);

  /* Sans partie, le bouton n'existe pas : c'est un geste de PRATIQUE. */
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  assert.equal(world.shopItem("p1", "play.hole").hidden, true, "the hole button must not show outside practice");

  world.buy("p1", "play.practice");
  world.tick(5);
  const ball = world.ballOf("p1");
  assert.ok(ball, "practice did not spawn a ball");

  /* En pratique, le bouton est là — et il n'y a pas encore de trou. */
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  assert.equal(world.shopItem("p1", "play.hole").hidden, undefined);
  assert.equal(world.shopItem("p1", "play.hole").customTitle, "Hole here");
  assert.equal(world.shopItem("p1", "play.nohole").hidden, true, "there is no hole to remove yet");

  /* Sans trou, la balle ne se rentre nulle part : la pratique est libre. */
  world.api.setVelocity(ball.id, 0, 0, 0);
  world.api.setPosition(ball.id, 12.5, 20.6, 0.5);
  world.tick(2);
  assert.equal(/Practice hole/.test(world.text()), false, "a practice ball sank with no hole");

  /* Le joueur marche jusqu'où il veut la fin, et pose le trou là — la balle,
   * elle, est restée 12 blocs derrière. */
  world.api.setVelocity(ball.id, 0, 0, 0);
  world.api.setPosition(ball.id, 0.5, 21.6, 0.5);
  world.api.setPosition("p1", 12.5, 21, 0.5);
  world.tick(1);
  world.buy("p1", "play.hole");
  world.tick(1);
  assert.match(world.shopText(), /Hole placed · 12 blocks from your ball\./, "no feedback on the placement: " + world.shopText());
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  assert.equal(world.shopItem("p1", "play.hole").customTitle, "Move the hole", "the button does not become a move");
  assert.equal(world.shopItem("p1", "play.nohole").hidden, undefined, "the hole cannot be removed");

  /* La flèche du trou le montre, et la balle s'y rentre : c'est la fin que le
   * joueur a choisie, sans départ ni parcours. */
  const arrow = world.state.directionArrows[world.state.directionArrows.length - 1];
  assert.equal(arrow.id, "golfrush.hole");
  assert.deepEqual(Array.from(arrow.position), [12.5, 20.5, 0.5]);

  const live = world.ballOf("p1");
  world.api.setVelocity(live.id, 0, 0, 0);
  world.api.setPosition(live.id, 12.5, 20.6, 0.5);
  world.tick(2);
  assert.match(world.text(), /Practice hole · in 0 strokes/, "the ball did not go in: " + world.text());

  /* La balle revient aux pieds du joueur, et la pratique continue. */
  world.tick(45);
  const back = world.ballOf("p1");
  assert.ok(back, "no ball after the practice hole");
  const at = world.api.getPosition(back.id);
  assert.ok(
    Math.abs(at[0] - 12.5) < 4 && Math.abs(at[2] - 0.5) < 4,
    "the ball did not come back to the player: " + at.join(","),
  );
  assert.equal(/Round complete|Course complete/.test(world.text()), false, "a practice hole must not end the round");

  /* Retirer le trou : la flèche s'en va, la balle redevient libre. */
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  world.buy("p1", "play.nohole");
  assert.match(world.shopText(), /Hole removed\./);
  assert.equal(world.shopItem("p1", "play.hole").customTitle, "Hole here");
  assert.equal(world.shopItem("p1", "play.nohole").hidden, true);
  const free = world.ballOf("p1");
  const before = (world.text().match(/Practice hole · in/g) || []).length;
  world.api.setVelocity(free.id, 0, 0, 0);
  world.api.setPosition(free.id, 12.5, 20.6, 0.5);
  world.tick(2);
  const after = (world.text().match(/Practice hole · in/g) || []).length;
  assert.equal(after, before, "the hole still captures after being removed");
});

test("the right panel has a big title, a grey hint, then the round", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass Block");
  world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
  world.callbacks.onPlayerJoin("p1");
  world.tick(2);

  /* Le panneau de droite, morceau par morceau : c'est le seul endroit où les
   * tailles de police se lisent. */
  const panel = () => {
    let value = null;
    for (const [id, option, text] of world.state.clientOptions) {
      if (id === "p1" && option === "RightInfoText") value = text;
    }
    const parts = Array.isArray(value) ? value : [value];
    return parts.filter((part) => part && typeof part === "object");
  };

  /* Le TITRE domine : plus gros que tout le reste, en gras. */
  const title = panel()[0];
  assert.equal(title.str, "Golf Rush");
  assert.equal(title.style.fontWeight, "bold");
  const sizes = panel().map((part) => parseFloat(part.style.fontSize));
  assert.ok(sizes[0] > 0, "the title has no size: " + title.style.fontSize);
  assert.ok(
    sizes.slice(1).every((size) => size < sizes[0]),
    "the title must be bigger than the rest: " + sizes.join(","),
  );

  /* Hors manche, une indication en gris : quoi faire ensuite. */
  const hint = panel().filter((part) => /Open the shop and start a course\./.test(part.str))[0];
  assert.ok(hint, "no hint on the right panel: " + flatten(panel()));
  assert.equal(hint.style.color, MESSAGES.colours.dim, "the hint must be grey");
  assert.equal(parseFloat(hint.style.fontSize), sizes[1], "the hint must be body-sized, not title-sized");

  /* En manche : la map, le trou, les coups — et plus d'indication. La pratique,
   * elle, n'a pas de trou : elle dit de le poser. */
  world.callbacks.playerCommand("p1", "/gr practice");
  world.tick(5);
  assert.match(flatten(panel()), /Practice/);
  assert.match(flatten(panel()), /Place the hole from the Shop/);
  assert.equal(/Open the shop and start a course/.test(flatten(panel())), false, "the hint stayed in a round");

  /* Un coup : le score du panneau suit, sans qu'on rouvre quoi que ce soit. */
  const ball = world.ballOf("p1");
  const pos = world.api.getPosition(ball.id);
  world.api.setPosition("p1", pos[0] + 1, 21, pos[2]);
  world.setHeld("p1", "Iron Hammer");
  world.callbacks.onPlayerClick("p1", false, 0, 0, 0, "Air", null);
  world.state.clock += 900;
  world.callbacks.onPlayerClickUp("p1");
  assert.match(flatten(panel()), /1 stroke · place the hole/, "the panel did not follow the stroke: " + flatten(panel()));

  /* Sortie de manche : l'indication grise revient. */
  world.callbacks.playerCommand("p1", "/gr stop");
  world.tick(2);
  assert.match(flatten(panel()), /Open the shop and start a course\./);
  assert.equal(/Practice/.test(flatten(panel())), false, "the round stayed on the panel");
});

test("each club gives its own power and arc", () => {
  const shoot = (item) => {
    const world = createWorld();
    world.addFloor(-20, 20, -20, 40, 20, "Grass Block");
    world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
    world.callbacks.onPlayerJoin("p1");
    world.callbacks.playerCommand("p1", "/gr practice");
    world.tick(5);
    const ball = world.ballOf("p1");
    const pos = world.api.getPosition(ball.id);
    world.api.setPosition("p1", pos[0] + 1, 21, pos[2]);
    world.setHeld("p1", item);
    world.callbacks.onPlayerClick("p1", false, 0, 0, 0, "Air", null);
    world.state.clock += 900;
    world.callbacks.onPlayerClickUp("p1");
    const v = Array.from(world.api.getVelocity(ball.id));
    const speed = Math.sqrt(v[0] ** 2 + v[1] ** 2 + v[2] ** 2);
    return { speed, loft: speed > 0 ? v[1] / speed : 0, text: world.text() };
  };

  const putter = shoot("Iron Hoe");
  const iron = shoot("Iron Hammer");
  const driver = shoot("Homing Beacon");
  const wedge = shoot("Wrench");

  /* Power: driver > iron > putter. */
  assert.ok(driver.speed > iron.speed && iron.speed > putter.speed, "club power order is wrong: " + [driver.speed, iron.speed, putter.speed]);

  /* Arc: the putter rolls (almost no climb), the wedge goes steeply up. */
  assert.ok(putter.loft < 0.1, "the putter must keep the ball low: " + putter.loft);
  assert.ok(wedge.loft > 0.6, "the wedge must send the ball high: " + wedge.loft);
  assert.ok(wedge.loft > iron.loft && iron.loft > putter.loft, "arc order is wrong");

  /* The club is named in the shot line: the player must see what they used. */
  assert.match(putter.text, /Putter · Shot 1/);
  assert.match(wedge.text, /Wedge · Shot 1/);
});

test("la balle roule après l'atterrissage — et chaque club à sa façon", () => {
  /* Le moteur freine la balle à chaque tick ; le monde lui rend la vitesse que
   * le club entretient (`rollPlan`, `src/core/terrain.js`). On simule donc le
   * moteur : 10 % de vitesse en moins par tick, et la position qui suit.
   *
   * Ce que le joueur voit : un putt continue de rouler longtemps, un coup
   * d'Iron ou de Driver roule « assez beaucoup », et un Wedge pique et
   * s'arrête. */
  const rollOf = function (held, ground) {
    const world = createWorld();
    world.addFloor(-60, 60, -60, 60, 20, ground || "Overgrown Grass Block");
    world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
    world.callbacks.onPlayerJoin("p1");
    world.callbacks.playerCommand("p1", "/gr practice");
    world.tick(5);
    world.setHeld("p1", held);
    const ball = world.ballOf("p1");
    const pos = world.api.getPosition(ball.id);
    world.api.setPosition("p1", pos[0] + 1, 21, pos[2]);
    world.callbacks.onPlayerClick("p1", false, 0, 0, 0, "Air", null);
    world.state.clock += 900;
    world.callbacks.onPlayerClickUp("p1");
    assert.match(world.text(), /Shot 1/, "the shot never happened");

    /* Atterrissage contrôlé : posée sur l'herbe, 12 blocs/s plein +X. */
    world.api.setPosition(ball.id, 0.5, 20.4, 0.5);
    world.api.setVelocity(ball.id, 12, 0, 0);
    for (let i = 0; i < 40; i++) {
      const v = world.api.getVelocity(ball.id);
      world.api.setVelocity(ball.id, v[0] * 0.9, v[1], v[2] * 0.9);
      const at = world.api.getPosition(ball.id);
      world.api.setPosition(ball.id, at[0] + v[0] * 0.05, at[1], at[2] + v[2] * 0.05);
      world.tick(1);
    }
    const at = world.api.getPosition(ball.id);
    return { speed: Math.abs(world.api.getVelocity(ball.id)[0]), travelled: at[0] - 0.5 };
  };

  const putter = rollOf("Iron Hoe");
  const iron = rollOf("Iron Hammer");
  const driver = rollOf("Homing Beacon");
  const wedge = rollOf("Wrench");

  /* Deux secondes après l'atterrissage, le putter roule encore franchement. */
  assert.ok(putter.speed > 2, "le putter doit rouler : " + putter.speed);
  assert.ok(putter.travelled > iron.travelled, "le putter roule plus que l'Iron");
  assert.ok(iron.travelled > wedge.travelled, "l'Iron roule plus que le Wedge");
  assert.ok(driver.travelled > wedge.travelled, "le Driver roule plus que le Wedge");
  assert.ok(wedge.speed < 0.5, "le Wedge pique et s'arrête : " + wedge.speed);

  /* Le sable arrête tout le monde, putter compris : un bunker n'est pas une
   * piste de bowling. */
  const bunker = rollOf("Iron Hoe", "Sand");
  assert.ok(bunker.speed < 0.3, "la balle roule encore dans le bunker : " + bunker.speed);
  assert.ok(bunker.travelled < 5, "le sable arrête la balle en quelques blocs : " + bunker.travelled);

  /* Le PUTT, lui, ne quitte jamais le sol d'un millimètre : la balle est encore
   * posée au tick du coup. Sans le délai de deux ticks qui suit la frappe
   * (`session.launchTicks`), il n'y avait jamais d'atterrissage — donc jamais
   * de roulement, et le putt s'arrêtait au bout de dix blocs. On joue le coup
   * en entier, moteur simulé (gravité, 10 % de vitesse en moins par tick). */
  const putt = function (held) {
    const world = createWorld();
    world.addFloor(-200, 200, -200, 200, 20, "Overgrown Grass Block");
    world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
    world.callbacks.onPlayerJoin("p1");
    world.callbacks.playerCommand("p1", "/gr practice");
    world.tick(5);
    world.setHeld("p1", held);
    const ball = world.ballOf("p1");
    const tee = world.api.getPosition(ball.id);
    world.api.setPosition("p1", tee[0] + 1, 21, tee[2]);
    world.callbacks.onPlayerClick("p1", false, 0, 0, 0, "Air", null);
    world.state.clock += 900;
    world.callbacks.onPlayerClickUp("p1");

    const ground = 20.4;
    let v = world.api.getVelocity(ball.id).slice();
    world.api.setPosition(ball.id, tee[0], ground, tee[2]);
    let p = world.api.getPosition(ball.id).slice();
    const start = p.slice();
    let ticks = 0;
    let rest = 0;
    for (; ticks < 2000 && rest < 10; ticks++) {
      v[1] -= 20 * 0.05;
      if (p[1] <= ground + 0.05) {
        v[0] *= 0.9;
        v[2] *= 0.9;
      }
      p[0] += v[0] * 0.05;
      p[1] += v[1] * 0.05;
      p[2] += v[2] * 0.05;
      if (p[1] < ground) {
        p[1] = ground;
        if (v[1] < 0) v[1] = 0;
      }
      world.api.setPosition(ball.id, p[0], p[1], p[2]);
      world.api.setVelocity(ball.id, v[0], v[1], v[2]);
      world.tick(1);
      v = world.api.getVelocity(ball.id).slice();
      p = world.api.getPosition(ball.id).slice();
      rest = Math.hypot(v[0], v[2]) < 0.6 ? rest + 1 : 0;
    }
    return { travelled: Math.hypot(p[0] - start[0], p[2] - start[2]), ticks };
  };
  const putted = putt("Iron Hoe");
  assert.ok(putted.travelled > 12, "un putt à pleine puissance doit rouler : " + putted.travelled);
  assert.ok(putted.ticks > 60, "et rouler longtemps : " + putted.ticks / 20 + " s");
});

test("the player is never teleported to the ball after a shot", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass Block");
  world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
  world.callbacks.onPlayerJoin("p1");
  world.callbacks.playerCommand("p1", "/gr practice");
  world.tick(5);

  const ball = world.ballOf("p1");
  /* Hit from close, so the ball is in reach of the click. */
  const ballPos = world.api.getPosition(ball.id);
  world.api.setPosition("p1", ballPos[0] + 1, 21, ballPos[2]);
  world.callbacks.onPlayerClick("p1", false, 0, 0, 0, "Air", null);
  world.state.clock += 900;
  world.callbacks.onPlayerClickUp("p1");
  assert.match(world.text(), /Shot 1/);

  /* The ball lands 300 blocks away, the player stays where they are: walking
   * to the ball is part of the game, there is no auto-follow teleport. */
  world.api.setVelocity(ball.id, 0, 0, 0);
  world.api.setPosition(ball.id, 300.5, 21, 300.5);
  world.api.setPosition("p1", 0.5, 21, 0.5);
  world.tick(20);

  const player = world.api.getPosition("p1");
  assert.deepEqual(player, [0.5, 21, 0.5], "the player must walk, not be teleported");
});

test("la flèche du HUD montre la fin du parcours en cours, et rien d'autre", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass Block");
  world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
  world.callbacks.onPlayerJoin("p1");

  world.callbacks.playerCommand("p1", "/gr new links My course");
  world.callbacks.playerCommand("p1", "/gr tee");
  world.api.setPosition("p1", 10.5, 21, 10.5);
  world.callbacks.playerCommand("p1", "/gr holepos");
  world.callbacks.playerCommand("p1", "/gr add 3");
  world.callbacks.playerCommand("p1", "/gr start links");
  world.tick(5);

  /* Pendant le trou, la flèche pointe le trou qu'on joue — la fin de CE
   * parcours — sans distance ni nom de map. */
  const arrow = world.state.directionArrows.pop();
  assert.ok(arrow, "no HUD arrow during the hole");
  assert.equal(arrow.id, "golfrush.hole");
  assert.equal(arrow.text, "Hole");
  assert.equal(arrow.showDistance, false);
  assert.equal(Array.from(arrow.position).join(","), "10.5,20.5,10.5");

  /* Trou joué : la partie se termine, la flèche s'en va, et personne ne dit
   * au joueur d'aller au parcours suivant. */
  const ball = world.ballOf("p1");
  world.api.setVelocity(ball.id, 0, 0, 0);
  world.api.setPosition(ball.id, 10.5, 20.5, 10.5);
  world.tick(2);
  world.tick(40);
  assert.match(world.text(), /Course complete/);
  assert.doesNotMatch(world.text(), /Next:/);
  assert.ok(
    world.state.directionCleared.some((entry) => entry[0] === "p1" && entry[1] === "golfrush.hole"),
    "the hole arrow was not cleared at the end of the course",
  );
  assert.equal(
    world.state.directionArrows.filter((entry) => entry.playerId === "p1" && entry.id === "golfrush.hole" && entry.text !== "Hole").length,
    0,
    "the arrow pointed at something else than the hole",
  );
});

test("a zone is plain hills of fairway, and the player places the tee and the hole", () => {
  const world = createWorld();
  world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
  world.callbacks.onPlayerJoin("p1");

  world.callbacks.playerCommand("p1", "/gr random 48");
  assert.match(world.text(), /Generating a 48×48 zone · seed 1/);
  world.tick(200);
  assert.match(world.text(), /Zone ready/);
  assert.ok(world.state.rectCalls > 0, "no rect was placed");

  /* Fairway and its vegetation — nothing else: no rough, no green, no
   * corridor, and no tree either. The forest comes later, once the player has
   * finished painting the normal grass (`src/game/forest.js`). */
  const palette = new Set([GEN.blocks.rough, GEN.blocks.vegetation]);
  const placed = [...world.state.blocks.values()];
  assert.ok(placed.every((block) => palette.has(block)), "unexpected block in the zone: " + [...new Set(placed)].join(","));
  for (const block of palette) assert.ok(placed.includes(block), "missing block: " + block);
  for (const kind of GEN.trees.species) {
    assert.equal(placed.indexOf(kind.log), -1, "a tree was planted before the grass: " + kind.log);
    assert.equal(placed.indexOf(kind.leaves), -1, "a tree was planted before the grass: " + kind.leaves);
  }
  assert.doesNotMatch(world.text(), /trees/);

  /* The seed alone decides where the zone is: seed 1 is at `spotForSeed(1)`.
   * No `Math.random` is involved, so this is reproducible. */
  const centre = spotForSeed(1);
  const pos = world.api.getPosition("p1");
  assert.equal(Math.floor(pos[0]), centre[0]);
  assert.equal(Math.floor(pos[2]), centre[2]);
  assert.ok(pos[1] > centre[1] && pos[1] <= centre[1] + 5.5, "spawn Y out of the hills: " + pos[1]);

  /* The map exists, with NO hole: the player decides where it starts and ends. */
  assert.match(world.text(), /mark the tee, then the hole/);
  world.callbacks.playerCommand("p1", "/gr maps");
  /* The map list shows the name, never the internal id. */
  assert.match(world.text(), /Procedural Zone 1/);
  assert.equal(/gen-\d/.test(world.text()), false, "the internal id leaked into the chat");

  /* Mark the tee where the player landed: Block of Gold + grass apron. */
  world.callbacks.playerCommand("p1", "/gr tee");
  world.tick(30);
  assert.match(world.text(), /Tee marked\./);
  const tee = [Math.floor(pos[0]), Math.floor(pos[1] - 0.5), Math.floor(pos[2])];
  assert.equal(world.api.getBlock(tee[0], tee[1], tee[2]), GEN.blocks.tee, "no Block of Gold under the tee");
  assert.ok(
    [...world.state.blocks.values()].indexOf(GEN.blocks.fairway) >= 0,
    "no grass apron around the tee",
  );

  /* Walk 20 blocks north and mark the finish. */
  const holeX = centre[0];
  const holeZ = centre[2] + 20;
  let surface = null;
  for (let y = Math.floor(pos[1]) + 4; y >= Math.floor(pos[1]) - 6; y--) {
    const name = world.api.getBlock(holeX, y, holeZ);
    if (name !== "Air" && name !== GEN.blocks.vegetation) {
      surface = y;
      break;
    }
  }
  assert.ok(surface !== null, "no ground 20 blocks north");
  world.api.setPosition("p1", holeX + 0.5, surface + 1.05, holeZ + 0.5);

  world.callbacks.playerCommand("p1", "/gr holepos");
  world.tick(60);
  /* Départ + trou marqués : le trou est posé dans la même foulée. */
  assert.match(world.text(), /Hole 1 added\./);
  assert.equal(world.api.getBlock(holeX, surface, holeZ), GEN.blocks.finish, "no Finish Block");
  assert.ok([...world.state.blocks.values()].indexOf(GEN.blocks.green) >= 0, "no jungle-grass green");
  assert.ok([...world.state.blocks.values()].indexOf(GEN.blocks.fairway) >= 0, "no grass ring");

  /* La bande part du départ : elle ne doit pas repeindre la colonne du bloc
   * d'or, sinon la marque disparaît sous l'herbe du chemin. */
  assert.equal(world.api.getBlock(tee[0], tee[1], tee[2]), GEN.blocks.tee, "the path painted over the gold tee");

  /* The relief did not move: the surface of the hole is still where it was. */
  const underFinish = world.api.getBlock(holeX, surface - 1, holeZ);
  assert.notEqual(underFinish, "Air", "the finish block floats");

  /* Le trou est déjà posé : la map est jouable. */
  assert.equal(world.lobbyJson().filter((c) => c.name === "Procedural Zone 1")[0].holes.length, 1);

  world.api.setPosition("p1", centre[0] + 0.5, centre[1] + 3, centre[2] + 0.5);
  world.callbacks.onBlockStandStart("p1", tee[0], tee[1], tee[2], GEN.blocks.tee);
  world.tick(10);
  assert.match(world.text(), /Starting "Procedural Zone 1"/);
  assert.ok(world.ballOf("p1"), "the marked hole must spawn a ball");
});

test("publishing a map plays it, and its par is the round minus one", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass Block");
  world.addPlayer("p1", "Alice", [2.5, 21, 2.5]);
  world.callbacks.onPlayerJoin("p1");
  world.tick(2);

  /* Un trou : le départ et le trou marqués suffisent (plus de bouton « Add the
     hole »). Son par est provisoire tant que la map n'a pas été jouée. */
  world.callbacks.playerCommand("p1", "/gr new links My course");
  world.callbacks.playerCommand("p1", "/gr tee");
  world.api.setPosition("p1", 10.5, 21, 10.5);
  world.callbacks.playerCommand("p1", "/gr holepos");
  assert.match(world.text(), /Hole 1 added\./);
  const saved = () => world.lobbyJson().filter((c) => c.id === "links")[0];
  assert.equal(saved().holes[0].par, 3, "the par is provisional until the map is played");

  /* Publier = jouer : la manche de validation démarre toute seule. */
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  world.buy("p1", "create.publish", "Sunset Links");
  world.tick(5);
  assert.match(world.text(), /New course: Sunset Links/);
  assert.match(world.text(), /Hole 1\/1 .* Sunset Links/);
  const ball = world.ballOf("p1");
  assert.ok(ball, "publishing did not start the validation round");

  /* Des coups, sans quitter le sol : la balle est reposée au départ après
   * chaque frappe pour que la manche reste propre. */
  for (let i = 0; i < 3; i++) {
    const at = world.api.getPosition(ball.id);
    world.callbacks.onPlayerClick("p1", false, 0, 0, 0, "Air", null);
    world.state.clock += 400;
    world.callbacks.onPlayerClickUp("p1");
    world.tick(1);
    world.api.setVelocity(ball.id, 0, 0, 0);
    world.api.setPosition(ball.id, at[0], at[1], at[2]);
    world.tick(1);
  }

  /* La balle tombe dans le trou : la manche se termine, et le par de la map
   * devient le total joué moins un coup. */
  world.api.setVelocity(ball.id, 0, 0, 0);
  world.api.setPosition(ball.id, 10.5, 20.5, 10.5);
  world.tick(60);
  const done = /Course complete · (\d+) strokes/.exec(world.text());
  assert.ok(done, "the validation round never finished: " + world.text().split("\n").slice(-4).join(" | "));
  const strokes = Number(done[1]);
  assert.equal(saved().holes[0].par, strokes - 1, "the par is not the round minus one");
  assert.match(world.text(), /Par set to \d+\./);

  /* La map garde ce par après la manche : c'est lui qui rend les maps
   * comparables, et il est écrit dans la base du lobby. */
  assert.equal(saved().holes[0].par, strokes - 1);
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  /* La case de la map dit ce qu'elle contient : un trou, et son par. */
  const mapCase = world.courseCase("p1", "Sunset Links");
  assert.ok(mapCase, "the map has no case in Play");
  assert.match(mapCase.description, /1 hole · par \d+/);
});

test("a ball that lands on the fairway keeps 40 % of its speed", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, GEN.blocks.rough);
  world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
  world.callbacks.onPlayerJoin("p1");
  world.callbacks.playerCommand("p1", "/gr practice");
  world.tick(10);
  const ball = world.ballOf("p1");
  assert.ok(ball);

  /* En vol : rien ne freine. */
  world.api.setPosition(ball.id, 0.5, 26, 0.5);
  world.api.setVelocity(ball.id, 20, -2, 0);
  world.tick(1);
  /* Le vent pousse un peu (la balle est en l'air) : on tolère. */
  assert.ok(Math.abs(world.api.getVelocity(ball.id)[0] - 20) < 0.1, "the air slowed the ball down");

  /* Elle touche le fairway : la vitesse horizontale est divisée par 2.5. */
  world.api.setPosition(ball.id, 0.5, 21, 0.5);
  world.api.setVelocity(ball.id, 20, 0, 0);
  world.tick(1);
  const landed = world.api.getVelocity(ball.id)[0];
  assert.ok(Math.abs(landed - 8) < 0.4, "the fairway did not take the power: " + landed);

  /* Elle roule : elle garde ce qui lui reste. */
  world.tick(1);
  assert.ok(Math.abs(world.api.getVelocity(ball.id)[0] - 8) < 0.4, "the roll was slowed down again");
});

test("a ball resting in a tree is dropped on the ground", () => {
  const world = createWorld();
  world.addFloor(-10, 10, -10, 10, 20, "Grass Block");
  world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
  world.callbacks.onPlayerJoin("p1");
  world.callbacks.playerCommand("p1", "/gr practice");
  world.tick(10);
  const ball = world.ballOf("p1");
  assert.ok(ball);

  /* Un arbre : deux troncs, une cime de feuilles. */
  const species = GEN.trees.species[0];
  world.setBlock(3, 21, 3, species.log);
  world.setBlock(3, 22, 3, species.log);
  world.setBlock(3, 23, 3, species.leaves);

  /* La balle vole, puis s'arrête DANS les feuilles. */
  world.api.setVelocity(ball.id, 5, 0, 0);
  world.tick(1);
  world.api.setPosition(ball.id, 3.5, 23.5, 3.5);
  world.api.setVelocity(ball.id, 0, 0, 0);
  world.tick(30);

  const pos = world.api.getPosition(ball.id);
  assert.ok(pos[1] < 23, "the ball is still in the tree: " + pos.join(","));
  assert.match(world.chat(), /Ball dropped out of the tree\./);
  const under = world.api.getBlock(Math.floor(pos[0]), Math.floor(pos[1]) - 1, Math.floor(pos[2]));
  assert.equal(under, "Grass Block", "the ball did not land on the ground: " + under);
});

test("\"Bring my ball\" refuses to put the ball next to the hole", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass Block");
  world.addPlayer("p1", "Alice", [2.5, 21, 2.5]);
  world.callbacks.onPlayerJoin("p1");
  world.tick(2);

  world.callbacks.playerCommand("p1", "/gr new links My course");
  world.callbacks.playerCommand("p1", "/gr tee"); /* [2, 20, 2] */
  world.api.setPosition("p1", 10.5, 21, 10.5);
  world.callbacks.playerCommand("p1", "/gr holepos"); /* [10, 20, 10] */

  /* La manche démarre en montant sur le départ. */
  world.callbacks.onBlockStandStart("p1", 2, 20, 2, GEN.blocks.tee);
  world.tick(5);
  const ball = world.ballOf("p1");
  assert.ok(ball, "the round did not start");

  /* Loin du trou : le bouton marche, pour un coup. */
  world.callbacks.onPlayerToggledShopMenu("p1", true);
  world.api.setPosition("p1", 4.5, 21, 4.5);
  world.buy("p1", "util.ball");
  assert.match(world.shopText(), /Ball brought to your feet/);
  /* La balle est reposée : c'est une nouvelle entité, on la relit. */
  const near = world.api.getPosition(world.ballOf("p1").id);
  assert.equal(Math.floor(near[0]), 4, "the ball did not follow the player");

  /* Collé au trou : refusé, la balle ne bouge pas. */
  const before = world.api.getPosition(world.ballOf("p1").id);
  world.api.setPosition("p1", 11.5, 21, 10.5);
  world.buy("p1", "util.ball");
  assert.match(world.shopText(), /Too close to the hole\./);
  const after = world.api.getPosition(world.ballOf("p1").id);
  assert.equal(after[0], before[0], "the ball was teleported next to the hole");
  assert.equal(after[1], before[1]);
  assert.equal(after[2], before[2]);

  /* À deux blocs pile du trou : accepté (c'est la limite). */
  world.api.setPosition("p1", 12.5, 21, 10.5);
  world.buy("p1", "util.ball");
  assert.match(world.shopText(), /Ball brought to your feet/);
});

test("the ball spawn point is random, in a circle, and always in air", () => {
  const hole = { tee: [0, 20, 0], hole: [20, 20, 20], par: 3 };
  /* A column of stone up to y=22, then air: the ball must climb to 23. */
  const stone = (x, y) => (y <= 22 ? "Stone" : "Air");
  assert.deepEqual(firstAirCell([0, 21, 0], stone, 40), [0, 23, 0]);

  const spawn = randomBallSpawn(hole, 3, () => 0.5);
  assert.ok(spawn, "no spawn point");
  assert.ok(Math.hypot(spawn[0] - 0.5, spawn[2] - 0.5) <= 3.05, "spawn outside the circle");
  assert.deepEqual(randomBallSpawn(hole, 3, () => 0.5, (x, y) => (y <= 21 ? "Stone" : "Air"))[1], 22.6);
  /* No free cell at all: fall back to the middle of the tee, never to null. */
  assert.ok(randomBallSpawn(hole, 3, () => 0.5, () => "Stone"));
});

test("no map is written by hand: everything comes from a seed", () => {
  /* Plus un seul trou dans la config : c'est ce qui rend le jeu exportable. La
   * table reste vide, et le parcours vient du code. */
  assert.equal(COURSES.length, 0, "a hand-built map is still in the config");

  /* Le parcours généré, lui, ne dépend que du seed : mêmes trous, mêmes pars,
   * mêmes routes. */
  const plan = planForSeed(7, 256);
  const layout = layoutForPlan(plan);
  assert.equal(layout.length, GEN.course.holes, "a generated map must have its holes");
  const again = layoutForPlan(planForSeed(7, 256));
  assert.deepEqual(layout.map((hole) => hole.tee.join(",")), again.map((hole) => hole.tee.join(",")));
  assert.deepEqual(layout.map((hole) => hole.hole.join(",")), again.map((hole) => hole.hole.join(",")));
  for (const hole of layout) {
    assert.equal(hole.tee.length, 3);
    assert.equal(hole.hole.length, 3);
    /* Le par est DOUBLÉ (un « par 4 » se jouait en huit coups) : 6 → 14. */
    assert.ok(hole.par >= 6 && hole.par <= 14, "par hors bornes: " + hole.par);
    assert.equal(hole.par % 2, 0, "par impair: " + hole.par);
    /* Un vrai parcours : la route fait le tour du green (120° de spirale), donc
     * bien plus long que la ligne droite — et elle serpente par-dessus. */
    const straight = Math.hypot(hole.tee[0] - hole.hole[0], hole.tee[2] - hole.hole[2]);
    assert.ok(straight > 100, "a generated hole is too short: " + Math.round(straight));
    assert.ok(polylineLength(hole.route) > straight * 1.2, "the route is a straight line");
  }
  /* Deux trous n'ont jamais la même route. */
  const shapes = layout.map((hole) => hole.route.map((point) => point.map(Math.round).join(",")).join("|"));
  assert.equal(new Set(shapes).size, shapes.length, "two holes share the same route");
});

test("owner-only commands are refused to others", () => {
  const world = createWorld();
  world.api.ownerDbId = "db-owner";
  world.addFloor(-20, 20, -20, 40, 20, "Grass Block");
  world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
  world.callbacks.onPlayerJoin("p1");
  world.callbacks.playerCommand("p1", "/gr set maxSpeed 99");
  assert.match(world.text(), /Only the world owner/);
  world.callbacks.playerCommand("p1", "/gr autopar");
  assert.match(world.text(), /Only the world owner/);
});

test("no internal error is logged during a round", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass Block");
  world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
  world.callbacks.onPlayerJoin("p1");
  world.callbacks.playerCommand("p1", "/gr practice");
  world.tick(120);
  world.callbacks.playerCommand("p1", "/gr status");
  world.callbacks.playerCommand("p1", "/gr help");
  world.callbacks.playerCommand("p1", "/gr settings");
  world.callbacks.playerCommand("p1", "/gr maps");
  world.callbacks.playerCommand("p1", "/gr pos");
  world.callbacks.playerCommand("p1", "/gr autopar");
  world.tick(20);
  world.callbacks.playerCommand("p1", "/gr stop");
  world.tick(20);

  const errors = world.state.messages.filter((message) => /\[log\]|Error|undefined|\[object Object\]/.test(message));
  assert.deepEqual(errors, [], "in-game errors:\n" + errors.join("\n"));
});
