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
    attemptSpawnMob(type, x, y, z) {
      const id = "mob" + state.nextId++;
      state.mobs.set(id, { name: type, pos: [x, y, z], vel: [0, 0, 0], type });
      return id;
    },
    despawnMob(id) {
      state.mobs.delete(id);
    },
    setLifeformScale(id, scale) {
      state.scales.push([id, scale]);
    },
    setMobAiState() {},
    setTargetedPlayerSettingForEveryone() {},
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

  const sandbox = {
    api,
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
      state.players.set(id, { name, pos: pos.slice(), vel: [0, 0, 0], facing: [0, 0, 1] });
    },
    addFloor(x0, x1, z0, z1, y, block) {
      for (let x = x0; x <= x1; x++) {
        for (let z = z0; z <= z1; z++) state.blocks.set(key(x, y, z), block);
      }
    },
    setBlock(x, y, z, block) {
      state.blocks.set(key(x, y, z), block);
    },
    /** Première case portant ce bloc : c'est ainsi que le test retrouve le
     * trou du terrain d'essai sans connaître ses coordonnées. */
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

test("le bundle se charge et définit tous les callbacks attendus", () => {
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
    assert.equal(typeof world.callbacks[name], "function", "callback manquant : " + name);
  }
});

test("un trou complet : départ, charge, coup, trou, fin de parcours", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass");
  world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);

  world.callbacks.onPlayerJoin("p1");
  world.tick(2);
  assert.match(world.text(), /Bienvenue/);

  /* `/gr demo` : construit la plateforme en plusieurs ticks puis démarre. */
  world.callbacks.playerCommand("p1", "/gr demo");
  world.tick(80);

  const ball = world.ballOf("p1");
  assert.ok(ball, "aucune balle n'a été créée par /gr demo");
  assert.ok(world.text().includes("Trou 1/1"), "le départ du trou n'a pas été annoncé");
  assert.ok(world.state.scales.length > 0, "l'échelle de la balle n'a pas été appliquée");
  assert.ok(world.state.attachments.length > 0, "le bloc de la balle n'a pas été attaché");

  /* Charge complète : 850 ms par défaut, on attend un peu plus. */
  world.callbacks.onPlayerClick("p1", false, 0, 0, 0, "Air", null);
  assert.equal(world.state.bars.filter((bar) => bar[0] === "start").length, 1, "la barre de charge n'a pas démarré");
  world.state.clock += 1000;
  world.callbacks.onPlayerClickUp("p1");

  assert.ok(world.state.bars.some((bar) => bar[0] === "stop"), "la barre de charge n'a pas été retirée");
  assert.match(world.text(), /Coup 1/, "le coup n'a pas été annoncé");

  const afterShot = world.api.getVelocity(ball.id);
  const speed = Math.sqrt(afterShot[0] ** 2 + afterShot[1] ** 2 + afterShot[2] ** 2);
  assert.ok(speed > 25, "la balle n'a pas été frappée assez fort : " + speed);
  assert.ok(afterShot[1] > 0, "la balle doit monter (le loft de base)");

  /* On pose la balle sur le trou du terrain d'essai (la cible noire). */
  const holeBlock = world.findBlock("Black Concrete");
  assert.ok(holeBlock, "le terrain d'essai n'a pas posé de cible");
  world.api.setVelocity(ball.id, 0, 0, 0);
  world.api.setPosition(ball.id, holeBlock[0] + 0.5, holeBlock[1] + 0.5, holeBlock[2] + 0.5);
  world.tick(2);
  assert.match(world.text(), /Trou 1\/1 en 1/, "le trou n'a pas été validé");

  /* 34 ticks plus tard, le parcours d'un trou se termine. */
  world.tick(40);
  assert.match(world.text(), /Parcours terminé/, "la fin de parcours n'est pas arrivée");

  /* Un record personnel doit être enregistré, et un classement exister. */
  const saved = world.api.getPlayerDbValue("p1", "golfrush.pb.v1.demo");
  assert.ok(saved, "aucun record personnel enregistré");
  world.callbacks.playerCommand("p1", "/gr top");
  assert.match(world.text(), /Alice/);
});

test("frapper la balle d'un autre compte le coup pour son propriétaire", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass");
  world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
  world.addPlayer("p2", "Bob", [0.5, 21, 0.5]);

  world.callbacks.onPlayerJoin("p1");
  world.callbacks.onPlayerJoin("p2");
  /* Chacun lance sa partie : on ne frappe que si on joue (un spectateur ne
   * peut pas pousser la balle d'un joueur). */
  world.callbacks.playerCommand("p1", "/gr demo");
  world.tick(80);
  world.callbacks.playerCommand("p2", "/gr demo");
  world.tick(80);

  const mobs = Array.from(world.state.mobs.keys());
  assert.equal(mobs.length, 2, "il faut une balle par joueur");
  const ballId = mobs[0];

  /* La balle de Bob part au loin : la seule balle à portée sera celle d'Alice. */
  const otherId = mobs[1];
  world.api.setPosition(otherId, 400, 21, 400);
  world.api.setPosition("p2", 0.5, 21, 0.5);
  const before = world.text().length;
  world.callbacks.onPlayerClick("p2", false, 0, 0, 0, "Air", null);
  world.state.clock += 400;
  world.callbacks.onPlayerClickUp("p2");

  const said = world.text().slice(before);
  assert.match(said, /Balle frappée par Bob/, "Alice n'a pas été prévenue");
  assert.match(said, /\+1 coup/, "le coup n'a pas été compté à la propriétaire");
  world.callbacks.playerCommand("p1", "/gr status");
  assert.match(world.text(), /1 coup/);
  assert.ok(world.api.getPosition(ballId), "la balle d'Alice doit toujours exister");
});

test("l'eau coûte un coup et renvoie la balle au dernier point sûr", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass");
  world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
  world.callbacks.onPlayerJoin("p1");
  world.callbacks.playerCommand("p1", "/gr demo");
  world.tick(80);

  const ball = world.ballOf("p1");
  assert.ok(ball);
  const safe = ball.mob.pos.slice();

  /* La balle est posée sur une flaque. */
  world.setBlock(ball.mob.pos[0], 20, ball.mob.pos[2] + 2, "Water");
  world.api.setPosition(ball.id, ball.mob.pos[0], 21, ball.mob.pos[2] + 2);
  world.tick(2);

  assert.match(world.text(), /Balle tombée dans l'eau/, "la pénalité n'a pas été annoncée");
  assert.match(world.text(), /\+1 coup/);
  /* La balle est recréée (l'ancienne est supprimée) : on vérifie qu'une balle
   * existe toujours et qu'elle est revenue près du dernier point sûr. */
  const respawned = world.ballOf("p1");
  assert.ok(respawned, "la pénalité a supprimé la balle sans la replacer");
  assert.ok(
    Math.abs(respawned.mob.pos[0] - safe[0]) < 2 && Math.abs(respawned.mob.pos[2] - safe[2]) < 2,
    "la balle n'est pas revenue au dernier point sûr",
  );
});

test("un clic sans balle à portée ne casse rien et le dit", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass");
  world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
  world.callbacks.onPlayerJoin("p1");
  world.callbacks.playerCommand("p1", "/gr demo");
  world.tick(80);

  const ball = world.ballOf("p1");
  world.api.setPosition("p1", 18.5, 21, 18.5);
  world.api.setPosition(ball.id, -10.5, 21, -10.5);

  world.callbacks.onPlayerClick("p1", false, 0, 0, 0, "Air", null);
  world.state.clock += 500;
  world.callbacks.onPlayerClickUp("p1");
  assert.match(world.text(), /Aucune balle à portée/);
});

test("construire une map en marchant, puis démarrer dessus", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass");
  world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
  world.callbacks.onPlayerJoin("p1");

  world.callbacks.playerCommand("p1", "/gr new links Mon parcours");
  world.callbacks.playerCommand("p1", "/gr use links");
  world.callbacks.playerCommand("p1", "/gr tee"); /* debout sur [0,20,0] */
  world.api.setPosition("p1", 10.5, 21, 10.5);
  world.callbacks.playerCommand("p1", "/gr holepos"); /* [10,20,10] */
  world.callbacks.playerCommand("p1", "/gr add 3");

  assert.match(world.text(), /Trou 1 ajouté à links/);
  world.callbacks.playerCommand("p1", "/gr dump");
  assert.match(world.text(), /tee: \[0, 20, 0\]/);
  assert.match(world.text(), /hole: \[10, 20, 10\]/);

  /* Monter sur le bloc de départ lance la partie, sans commande. */
  world.callbacks.onBlockStandStart("p1", 0, 20, 0, "Grass");
  assert.match(world.text(), /Départ de « Mon parcours »/);
  assert.match(world.text(), /Trou 1\/1/);
  assert.equal(world.state.mobs.size, 1, "une balle doit être créée au départ");
});

test("les commandes du propriétaire sont refusées aux autres", () => {
  const world = createWorld();
  world.api.ownerDbId = "db-owner";
  world.addFloor(-20, 20, -20, 40, 20, "Grass");
  world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
  world.callbacks.onPlayerJoin("p1");
  world.callbacks.playerCommand("p1", "/gr set maxSpeed 99");
  assert.match(world.text(), /réservée au propriétaire/);
  world.callbacks.playerCommand("p1", "/gr demo");
  assert.match(world.text(), /réservée au propriétaire/);
  assert.equal(world.state.mobs.size, 0, "un non-propriétaire ne doit pas pouvoir bâtir");
});

test("aucune erreur interne n'est journalisée pendant une partie", () => {
  const world = createWorld();
  world.addFloor(-20, 20, -20, 40, 20, "Grass");
  world.addPlayer("p1", "Alice", [0.5, 21, 0.5]);
  world.callbacks.onPlayerJoin("p1");
  world.callbacks.playerCommand("p1", "/gr demo");
  world.tick(120);
  world.callbacks.playerCommand("p1", "/gr status");
  world.callbacks.playerCommand("p1", "/gr help");
  world.callbacks.playerCommand("p1", "/gr settings");
  world.callbacks.playerCommand("p1", "/gr maps");
  world.callbacks.playerCommand("p1", "/gr pos");
  world.callbacks.playerCommand("p1", "/gr stop");
  world.tick(20);

  const errors = world.state.messages.filter((message) => /\[log\]|Error|undefined/.test(message));
  assert.deepEqual(errors, [], "erreurs en jeu :\n" + errors.join("\n"));
});
