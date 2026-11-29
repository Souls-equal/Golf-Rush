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
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { firstAirCell, randomBallSpawn } from "../src/game/course.js";
import { BALL, COURSES, GEN } from "../src/config.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BUNDLE = path.join(ROOT, "world-code", "worldCode.js");

function flatten(parts) {
  if (parts === null || parts === undefined) return "";
  if (typeof parts === "string") return parts;
  if (Array.isArray(parts)) return parts.map(flatten).join("");
  if (typeof parts === "object") return String(parts.str === undefined ? "" : parts.str);
  return String(parts);
}

/** Un monde Bloxd minimal mais suffisant pour jouer un trou. */
function createWorld() {
  const state = {
    clock: 1_000_000,
    blocks: new Map(),
    players: new Map(),
    mobs: new Map(),
    nextId: 1,
    messages: [],
    sounds: [],
    bars: [],
    lobbyDb: new Map(),
    playerDb: new Map(),
    scales: [],
    attachments: [],
    defaultSettings: [],
    /* What players are told to look at: `groundArrowPath` and name tags. */
    clientOptions: [],
    entitySettings: [],
    directionArrows: [],
    directionCleared: [],
    particles: [],
    givenItems: [],
    removedItems: [],
    rectCalls: 0,
    random: 0.5,
    spawnedWith: [],
  };

  const key = (x, y, z) => Math.floor(x) + "," + Math.floor(y) + "," + Math.floor(z);

  const entity = (id) => state.players.get(id) || state.mobs.get(id) || null;

  const api = {
    /* null = monde local sans propriétaire : tout le monde peut régler.
     * Un test dédié vérifie le cas « vrai » propriétaire. */
    ownerDbId: null,

    log(message) {
      state.messages.push("[log] " + message);
    },

    /* --- base --- */
    getLobbyDbValue(k) {
      return state.lobbyDb.has(k) ? state.lobbyDb.get(k) : null;
    },
    setLobbyDbValue(k, v) {
      state.lobbyDb.set(k, v);
    },
    getPlayerDbValue(playerId, k) {
      const bucket = state.playerDb.get(playerId);
      return bucket && bucket.has(k) ? bucket.get(k) : null;
    },
    setPlayerDbValue(playerId, k, v) {
      if (!state.playerDb.has(playerId)) state.playerDb.set(playerId, new Map());
      state.playerDb.get(playerId).set(k, v);
    },
    getPlayerDbId(playerId) {
      return "db-" + playerId;
    },

    /* --- joueurs / entités --- */
    getPlayerIds() {
      return Array.from(state.players.keys());
    },
    playerIsInGame(id) {
      return state.players.has(id);
    },
    getEntityName(id) {
      const found = entity(id);
      return found ? found.name : String(id);
    },
    getPosition(id) {
      const found = entity(id);
      return found ? found.pos.slice() : null;
    },
    setPosition(id, x, y, z) {
      const found = entity(id);
      if (!found) return;
      if (Array.isArray(x)) found.pos = [x[0], x[1], x[2]];
      else found.pos = [x, y, z];
    },
    getVelocity(id) {
      const found = entity(id);
      return found ? found.vel.slice() : [0, 0, 0];
    },
    setVelocity(id, x, y, z) {
      const found = entity(id);
      if (!found) return;
      if (Array.isArray(x)) found.vel = [x[0], x[1], x[2]];
      else found.vel = [x, y, z];
    },
    checkValid(id) {
      return !!entity(id);
    },
    getPlayerFacingInfo(id) {
      const found = entity(id);
      return { camPos: found ? found.pos.slice() : [0, 0, 0], dir: (found && found.facing) || [0, 0, 1], angleDir: {}, moveHeading: 0 };
    },
    isPlayerCrouching() {
      return false;
    },
    /* --- inventaire : les clubs sont des items tenus --- */
    getHeldItem(playerId) {
      const found = state.players.get(playerId);
      return found && found.held ? { name: found.held, amount: 1 } : null;
    },
    findItem(playerId, itemName) {
      const found = state.players.get(playerId);
      if (!found) return null;
      const index = found.items.indexOf(itemName);
      return index < 0 ? null : index;
    },
    setBlockRect(p1, p2, blockName) {
      state.rectCalls++;
      const x1 = Math.min(p1[0], p2[0]);
      const x2 = Math.max(p1[0], p2[0]);
      const y1 = Math.min(p1[1], p2[1]);
      const y2 = Math.max(p1[1], p2[1]);
      const z1 = Math.min(p1[2], p2[2]);
      const z2 = Math.max(p1[2], p2[2]);
      for (let x = x1; x <= x2; x++) {
        for (let y = y1; y <= y2; y++) {
          for (let z = z1; z <= z2; z++) state.blocks.set(key(x, y, z), blockName);
        }
      }
    },
    giveItem(playerId, itemName, amount, attributes) {
      const found = state.players.get(playerId);
      if (!found) return 0;
      found.items.push(itemName);
      state.givenItems.push({ playerId, itemName, attributes: attributes || null });
      return amount || 1;
    },
    removeItemName(playerId, itemName, amount) {
      const found = state.players.get(playerId);
      if (!found) return;
      const index = found.items.indexOf(itemName);
      if (index >= 0) found.items.splice(index, 1);
      state.removedItems.push({ playerId, itemName, amount });
    },
    /* --- particules --- */
    playParticleEffect(opts) {
      state.particles.push(opts);
    },
    setHealth() {},
    applyEffect() {},

    /* --- blocs --- */
    getBlock(x, y, z) {
      const name = state.blocks.get(key(x, y, z));
      return name === undefined ? "Air" : name;
    },
    setBlock(x, y, z, name) {
      state.blocks.set(key(x, y, z), name);
    },
    blockNameToBlockId(name) {
      return name ? 1 : 0;
    },

    /* --- mobs --- */
    setDefaultMobSetting(type, setting, value) {
      state.defaultSettings.push([type, setting, value]);
    },
    attemptSpawnMob(type, x, y, z, opts) {
      const id = "mob" + state.nextId++;
      state.mobs.set(id, { name: type, pos: [x, y, z], vel: [0, 0, 0], type });
      state.spawnedWith.push([id, opts || null]);
      return id;
    },
    despawnMob(id) {
      state.mobs.delete(id);
    },
    setLifeformScale(id, scale) {
      state.scales.push([id, scale]);
    },
    setMobAiState() {},
    setTargetedPlayerSettingForEveryone(entityId, setting, value) {
      state.entitySettings.push([entityId, setting, value]);
    },
    /* Client options: `groundArrowPath` is the ground arrow. A test that can
     * read this list checks the arrow the player actually sees. */
    setClientOption(playerId, option, value) {
      state.clientOptions.push([playerId, option, value]);
    },
    setClientOptions(playerId, options) {
      for (const key in options) state.clientOptions.push([playerId, key, options[key]]);
    },
    /* HUD chevron: `setDirectionArrow(playerId, id, position, text,
     * showDistance, style)`. It persists until cleared. */
    setDirectionArrow(playerId, id, position, text, showDistance, style) {
      state.directionArrows.push({ playerId, id, position, text, showDistance, style });
    },
    clearDirectionArrow(playerId, id) {
      state.directionCleared.push([playerId, id]);
    },
    updateEntityNodeMeshAttachment(id, node, type, opts) {
      state.attachments.push([id, node, type, opts]);
    },

    /* --- interface --- */
    sendMessage(playerId, parts) {
      state.messages.push(flatten(parts));
    },
    broadcastMessage(parts) {
      state.messages.push(flatten(parts));
    },
    sendFlyingMiddleMessage(playerId, parts) {
      state.messages.push(flatten(parts));
    },
    playSound(playerId, name) {
      state.sounds.push(name);
    },
    initiateMiddleScreenBar(playerId, durationMs) {
      state.bars.push(["start", playerId, durationMs]);
    },
    removeMiddleScreenBar(playerId) {
      state.bars.push(["stop", playerId]);
    },
  };

  /* `Math.random` contrôlé : le vent est tiré au hasard, les tests doivent
   * savoir dans quel sens il souffle. */
  const math = Object.create(Math);
  math.random = () => state.random;

  const sandbox = {
    api,
    Math: math,
    /* Horloge contrôlée : c'est elle qui décide la puissance d'un coup. */
    Date: { now: () => state.clock },
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(BUNDLE, "utf8"), sandbox, { filename: "worldCode.js" });

  return {
    api,
    state,
    callbacks: sandbox,
    addPlayer(id, name, pos) {
      state.players.set(id, {
        name,
        pos: pos.slice(),
        vel: [0, 0, 0],
        facing: [0, 0, 1],
        /* Holding the Iron by default keeps every other test about golf, not
         * about inventory. */
        held: "Iron Hammer",
        items: ["Iron Hammer", "Iron Hoe", "Homing Beacon", "Wrench"],
      });
    },
    setHeld(playerId, itemName) {
      const found = state.players.get(playerId);
      if (found) found.held = itemName;
    },
    setItems(playerId, items) {
      const found = state.players.get(playerId);
      if (found) found.items = items.slice();
    },
    addFloor(x0, x1, z0, z1, y, block) {
      for (let x = x0; x <= x1; x++) {
        for (let z = z0; z <= z1; z++) state.blocks.set(key(x, y, z), block);
      }
    },
    setBlock(x, y, z, block) {
      state.blocks.set(key(x, y, z), block);
    },
    /** First cell holding this block, by name. */
    findBlock(name) {
      for (const [k, v] of state.blocks) {
        if (v !== name) continue;
        return k.split(",").map(Number);
      }
      return null;
    },
    tick(times) {
      for (let i = 0; i < (times || 1); i++) {
        state.clock += 50;
        sandbox.tick();
      }
    },
    text() {
      return state.messages.join("\n");
    },
    ballOf(playerId) {
      for (const [id, mob] of state.mobs) {
        if (mob.type === "NPC") return { id, mob };
      }
      return null;
    },
  };
}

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
    "onMobDespawned",
    "onBlockStandStart",
    "playerCommand",
  ]) {
    assert.equal(typeof world.callbacks[name], "function", "missing callback: " + name);
  }
});

test("the ball is always white, carries a coloured name tag, and the player gets an arrow", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass");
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
  world.addFloor(-20, 20, -20, 40, 20, "Grass");
  world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
  world.callbacks.onPlayerJoin("p1");

  world.callbacks.playerCommand("p1", "/gr new links My course");
  world.callbacks.playerCommand("p1", "/gr tee"); /* standing on [0,20,0] */
  world.api.setPosition("p1", 10.5, 21, 10.5);
  world.callbacks.playerCommand("p1", "/gr holepos"); /* [10,20,10] */
  world.callbacks.playerCommand("p1", "/gr add 3");
  assert.match(world.text(), /Hole 1 added to links/);

  world.callbacks.playerCommand("p1", "/gr dump");
  assert.match(world.text(), /tee: \[0, 20, 0\]/);
  assert.match(world.text(), /hole: \[10, 20, 10\]/);

  /* Walking onto the tee block starts the round, with no command. */
  world.callbacks.onBlockStandStart("p1", 0, 20, 0, "Grass");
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
  world.addFloor(-20, 20, -20, 40, 20, "Grass");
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
  world.addFloor(-20, 20, -20, 40, 20, "Grass");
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
  world.addFloor(-20, 20, -20, 40, 20, "Grass");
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
  world.addFloor(-20, 20, -20, 40, 20, "Grass");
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
  world.addFloor(-20, 20, -20, 40, 20, "Grass");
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
  world.addFloor(-20, 20, -20, 40, 20, "Grass");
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

test("clubs are given renamed, with a display name and a description", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass");
  world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
  world.setItems("p1", []); /* empty inventory: nothing to skip */
  world.callbacks.onPlayerJoin("p1");
  world.tick(25); /* the give waits 20 ticks */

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
});

test("the wind pushes the ball in the air, never on the ground", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass");
  world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
  world.callbacks.onPlayerJoin("p1");
  world.callbacks.playerCommand("p1", "/gr practice");
  world.tick(5);

  const ball = world.ballOf("p1");
  const rest = world.api.getPosition(ball.id);

  /* `Math.random = 0.5` → 180°, i.e. a wind blowing toward -X (west). */
  assert.match(world.text(), /Wind: toward the west/);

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

  /* `/gr wind off` stops both the push and the particles. */
  world.callbacks.playerCommand("p1", "/gr wind off");
  const before = world.state.particles.length;
  world.tick(10);
  assert.equal(world.state.particles.length, before, "particles must stop when the wind is off");
});

test("each club gives its own power and arc", () => {
  const shoot = (item) => {
    const world = createWorld();
    world.addFloor(-20, 20, -20, 40, 20, "Grass");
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

test("the player is never teleported to the ball after a shot", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass");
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

test("finishing points a HUD arrow at the next tee, cleared on the next round", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass");
  world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
  world.callbacks.onPlayerJoin("p1");

  world.callbacks.playerCommand("p1", "/gr new links My course");
  world.callbacks.playerCommand("p1", "/gr tee");
  world.api.setPosition("p1", 10.5, 21, 10.5);
  world.callbacks.playerCommand("p1", "/gr holepos");
  world.callbacks.playerCommand("p1", "/gr add 3");
  world.callbacks.playerCommand("p1", "/gr start links");
  world.tick(5);

  const ball = world.ballOf("p1");
  world.api.setVelocity(ball.id, 0, 0, 0);
  world.api.setPosition(ball.id, 10.5, 20.5, 10.5);
  world.tick(2);
  world.tick(40);
  assert.match(world.text(), /Course complete/);

  /* The next course in the list is `main`: the arrow must point at its first
   * tee, with the course name as label and the distance shown. */
  const arrow = world.state.directionArrows.pop();
  assert.ok(arrow, "no HUD arrow after the course");
  assert.equal(arrow.id, "golfrush.next");
  assert.equal(arrow.text, "Main Course");
  assert.equal(arrow.showDistance, true);
  /* `vm` arrays have another prototype: compare the values. */
  assert.equal(Array.from(arrow.position).join(","), "1040.5,70.05,1710.5");
  assert.match(world.text(), /Next: Main Course/);

  /* Starting again clears the persistent arrow. */
  world.callbacks.playerCommand("p1", "/gr start links");
  assert.ok(
    world.state.directionCleared.some((entry) => entry[0] === "p1" && entry[1] === "golfrush.next"),
    "the end-of-course arrow was not cleared on the next round",
  );

  /* Leaving clears it too. */
  const cleared = world.state.directionCleared.length;
  world.callbacks.playerCommand("p1", "/gr leave");
  assert.ok(world.state.directionCleared.length > cleared);
});

test("a procedural zone is built far away and becomes a playable hole", () => {
  const world = createWorld();
  world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
  world.callbacks.onPlayerJoin("p1");

  world.callbacks.playerCommand("p1", "/gr random 48");
  assert.match(world.text(), /Generating a 48×48 zone at/);
  world.tick(120);
  assert.match(world.text(), /Zone ready/);
  assert.ok(world.state.rectCalls > 0, "no rect was placed");

  /* Only the four blocks of the palette, and all four are actually used. */
  const palette = new Set([GEN.blocks.fairway, GEN.blocks.vegetation, GEN.blocks.green, GEN.blocks.rough]);
  const placed = [...world.state.blocks.values()];
  assert.ok(placed.every((block) => palette.has(block)), "unexpected block in the zone: " + [...new Set(placed)].join(","));
  for (const block of palette) assert.ok(placed.includes(block), "missing block: " + block);

  /* `Math.random = 0.5` → [0, 50500, 0]; the player lands on the generated tee
   * (size 48: tee at z = -16, surface at y = 50503). */
  const pos = world.api.getPosition("p1");
  assert.equal(pos.join(","), "0.5,50504.05,-15.5");

  /* The zone is registered as a course... */
  world.callbacks.playerCommand("p1", "/gr maps");
  assert.match(world.text(), /gen-1/);

  /* ...and is playable: stepping on its tee starts a round with a ball. */
  world.callbacks.onBlockStandStart("p1", 0, 50503, -16, "Overgrown Pine Grass Block");
  world.tick(5);
  assert.match(world.text(), /Starting "Procedural Zone 1"/);
  assert.ok(world.ballOf("p1"), "the generated hole must spawn a ball");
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

test("the course table has the 14 holes and their pars", () => {
  const main = COURSES.find((course) => course.id === "main");
  assert.ok(main, "no main course");
  assert.equal(main.holes.length, 14);
  const par = main.holes.reduce((sum, hole) => sum + hole.par, 0);
  assert.equal(par, 63);
  for (const hole of main.holes) {
    assert.equal(hole.tee.length, 3);
    assert.equal(hole.hole.length, 3);
    assert.ok(hole.par >= 3 && hole.par <= 7);
  }
});

test("owner-only commands are refused to others", () => {
  const world = createWorld();
  world.api.ownerDbId = "db-owner";
  world.addFloor(-20, 20, -20, 40, 20, "Grass");
  world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
  world.callbacks.onPlayerJoin("p1");
  world.callbacks.playerCommand("p1", "/gr set maxSpeed 99");
  assert.match(world.text(), /Only the world owner/);
  world.callbacks.playerCommand("p1", "/gr autopar");
  assert.match(world.text(), /Only the world owner/);
});

test("no internal error is logged during a round", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass");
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
