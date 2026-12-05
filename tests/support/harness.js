/*
 * Le banc d'essai du bundle.
 *
 * `world-code/worldCode.js` est chargé dans un contexte `vm` avec une fausse
 * `api` qui imite Bloxd : blocs, joueurs, mobs, base de données, shop, chunks.
 * Deux fichiers de test s'en servent (`world.test.js`, `shop.test.js`), pour
 * que le Shop et le jeu soient vérifiés sur exactement le même monde.
 */

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const BUNDLE = path.join(ROOT, "world-code", "worldCode.js");
/* Le monde ouvert est un World Code À PART (`src/openworld/`) : même banc
 * d'essai, autre bundle. */
export const OPEN_BUNDLE = path.join(ROOT, "world-code", "openWorld.js");

export function flatten(parts) {
  if (parts === null || parts === undefined) return "";
  if (typeof parts === "string") return parts;
  if (Array.isArray(parts)) return parts.map(flatten).join("");
  if (typeof parts === "object") return String(parts.str === undefined ? "" : parts.str);
  return String(parts);
}

/** Un monde Bloxd minimal mais suffisant pour jouer un trou. */
export function createWorld(options) {
  /* `bundle` : un autre World Code à charger (le monde ouvert). Par défaut,
   * le jeu de golf. */
  const bundle = (options && options.bundle) || BUNDLE;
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
    shopOpened: [],
    givenItems: [],
    removedItems: [],
    rectCalls: 0,
    random: 0.5,
    /* Le Shop a sa propre ligne de message (`api.sendOverShopInfo`) : le
     * retour d'un bouton n'a rien à faire dans le chat. */
    shopInfo: [],
    /* La ligne brute envoyée au Shop, styles compris. */
    shopRaw: [],
    /* Shop : articles globaux, articles par joueur, catégories. */
    shop: new Map(),
    playerShop: new Map(),
    categories: new Map(),
    /* Chunks : quand c'est activé, un chunk n'est chargé qu'après avoir été
     * DEMANDÉ par un `getBlock`, au tick suivant. C'est le comportement de
     * Bloxd, et celui que la génération doit respecter. */
    chunkSim: false,
    lostWrites: 0,
    /* Écritures perdues « exprès » par le moteur (voir setBlockRect). */
    rectsToDrop: 0,
    droppedWrites: 0,
    loadedChunks: new Set(),
    pendingChunks: new Set(),
    spawnedWith: [],
    /* Le plus long argument jamais passé à une écriture de base : Bloxd coupe
     * le tick (`InternalError: Argument too large`) au-delà de ~2 000. */
    maxDbArg: 0,
  };

  /* Une valeur courte est son propre JSON ; une longue est en morceaux
   * (`clé#1`, `clé#2`…) derrière un en-tête `chunks:<n>` — voir `store.js`. */
  function joinDb(map, name) {
    const raw = map.has(name) ? map.get(name) : null;
    if (raw === null || raw === undefined || raw === "") return null;
    if (typeof raw !== "string") return raw;
    const match = /^chunks:(\d+)$/.exec(raw);
    if (!match) return raw;
    let text = "";
    for (let i = 1; i <= Number(match[1]); i++) {
      const piece = map.has(name + "#" + i) ? map.get(name + "#" + i) : null;
      if (piece === null || piece === undefined) return null;
      text += String(piece);
    }
    return text;
  }

  const key = (x, y, z) => Math.floor(x) + "," + Math.floor(y) + "," + Math.floor(z);
  const chunkKey = (x, y, z) =>
    Math.floor(x / 32) + "," + Math.floor(y / 32) + "," + Math.floor(z / 32);

  const entity = (id) => state.players.get(id) || state.mobs.get(id) || null;

  /* Le mur du moteur : un argument trop long tue le tick, sans que personne ne
   * puisse le rattraper. Ici il lève une erreur ordinaire — un test doit le
   * voir, le monde doit rester sous la limite. */
  const DB_ARG_MAX = 2000;
  function noteArg(k, v) {
    const size = typeof v === "string" ? v.length : String(k).length;
    if (size > state.maxDbArg) state.maxDbArg = size;
    if (size > DB_ARG_MAX) throw new Error("InternalError: Argument too large");
  }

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
      noteArg(k, v);
      state.lobbyDb.set(k, v);
    },
    getPlayerDbValue(playerId, k) {
      const bucket = state.playerDb.get(playerId);
      return bucket && bucket.has(k) ? bucket.get(k) : null;
    },
    setPlayerDbValue(playerId, k, v) {
      noteArg(k, v);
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
      /* Perte simulée : les `rectsToDrop` premiers rectangles n'arrivent
       * jamais. Sert à vérifier que la génération relit ses colonnes et
       * repose le sol manquant. */
      if (state.rectsToDrop > 0) {
        state.rectsToDrop--;
        state.droppedWrites++;
        return;
      }
      if (state.chunkSim && !state.loadedChunks.has(chunkKey(p1[0], p1[1], p1[2]))) {
        state.lostWrites++;
        return;
      }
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
      if (state.chunkSim && !state.loadedChunks.has(chunkKey(x, y, z))) {
        state.pendingChunks.add(chunkKey(x, y, z));
        return "Unloaded";
      }
      const name = state.blocks.get(key(x, y, z));
      return name === undefined ? "Air" : name;
    },
    isBlockInLoadedChunk(x, y, z) {
      if (!state.chunkSim) return true;
      return state.loadedChunks.has(chunkKey(x, y, z));
    },
    setBlock(x, y, z, name) {
      /* Comme en jeu : écrire dans un chunk non chargé ne fait RIEN, sans
       * erreur. C'est exactement ce que la génération doit éviter. */
      if (state.chunkSim && !state.loadedChunks.has(chunkKey(x, y, z))) {
        state.lostWrites++;
        return;
      }
      state.blocks.set(key(x, y, z), name);
    },
    blockNameToBlockId(name) {
      return name ? 1 : 0;
    },

    /* --- shop --- */
    configureShopCategory(categoryKey, config) {
      state.categories.set(categoryKey, Object.assign({}, config));
    },
    createShopItem(categoryKey, itemKey, item) {
      state.shop.set(categoryKey + "/" + itemKey, Object.assign({ categoryKey, itemKey, key: itemKey }, item));
      return true;
    },
    createShopItemForPlayer(playerId, categoryKey, itemKey, item) {
      if (!state.playerShop.has(playerId)) state.playerShop.set(playerId, new Map());
      state.playerShop
        .get(playerId)
        .set(categoryKey + "/" + itemKey, Object.assign({ categoryKey, itemKey, key: itemKey }, item));
      return true;
    },
    deleteShopItem(categoryKey, itemKey) {
      state.shop.delete(categoryKey + "/" + itemKey);
      return true;
    },
    openShop(playerId) {
      state.shopOpened.push(playerId);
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
    sendOverShopInfo(playerId, info) {
      state.shopInfo.push([playerId, flatten(info)]);
      /* Les morceaux bruts : un test peut vérifier la couleur de la ligne. */
      state.shopRaw.push([playerId, info]);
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
  vm.runInContext(fs.readFileSync(bundle, "utf8"), sandbox, { filename: path.basename(bundle) });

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
        /* Un chunk demandé au tick précédent est chargé maintenant. */
        for (const chunk of state.pendingChunks) state.loadedChunks.add(chunk);
        state.pendingChunks.clear();
        state.clock += 50;
        sandbox.tick();
      }
    },
    /** Le moteur ne charge que les chunks demandés (comme en jeu). */
    simulateChunks() {
      state.chunkSim = true;
    },
    /** L'article de shop tel que le joueur le voit (per-player, sinon global). */
    shopItem(playerId, itemKey) {
      const own = state.playerShop.get(playerId);
      if (own) {
        for (const [, value] of own) if (value.key === itemKey) return value;
      }
      for (const [, value] of state.shop) if (value.key === itemKey) return value;
      return null;
    },
    /** Les cases des maps, telles que CE joueur les voit (visibles, en haut d'abord). */
    courseCases(playerId) {
      const own = state.playerShop.get(playerId) || new Map();
      const list = [];
      for (const [, value] of own) {
        if (value.itemKey.indexOf("play.map.") !== 0) continue;
        if (value.hidden) continue;
        list.push(value);
      }
      list.sort((a, b) => (b.sortPriority || 0) - (a.sortPriority || 0));
      return list;
    },
    /** La case d'une map, par le nom que le joueur voit. */
    courseCase(playerId, name) {
      const list = this.courseCases(playerId);
      for (let i = 0; i < list.length; i++) {
        const title = String(list[i].customTitle || "");
        if (title === name || title.indexOf(name + " · ") === 0) return list[i];
      }
      return null;
    },
    /** Clique la case d'une map. `mode` : « Play alone » ou « Start a competition ». */
    playMap(playerId, name, mode) {
      const found = this.courseCase(playerId, name);
      if (!found) return null;
      sandbox.onPlayerBoughtShopItem(playerId, found.categoryKey, found.itemKey, found, mode);
      return found;
    },
    /** Clique un article du Shop, comme le joueur.
     * Signature du moteur : (joueur, catégorie, clé, article, saisie). */
    buy(playerId, itemKey, input) {
      const found = this.shopItem(playerId, itemKey);
      const categoryKey = found ? found.categoryKey : "unknown";
      sandbox.onPlayerBoughtShopItem(playerId, categoryKey, itemKey, found, input);
      return found;
    },
    /* Le chat seul, et le Shop seul : c'est ainsi qu'on vérifie qu'un retour de
     * bouton ne noie pas le chat. `text()` montre les deux. */
    chat() {
      return state.messages.join("\n");
    },
    shopText() {
      return state.shopInfo.map((entry) => entry[1]).join("\n");
    },
    text() {
      return state.messages.concat(state.shopInfo.map((entry) => entry[1])).join("\n");
    },
    /** Une valeur de la base du lobby, morceaux recollés — le JSON parsé. */
    lobbyJson(name) {
      const text = joinDb(state.lobbyDb, name || "golfrush.courses.v1");
      if (!text) return [];
      return typeof text === "object" ? text : JSON.parse(text);
    },
    /** La même chose, côté joueur (sa liste de maps). */
    playerJson(playerId, name) {
      const bucket = state.playerDb.get(playerId) || new Map();
      const text = joinDb(bucket, name || "golfrush.maps.v1");
      if (!text) return [];
      return typeof text === "object" ? text : JSON.parse(text);
    },
    ballOf(playerId) {
      for (const [id, mob] of state.mobs) {
        if (mob.type === "NPC") return { id, mob };
      }
      return null;
    },
  };
}

/** Le monde ouvert (`world-code/openWorld.js`) dans le même banc d'essai. */
export function createOpenWorld() {
  return createWorld({ bundle: OPEN_BUNDLE });
}
