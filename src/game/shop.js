/* Le Shop : toute l'interface du joueur.
 *
 * Plus une commande à taper. Deux catégories, et c'est tout :
 *
 *   Play     les 14 trous du parcours principal, la pratique sur place et les
 *            maps des joueurs (une liste déroulante) ;
 *   Create   le seed, la génération d'une zone, le départ et le trou marqués en
 *            marchant, la publication de la map sous son nom, puis de quoi la
 *            supprimer. Un seul chantier, sans liste : la DERNIÈRE map du
 *            joueur, celle qu'il vient de créer.
 *
 * Une map n'a pas de bouton « New map » : générer une zone CRÉE la map, et y
 * téléporte le joueur. Le seed est le premier bouton de Create parce que c'est
 * lui qui définit le terrain.
 *
 * Une map naît en BROUILLON : son auteur seul la voit dans Play (il peut
 * essayer son parcours). « Publish the map » lui donne son nom et l'ouvre à
 * tout le monde ; le geste se répète pour la renommer.
 *
 * Un seul article vit hors de nos deux catégories : « Bring my ball », dans la
 * catégorie **par défaut** de Bloxd `classicGame:utilities` (on ne la configure
 * pas, elle garde son titre et son icône). Il n'apparaît que si le joueur a
 * vraiment une balle en jeu.
 *
 * Quatre gestes de maintenance ne sont plus dans le Shop et restent, en
 * cachette, au propriétaire par la console (`src/game/commands.js`) :
 *
 *   /gr dump      exporter la table des maps (à coller dans config.js) ;
 *   /gr reload    relire maps et réglages depuis la base du lobby ;
 *   /gr autopar   recalculer les pars depuis les distances réelles ;
 *   /gr undo      retirer le dernier trou de la map éditée.
 *
 * Un article de shop est un bouton : `cost` n'est pas renseigné, donc rien
 * n'est débité, et `onPlayerBoughtShopItem` reçoit la clé de l'article. Ses
 * articles qui dépendent du joueur (brouillon en cours, map choisie, vent)
 * sont réécrits pour ce joueur à l'ouverture du Shop — c'est le seul moment où
 * l'affichage peut mentir.
 *
 * SAISIES : tout bouton qui a besoin d'une valeur porte sa propre saisie
 * (`userInput`) et se valide avec son propre bouton (`buyButtonText`) :
 *
 *   - Play garde sa liste déroulante (il faut bien choisir la map qu'on joue) ;
 *     Create n'en a AUCUNE : le chantier est la dernière map du joueur, donc il
 *     n'y a rien à choisir — ni sélection invisible, ni état caché ;
 *   - `initialValue` reflète toujours la valeur courante (taille de zone, seed,
 *     nombre de coups), donc l'article dit ce qu'il va faire ;
 *   - JAMAIS d'`autoSubmit` : dérouler la liste ne doit pas déclencher
 *     l'action, sinon on ne peut plus choisir sans agir (et le rafraîchissement
 *     de l'article pourrait rejouer un clic). On choisit, puis on appuie sur
 *     « Generate » / « Mark » / « Add » / « Delete ».
 *
 * IMAGES : uniquement des noms de BLOCS ou d'ITEMS de Bloxd (`BLOCK_NAMES.txt`,
 * `ITEM_NAMES.txt`). Jamais une icône Font Awesome, jamais une icône d'effet :
 * une seule famille d'images pour tout le Shop, sinon la grille ressemble à un
 * patchwork. Les blocs et les items sont deux familles que Bloxd dessine de la
 * même façon, et c'est leur variété qui rend la lecture possible :
 *
 *   laine blanche = la balle · herbe = terrain · beacon = jouer · boussole =
 *   choisir · livre = publier · hache = club · clé = régler · bedrock =
 *   supprimer · bâton = le seed.
 *
 * `tests/shop.test.js` vérifie que chaque image existe vraiment dans ces listes.
 */

import { GEN, RACE_ITEMS } from "../config.js";
import { text } from "../utils/text.js";
import * as actions from "./actions.js";
import * as balls from "./ball.js";
import * as course from "./course.js";
import * as hud from "./hud.js";
import * as items from "./items.js";
import * as race from "./race.js";
import * as session from "./session.js";
import { DEFAULT_PATH_MODE, PATH_MODES, pathLabel, pathMode } from "../core/gen.js";
import * as store from "./store.js";

export const PLAY = "golf.play";
export const CREATE = "golf.create";
/* La catégorie « utilitaires » de Bloxd : on y pose un article, on ne la
 * configure pas — elle garde son titre, sa description et son icône. */
export const UTIL = "classicGame:utilities";
/* La catégorie de la course : la salle d'attente, puis les items de sabotage.
 * Une troisième catégorie, et c'est tout : Play et Create ne changent pas. */
export const RACE_CAT = "golf.race";
const RACE_ITEM_PREFIX = "race.item.";

const MAIN_ID = "main";
const SIZES = [48, 64, 96, 128, 192];
/* Le nombre de coups d'un trou se tape au clavier : on borne quand même. */

let built = false;
let holeItems = 0;
let lastError = "";

function report(error) {
  const message = error && error.message ? error.message : String(error);
  if (message === lastError) return;
  lastError = message;
  try {
    api.log("[Golf Rush] shop: " + message);
  } catch (_) {}
}

/* ------------------------------------------------------------------ *
 * Fabrique d'articles
 * ------------------------------------------------------------------ */

/**
 * Un article de shop. `cost` est volontairement absent : un article sans prix
 * est un bouton, rien n'est débité, et `onPlayerBoughtShopItem` est quand même
 * appelé.
 */
function item(spec) {
  const out = {
    image: spec.image,
    customTitle: spec.title,
    description: spec.description,
    buyButtonText: spec.buy || "Go",
    sortPriority: spec.priority || 0,
  };
  if (spec.amount) out.amount = spec.amount;
  if (spec.hidden) out.hidden = true;
  if (spec.canBuy === false) out.canBuy = false;
  if (spec.userInput) out.userInput = spec.userInput;
  if (spec.badge) out.badge = spec.badge;
  return out;
}

function put(categoryKey, itemKey, spec) {
  if (typeof api.createShopItem !== "function") return false;
  try {
    api.createShopItem(categoryKey, itemKey, item(spec));
    return true;
  } catch (error) {
    report(error);
    return false;
  }
}

function putFor(playerId, categoryKey, itemKey, spec) {
  if (typeof api.createShopItemForPlayer !== "function") return false;
  try {
    api.createShopItemForPlayer(playerId, categoryKey, itemKey, item(spec));
    return true;
  } catch (error) {
    report(error);
    return false;
  }
}

function category(key, title, description, priority) {
  if (typeof api.configureShopCategory !== "function") return;
  try {
    api.configureShopCategory(key, {
      customTitle: title,
      description: description,
      sortPriority: priority,
    });
  } catch (error) {
    report(error);
  }
}

/* ------------------------------------------------------------------ *
 * Ce qu'il faut savoir sur les maps
 * ------------------------------------------------------------------ */

/** Le parcours principal (les 14 trous construits à la main). */
export function mainCourse() {
  return store.findCourse(MAIN_ID) || null;
}

/** Toutes les maps éditables (vides comprises), sans la principale. */
export function editableCourses() {
  return actions.editableCourses();
}

/**
 * Les maps jouables : celles qui ont au moins un trou, publiées — plus les
 * brouillons du joueur, pour qu'il puisse essayer son parcours avant de le
 * montrer. Sans joueur (article global), seules les maps publiées comptent.
 */
export function playerCourses(playerId) {
  return store.playableCourses(playerId).filter(function (entry) {
    return entry && entry.id !== MAIN_ID;
  });
}

/**
 * Le libellé d'une option de liste : **le nom de la map, et rien d'autre**.
 * `gen-1` est un identifiant, pas un nom — il reste interne. Deux maps qui
 * portent le même nom sont numérotées dans la liste, sinon choisir l'une
 * reviendrait à choisir l'autre.
 *
 * `optionIds` retient la correspondance libellé → identifiant de la dernière
 * liste écrite : un clic sur la liste retrouve donc exactement la map visée,
 * même quand le libellé est joli.
 */
let optionIds = new Map();

function optionsFor(list) {
  const labels = [];
  const ids = new Map();
  const seen = new Map();
  for (let i = 0; i < list.length; i++) {
    const entry = list[i];
    const name = String(entry.name || entry.id);
    const count = (seen.get(name) || 0) + 1;
    seen.set(name, count);
    const label = count === 1 ? name : name + " (" + count + ")";
    labels.push(label);
    ids.set(label, entry.id);
  }
  optionIds = ids;
  return labels;
}

/** L'identifiant derrière un libellé. Les anciens libellés `id · nom` et les
 * identifiants nus passent encore : une liste périmée ne casse rien. */
function courseIdFromOption(option) {
  const raw = String(option || "").trim();
  if (!raw) return null;
  if (optionIds.has(raw)) return optionIds.get(raw);
  const cut = raw.indexOf(" · ");
  const head = (cut >= 0 ? raw.slice(0, cut) : raw).trim();
  const all = store.allCourses();
  for (let i = 0; i < all.length; i++) {
    if (all[i].id === head || all[i].name === raw) return all[i].id;
  }
  /* Un ancien libellé `id · nom` : on rend l'identifiant tel quel, et c'est
   * l'appelant qui dira qu'il ne connaît pas cette map. */
  return cut >= 0 && head ? head : null;
}

/**
 * La liste déroulante des maps de Play (« A player's map »). Create n'en a
 * plus : le joueur construit sur sa dernière map, sans rien choisir.
 * `currentId` devient la sélection de départ. Pas d'`autoSubmit` — on choisit,
 * puis on valide avec le bouton de l'article.
 */
function mapInput(list, currentId) {
  if (!list.length) return undefined;
  const labels = optionsFor(list);
  let initial = labels[0];
  for (let i = 0; i < list.length; i++) {
    if (list[i].id === currentId) initial = labels[i];
  }
  return {
    type: "dropdown",
    dropdownOptions: labels,
    /* Pas de `shouldResetSelectionOnOptionsChange` : ce drapeau remet la
     * sélection sur la PREMIÈRE option quand la liste change, alors que
     * `initialValue` désigne la map réellement éditée. La liste est réécrite à
     * chaque fois, `initialValue` suffit et ne peut pas mentir. */
    initialValue: initial,
  };
}

/** Une liste de nombres, avec la valeur courante déjà sélectionnée. */
function numberInput(values, current) {
  const options = values.map(String);
  const wanted = String(current);
  return {
    type: "dropdown",
    dropdownOptions: options,
    initialValue: options.indexOf(wanted) >= 0 ? wanted : options[0],
  };
}

/* ------------------------------------------------------------------ *
 * Construction du Shop
 * ------------------------------------------------------------------ */

/** Crée catégories et articles fixes. Appelé une fois, au premier tick. */
export function boot() {
  if (built) return;
  built = true;
  if (typeof api.createShopItem !== "function") return;

  category(PLAY, "Play", "The 14 holes, practice where you stand, or a player's map.", 400);
  category(CREATE, "Create", "You can build your own courses here.", 300);
  category(RACE_CAT, "Race", "Start together, sabotage each other, first to the last hole wins.", 350);

  buildHoles();
  buildPlay();
  buildCreate();
  buildRace();
  /* Global et caché : `refresh(joueur)` le montre à ceux qui ont une balle. */
  put(UTIL, "util.ball", ballSpec(false));
}

/**
 * Le seul article des utilitaires : ramener sa balle à ses pieds.
 * @param {boolean} show le joueur a-t-il une balle en jeu ?
 */
function ballSpec(show) {
  const spec = {
    image: "White Wool",
    title: "Bring my ball",
    description: "Costs one stroke.",
    buy: "Bring",
    priority: 100,
  };
  if (!show) spec.hidden = true;
  return spec;
}

/** Le joueur a-t-il une balle en jeu ? (seule condition pour voir l'article) */
function hasBall(playerId) {
  if (!session.isPlaying(playerId)) return false;
  const current = session.get(playerId);
  if (!current || !current.ballId) return false;
  return balls.exists(current.ballId);
}

/* ------------------------------------------------------------------ *
 * La course
 * ------------------------------------------------------------------ */

/**
 * L'article qui ouvre la salle d'attente (dans Play). Il bascule en
 * « Leave the gate » quand le joueur y est déjà, et n'a pas de prix : c'est un
 * bouton, comme les autres.
 *
 * @param {object|null} state ce que `race.gateState` répond pour ce joueur
 * @param {Array<object>} maps les maps jouables (la même liste que Play)
 */
function raceJoinSpec(state, maps) {
  if (state && state.waiting) {
    return {
      image: "Snowball",
      title: "Leave the gate",
      description: "Starts in " + state.seconds + "s · " + state.players + " player" + (state.players > 1 ? "s" : "") + " · " + state.name,
      buy: "Leave",
      priority: 900,
    };
  }
  const waiting = state && !state.waiting ? "Racing in " + state.seconds + "s · " + state.name : "";
  const spec = {
    image: "Snowball",
    title: "Race",
    description: waiting || "Everyone who joins starts together. First to the last hole wins.",
    buy: "Join",
    priority: 900,
  };
  /* La map se choisit comme dans Play : le premier arrivé décide de la course,
   * les suivants courent la même. */
  if (maps && maps.length) spec.userInput = mapInput(maps, null);
  return spec;
}

/** Un item de sabotage : un clic, un effet sur le coureur juste devant. */
function raceItemSpec(item, ammo, inRace) {
  const spec = {
    image: item.image,
    title: item.name,
    description: String(ammo) + " left · " + item.description,
    buy: item.buy,
    priority: 800 - RACE_ITEMS.indexOf(item),
    canBuy: ammo > 0,
  };
  /* Hors course, les items n'ont aucun sens : ils n'existent pas. */
  if (!inRace) spec.hidden = true;
  return spec;
}

/** Les six items, dans leur catégorie (version globale : tous cachés). */
function buildRace() {
  for (let i = 0; i < RACE_ITEMS.length; i++) {
    put(RACE_CAT, RACE_ITEM_PREFIX + RACE_ITEMS[i].id, raceItemSpec(RACE_ITEMS[i], 0, false));
  }
}

function buildHoles() {
  const main = mainCourse();
  const holes = main && main.holes ? main.holes : [];
  for (let i = 0; i < holes.length; i++) {
    const hole = holes[i];
    const distance = Math.round(course.holeDistance(hole));
    put(PLAY, "play.hole." + (i + 1), {
      image: "White Wool",
      title: "Hole " + (i + 1),
      description: "Par " + hole.par + " · " + distance + " blocks · " + (main.name || "Main Course"),
      buy: "Play",
      amount: i + 1,
      priority: 1000 - i,
    });
  }
  /* Un trou supprimé ne doit pas laisser un bouton fantôme. */
  for (let i = holes.length + 1; i <= holeItems; i++) {
    try {
      api.deleteShopItem(PLAY, "play.hole." + i);
    } catch (_) {}
  }
  holeItems = holes.length;
}

function buildPlay() {
  const main = mainCourse();
  const holes = main && main.holes ? main.holes : [];
  const par = holes.reduce(function (sum, hole) {
    return sum + (Number(hole.par) || 0);
  }, 0);
  put(PLAY, "play.main", {
    image: "Homing Beacon",
    title: "The main course",
    description: holes.length + " holes · par " + par + ".",
    buy: "Play",
    priority: 2000,
    canBuy: holes.length > 0,
  });
  put(PLAY, "race.join", raceJoinSpec(null, null));
  put(PLAY, "play.practice", {
    image: "Pine Grass",
    title: "Practice here",
    description: "Spawn a ball at your feet",
    buy: "Practice",
    priority: 500,
  });
  put(PLAY, "play.map", playMapSpec(playerCourses()));
  put(PLAY, "play.again", {
    image: "Iron Hoe",
    title: "Play again",
    description: "Restart the map you are playing.",
    buy: "Replay",
    priority: 300,
  });
  put(PLAY, "play.stop", {
    image: "Wrench",
    title: "Leave the round",
    description: "Drop your ball and stop the clock.",
    buy: "Leave",
    priority: 200,
  });
}

/**
 * Les articles de Create. Même table pour la version globale (le Shop n'a pas
 * encore de joueur) et pour la copie de chaque joueur.
 *
 * Aucun bouton ne propose de liste de maps : le chantier est TOUJOURS la
 * dernière map du joueur (`actions.editingCourse`), et un Generate la remplace
 * aussitôt. Un seul terrain à la fois, celui qu'on vient de créer — rien à
 * choisir avant d'agir, aucune liste à tenir à jour.
 *
 * @param {Array<object>} list les maps éditables du joueur
 * @param {object|null} editing la dernière map (pour rédiger la description)
 */
function createItems(list, editing, seed) {
  const none = list.length === 0;
  /* Une map est terminée quand elle a un trou : c'est le seul moment où la
   * publier a un sens (une map sans trou ne se joue pas). */
  const built = Boolean(editing && editing.holes && editing.holes.length > 0);
  const live = built && store.isPublished(editing);
  return {
    "create.seed": {
      image: "Stick",
      title: "Map seed",
      description: "The map number.",
      buy: "Set",
      priority: 900,
      userInput: { type: "number", placeholderText: "seed", initialValue: String(seed) },
    },
    "create.zone": {
      image: "Overgrown Grass Block",
      title: "Generate a zone",
      description: "You are teleported into a zone of the chosen size.",
      buy: "Generate",
      priority: 890,
      userInput: numberInput(SIZES, GEN.size),
    },
    "create.tee": {
      image: "Block of Gold",
      title: "Mark the tee",
      description: "Select the tee spot.",
      buy: "Mark",
      priority: 620,
      canBuy: !none,
    },
    "create.hole": {
      image: "Finish Block",
      title: "Mark the hole",
      description: "Select the hole spot.",
      buy: "Mark",
      priority: 610,
      canBuy: !none,
    },
    "create.mode": {
      image: "Iron Spade",
      title: "Path mode",
      description: "Shape and width of the path.",
      buy: "Apply",
      priority: 590,
      canBuy: !none,
      userInput: {
        type: "dropdown",
        dropdownOptions: PATH_MODES.map(function (mode) {
          return mode.label;
        }),
        initialValue: pathMode(editing && editing.mode) ? pathMode(editing.mode).label : pathLabel(DEFAULT_PATH_MODE),
      },
    },
    "create.publish": {
      image: "Book",
      title: live ? "Rename the map" : "Publish the map",
      description: live
        ? "Renames " + editing.name + "."
        : "Publishes " + (editing ? editing.name : "the map") + " · plays it.",
      buy: live ? "Rename" : "Publish",
      priority: 580,
      canBuy: built,
      hidden: !built,
      userInput: {
        type: "text",
        placeholderText: "course name",
        initialValue: live ? String(editing.name) : "",
      },
    },
    "create.remove": {
      image: "Bedrock",
      title: "Delete a map",
      description: "Deletes your last map.",
      buy: "Delete",
      priority: 400,
      canBuy: !none,
    },
  };
}

/**
 * Écrit les articles de Create pour tout le monde (`playerId` null) ou pour un
 * joueur. La version globale sert de repli ; chaque joueur reçoit la sienne à
 * l'arrivée et à chaque ouverture du Shop.
 */
function writeCreate(playerId) {
  /* Chacun reçoit SON chantier : la dernière map qu'il a faite, sans liste. */
  const list = playerId ? actions.editableCourses(playerId) : editableCourses();
  const editing = playerId ? actions.editingCourse(playerId) : null;
  const seed = playerId ? actions.mapSeed(playerId) : actions.freeSeed();
  const specs = createItems(list, editing, seed);
  for (const key in specs) {
    if (playerId) putFor(playerId, CREATE, key, specs[key]);
    else put(CREATE, key, specs[key]);
  }
}

function buildCreate() {
  writeCreate(null);
}

/** Le bouton « A player's map » : liste déroulante + Play. Global et par
 * joueur passent par ici, pour que les deux ne divergent jamais. */
function playMapSpec(list) {
  const empty = list.length === 0;
  return {
    image: "Compass",
    title: empty ? "A player's map (none yet)" : "A player's map",
    description: empty
      ? "Nobody has built a map here yet. Create one!"
      : "Pick one of the " + list.length + " map(s) made here, then press Play.",
    buy: empty ? "—" : "Play",
    priority: 400,
    canBuy: !empty,
    userInput: mapInput(list, null),
  };
}

/* ------------------------------------------------------------------ *
 * Ce qui dépend du joueur
 * ------------------------------------------------------------------ */

function playing(playerId) {
  return !!session.get(playerId);
}

/**
 * Réécrit les articles qui dépendent de l'état du joueur. Appelé à l'arrivée
 * et à chaque ouverture du Shop : c'est le seul moment où l'affichage peut
 * mentir sur la réalité.
 */
export function refresh(playerId) {
  if (typeof api.createShopItemForPlayer !== "function") return;
  if (!playerId) return;

  const maps = playerCourses(playerId);
  const draft = actions.draftOf(playerId);
  const inRound = playing(playerId);

  /* --- Play --- */
  const main = mainCourse();
  const mainHoles = main && main.holes ? main.holes : [];
  const mainPar = mainHoles.reduce(function (sum, hole) {
    return sum + (Number(hole.par) || 0);
  }, 0);
  putFor(playerId, PLAY, "play.main", {
    image: "Homing Beacon",
    title: "The main course",
    description: mainHoles.length + " holes · par " + mainPar + ".",
    buy: "Play",
    priority: 2000,
    canBuy: mainHoles.length > 0,
  });
  putFor(playerId, PLAY, "play.map", playMapSpec(maps));
  putFor(playerId, PLAY, "play.again", {
    image: "Iron Hoe",
    title: "Play again",
    description: inRound ? "Restart " + session.get(playerId).course.name + "." : "Pick a hole first.",
    buy: "Replay",
    priority: 300,
    hidden: !inRound,
  });
  putFor(playerId, PLAY, "play.stop", {
    image: "Wrench",
    title: "Leave the round",
    description: "Drop your ball and stop the clock.",
    buy: "Leave",
    priority: 200,
    hidden: !inRound,
  });

  /* --- Race : la salle d'attente et les items de la manche --- */
  const gateState = race.gateState(playerId);
  putFor(playerId, PLAY, "race.join", raceJoinSpec(gateState, maps));
  const inRace = !!race.raceOfPlayer(playerId);
  const ammo = items.ammoOf(playerId);
  for (let i = 0; i < RACE_ITEMS.length; i++) {
    const entry = RACE_ITEMS[i];
    putFor(playerId, RACE_CAT, RACE_ITEM_PREFIX + entry.id, raceItemSpec(entry, Number(ammo[entry.id]) || 0, inRace));
  }

  /* --- Create : pour TOUT LE MONDE, chacun sur ses maps --- */
  writeCreate(playerId);

  /* --- Utilitaires (catégorie de Bloxd) : seulement avec une balle --- */
  putFor(playerId, UTIL, "util.ball", ballSpec(hasBall(playerId)));
}

/* ------------------------------------------------------------------ *
 * Le clic
 * ------------------------------------------------------------------ */

/**
 * Un article a été acheté (donc cliqué). Aucun prix : rien n'est débité.
 * @returns {boolean} true si l'article est à nous
 */
export function onBought(playerId, categoryKey, itemKey, purchaseInput) {
  const key = String(itemKey || "");
  const input = purchaseInput === undefined || purchaseInput === null ? "" : String(purchaseInput);

  if (key.indexOf("play.hole.") === 0) {
    const index = Math.round(Number(key.slice("play.hole.".length)));
    if (!Number.isFinite(index) || index < 1) return false;
    const main = mainCourse();
    if (!main) {
      hud.shopError(playerId, [text("The main course is gone.", hud.COLOURS.bad)]);
      return true;
    }
    actions.startCourse(playerId, main.id, { holeIndex: index - 1 });
    refresh(playerId);
    return true;
  }

  /* Les items de la course : une clé par item, un effet par clic. */
  if (key.indexOf(RACE_ITEM_PREFIX) === 0) {
    race.useItem(playerId, key.slice(RACE_ITEM_PREFIX.length));
    refresh(playerId);
    return true;
  }

  switch (key) {
    case "race.join": {
      /* Le premier joueur choisit la map ; les suivants rejoignent la sienne,
       * même s'ils en demandaient une autre. */
      const joined = race.join(playerId, input ? courseIdFromOption(input) : null);
      if (!joined.ok) {
        if (joined.reason === "round") hud.shopError(playerId, [text("Finish or leave the round first.", hud.COLOURS.bad)]);
        else if (joined.reason === "map") hud.shopError(playerId, [text("That map has no hole.", hud.COLOURS.bad)]);
      }
      refresh(playerId);
      return true;
    }
    case "play.main": {
      const main = mainCourse();
      if (!main) {
        hud.shopError(playerId, [text("The main course is gone.", hud.COLOURS.bad)]);
        break;
      }
      actions.startCourse(playerId, main.id);
      break;
    }
    case "play.practice":
      actions.practice(playerId);
      break;
    case "play.map": {
      const chosen = courseIdFromOption(input);
      if (!chosen) {
        hud.overShop(playerId, text("Pick a map first.", hud.COLOURS.info));
        break;
      }
      actions.startCourse(playerId, chosen);
      break;
    }
    case "util.ball":
      actions.bringBall(playerId);
      break;
    case "play.again":
      actions.again(playerId);
      break;
    case "play.stop":
      actions.stopRound(playerId);
      break;

    case "create.zone": {
      const size = Math.round(Number(input) || 0);
      if (!size) {
        hud.overShop(playerId, text("Pick a size.", hud.COLOURS.info));
        break;
      }
      actions.generateZone(playerId, size);
      break;
    }
    case "create.seed":
      actions.setSeed(playerId, input);
      break;
    case "create.tee":
      actions.markTee(playerId);
      break;
    case "create.hole":
      actions.markHole(playerId);
      break;
    case "create.mode": {
      actions.applyPathMode(playerId, input);
      break;
    }
    case "create.publish": {
      actions.publishCourse(playerId, input);
      /* La map entre (ou change) dans la liste publique de Play : elle doit
       * apparaître tout de suite pour tout le monde, pas au prochain
       * redémarrage. */
      rebuild();
      break;
    }
    case "create.remove":
      actions.deleteCourse(playerId);
      break;
    default:
      return false;
  }

  /* Un achat change presque toujours l'état : brouillon, partie en cours,
   * vent, valeur d'un réglage. On réécrit les articles du joueur tout de suite
   * pour que le Shop ne mente pas s'il le rouvre. */
  refresh(playerId);
  return true;
}

/* ------------------------------------------------------------------ *
 * Rechargement
 * ------------------------------------------------------------------ */

/** Reconstruit les articles qui suivent la liste des maps. */
/* Une génération qui se termine hors d'un clic (la zone met des centaines de
 * ticks à sortir de terre) doit réveiller les boutons de Create : `actions`
 * nous rappelle ici, sans dépendre de `shop`. */
actions.setChangeHook(refresh);

/* Une manche de validation vient de fixer le par d'une map : la liste de Play
 * l'affiche, elle doit être réécrite. */
session.setFinishHook(function (finished) {
  refresh(finished.playerId);
  rebuild();
});

/* La salle d'attente et la course changent sans clic (le compte à rebours
 * tombe, un coureur sort) : le Shop se réécrit pour le joueur concerné. */
race.setChangeHook(refresh);

export function rebuild() {
  if (!built) return;
  buildHoles();
  if (typeof api.createShopItem !== "function") return;
  put(PLAY, "play.map", playMapSpec(playerCourses()));
  /* Les listes de Create suivent les maps : une map créée ou supprimée doit
   * apparaître / disparaître de tous les boutons, pas seulement du Shop d'un
   * joueur. */
  buildCreate();
}

/** Remise à zéro (tests). */
export function reset() {
  built = false;
  holeItems = 0;
  lastError = "";
}
