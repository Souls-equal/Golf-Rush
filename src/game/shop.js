/* Le Shop : toute l'interface du joueur.
 *
 * Plus une commande à taper. Deux catégories, et c'est tout :
 *
 *   Play     les 14 trous du parcours principal, la pratique sur place et les
 *            maps des joueurs (une liste déroulante) ;
 *   Create   le seed, la génération d'une zone, le départ et le trou marqués en
 *            marchant, la publication de la map sous son nom, puis de quoi la
 *            supprimer. La map sur laquelle on agit est la map éditée : plus de
 *            bouton « Edit a map ».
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
 *   - la liste déroulante des maps est sur CHAQUE bouton qui agit sur une map
 *     (Select, Mark the tee, Mark the hole, Remove the last hole, Delete,
 *     Recompute) : plus de sélection invisible à deviner ni d'état caché qui
 *     laisse le joueur bloqué ;
 *   - `initialValue` reflète toujours la valeur courante (map éditée, taille de
 *     zone, seed, nombre de coups), donc l'article dit ce qu'il va faire ;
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

import { GEN } from "../config.js";
import { text } from "../utils/text.js";
import * as actions from "./actions.js";
import * as balls from "./ball.js";
import * as course from "./course.js";
import * as hud from "./hud.js";
import * as session from "./session.js";
import { PATH_MODES, pathMode } from "../core/gen.js";
import * as store from "./store.js";

export const PLAY = "golf.play";
export const CREATE = "golf.create";
/* La catégorie « utilitaires » de Bloxd : on y pose un article, on ne la
 * configure pas — elle garde son titre, sa description et son icône. */
export const UTIL = "classicGame:utilities";

const MAIN_ID = "main";
const SIZES = [48, 64, 96, 128, 192];
/* Le nombre de coups d'un trou se tape au clavier : on borne quand même. */
const MAX_SHOTS = 20;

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
 * La liste déroulante des maps, posée sur chaque bouton qui agit sur une map.
 * `currentId` devient la sélection de départ : le bouton affiche donc la map
 * qu'il va utiliser, sans état caché. Pas d'`autoSubmit` — on choisit, puis on
 * valide avec le bouton de l'article.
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

  buildHoles();
  buildPlay();
  buildCreate();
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
    description: "Bring your ball to your feet. Costs one stroke.",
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
    description: holes.length + " holes · par " + par + " · start at hole 1 and play to the end.",
    buy: "Play",
    priority: 2000,
    canBuy: holes.length > 0,
  });
  put(PLAY, "play.practice", {
    image: "Pine Grass",
    title: "Practice here",
    description: "A real ball at your feet. Nothing is built, nothing is scored.",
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
 * encore de joueur) et pour la copie de chaque propriétaire : la liste des maps
 * et la map courante sont des paramètres, pas un état caché.
 *
 * Chaque bouton qui agit sur une map porte la liste des maps (`mapInput`) et se
 * valide avec son propre bouton : on choisit, puis on appuie. Aucun
 * `autoSubmit` : dérouler la liste ne doit jamais lancer l'action.
 *
 * Il n'y a PAS de bouton « Edit a map » : la map sur laquelle on agit DEVIENT
 * la map éditée (`shop.targetMap` → `actions.focusCourse`). Marquer un départ
 * ou un trou sur `gen-2` suffit donc à basculer dessus, et supprimer une map
 * pour la refaire est le seul « choix » dont on a besoin.
 *
 * @param {Array<object>} list les maps éditables
 * @param {string|null} currentId la map que les boutons proposent par défaut
 * @param {object|null} editing la map éditée (pour rédiger la description)
 * @param {object|null} draft le brouillon du joueur (tee / trou en attente)
 */
function createItems(list, currentId, editing, draft, seed) {
  const maps = mapInput(list, currentId);
  const none = list.length === 0;
  const ready = Boolean(draft && draft.tee && draft.hole);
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
      description: "You are teleported into a zone of the chosen size: build your course there.",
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
      userInput: maps,
    },
    "create.hole": {
      image: "Finish Block",
      title: "Mark the hole",
      description: "Select the hole spot.",
      buy: "Mark",
      priority: 610,
      canBuy: !none,
      userInput: maps,
    },
    "create.add": {
      image: "Iron Hammer",
      title: "Add the hole",
      description: "How many shots to finish this hole?",
      buy: "Add",
      priority: 600,
      canBuy: ready,
      userInput: { type: "number", placeholderText: "shots", initialValue: "3" },
    },
    "create.mode": {
      image: "Iron Spade",
      title: "Path mode",
      description: "Redraws every hole: line, slalom or whirl, normal or large.",
      buy: "Apply",
      priority: 590,
      canBuy: built,
      hidden: !built,
      userInput: {
        type: "dropdown",
        dropdownOptions: PATH_MODES.map(function (mode) {
          return mode.label;
        }),
        initialValue: pathMode(editing && editing.mode) ? pathMode(editing.mode).label : PATH_MODES[0].label,
      },
    },
    "create.publish": {
      image: "Book",
      title: live ? "Rename the map" : "Publish the map",
      description: live
        ? "Renames " + editing.name + " in Play."
        : "Publishes " + (editing ? editing.name : "the map") + " · the map you last worked on.",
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
      description: "Pick the map, then press Delete: no undo, its holes are dropped, its blocks stay.",
      buy: "Delete",
      priority: 400,
      canBuy: !none,
      userInput: maps,
    },
  };
}

/**
 * Écrit les articles de Create pour tout le monde (`playerId` null) ou pour un
 * joueur. Un non-propriétaire ne reçoit que des copies masquées.
 */
function writeCreate(playerId, owner) {
  const list = editableCourses();
  const draft = playerId ? actions.draftOf(playerId) : null;
  const editing = draft && draft.courseId ? store.findCourse(draft.courseId) : null;
  const currentId = editing ? editing.id : list.length ? list[0].id : null;
  const seed = playerId ? actions.mapSeed(playerId) : actions.freeSeed();
  const specs = createItems(list, currentId, editing, draft, seed);
  for (const key in specs) {
    const spec = owner ? specs[key] : hiddenCopy();
    if (playerId) putFor(playerId, CREATE, key, spec);
    else put(CREATE, key, spec);
  }
}

function buildCreate() {
  writeCreate(null, true);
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
  const owner = store.isOwner(playerId);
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
    description: mainHoles.length + " holes · par " + mainPar + " · start at hole 1 and play to the end.",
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

  /* --- Create --- */
  writeCreate(playerId, owner);

  /* --- Utilitaires (catégorie de Bloxd) : seulement avec une balle --- */
  putFor(playerId, UTIL, "util.ball", ballSpec(hasBall(playerId)));
}

function hiddenCopy() {
  return { image: "Bedrock", title: "—", description: "", buy: "—", hidden: true, canBuy: false };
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

  switch (key) {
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
        hud.overShop(playerId, [text("Pick a map from the list first.", hud.COLOURS.info)]);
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
      if (!ownerOnly(playerId)) break;
      const size = Math.round(Number(input) || 0);
      if (!size) {
        hud.overShop(playerId, [text("Pick a size in the list, then press Generate.", hud.COLOURS.info)]);
        break;
      }
      actions.generateZone(playerId, size);
      break;
    }
    case "create.seed":
      if (!ownerOnly(playerId)) break;
      actions.setSeed(playerId, input);
      break;
    case "create.tee":
      if (!ownerOnly(playerId)) break;
      if (targetMap(playerId, input)) actions.markTee(playerId);
      break;
    case "create.hole":
      if (!ownerOnly(playerId)) break;
      if (targetMap(playerId, input)) actions.markHole(playerId);
      break;
    case "create.add": {
      if (!ownerOnly(playerId)) break;
      const shots = Math.round(Number(input) || 0);
      if (!shots) {
        hud.overShop(playerId, [text("Type how many shots, then press Add.", hud.COLOURS.info)]);
        break;
      }
      actions.addHole(playerId, Math.min(MAX_SHOTS, Math.max(1, shots)));
      break;
    }
    case "create.mode": {
      if (!ownerOnly(playerId)) break;
      actions.applyPathMode(playerId, input);
      break;
    }
    case "create.publish": {
      if (!ownerOnly(playerId)) break;
      actions.publishCourse(playerId, input);
      /* La map entre (ou change) dans la liste publique de Play : elle doit
       * apparaître tout de suite pour tout le monde, pas au prochain
       * redémarrage. */
      rebuild();
      break;
    }
    case "create.remove": {
      if (!ownerOnly(playerId)) break;
      const doomed = courseIdFromOption(input);
      if (!doomed) {
        hud.overShop(playerId, [text("Pick a map in the list, then press Delete.", hud.COLOURS.info)]);
        break;
      }
      actions.deleteCourse(playerId, doomed);
      break;
    }
    default:
      return false;
  }

  /* Un achat change presque toujours l'état : brouillon, partie en cours,
   * vent, valeur d'un réglage. On réécrit les articles du joueur tout de suite
   * pour que le Shop ne mente pas s'il le rouvre. */
  refresh(playerId);
  return true;
}

/**
 * La map sur laquelle un bouton de construction agit. Le bouton porte sa
 * propre liste : la valeur choisie devient la map éditée, donc un clic suffit
 * (pas besoin d'avoir « Select » avant). Sans valeur — cas dégénéré, aucune
 * map — on garde le brouillon et l'action dira elle-même qu'il manque une map.
 *
 * @returns {boolean} faux si la map choisie n'existe plus
 */
function targetMap(playerId, input) {
  const chosen = courseIdFromOption(input);
  if (!chosen) return true;
  if (actions.focusCourse(playerId, chosen)) return true;
  hud.shopError(playerId, [text("Unknown map: " + chosen + ".", hud.COLOURS.bad)]);
  return false;
}

function ownerOnly(playerId) {
  if (store.isOwner(playerId)) return true;
  hud.shopError(playerId, [text("Only the world owner can do that.", hud.COLOURS.bad)]);
  return false;
}

/* ------------------------------------------------------------------ *
 * Rechargement
 * ------------------------------------------------------------------ */

/** Reconstruit les articles qui suivent la liste des maps. */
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
