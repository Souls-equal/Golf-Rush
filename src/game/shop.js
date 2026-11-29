/* Le Shop : toute l'interface du joueur.
 *
 * Plus une commande à taper. Quatre catégories, et c'est tout :
 *
 *   Play       les 14 trous du parcours principal, la pratique sur place et
 *              les maps des joueurs (une liste déroulante) ;
 *   Create     générer une zone, créer une map en marchant (départ / trou /
 *              ajout), supprimer, recalculer les pars, exporter ;
 *   Clubhouse  l'état de sa partie, sa balle, les classements, les clubs, le
 *              vent, les règles ;
 *   Tuning     un bouton par réglage, avec sa valeur actuelle (propriétaire).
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
 *     zone, par, réglage), donc l'article dit ce qu'il va faire ;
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
 *   choisir · livre = lire · hache = club · clé = régler · bedrock = supprimer
 *   · bâton = mesurer · boule de neige = vent.
 *
 * `tests/shop.test.js` vérifie que chaque image existe vraiment dans ces listes.
 */

import { GEN } from "../config.js";
import { text } from "../utils/text.js";
import * as actions from "./actions.js";
import * as course from "./course.js";
import * as hud from "./hud.js";
import * as session from "./session.js";
import * as store from "./store.js";
import * as wind from "./wind.js";

export const PLAY = "golf.play";
export const CREATE = "golf.create";
export const CLUB = "golf.club";
export const TUNE = "golf.tune";

const MAIN_ID = "main";
const SIZES = [48, 64, 96, 128, 192];
const PARS = [1, 2, 3, 4, 5, 6, 7];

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

/** Les maps jouables : celles qui ont au moins un trou. */
export function playerCourses() {
  return store.allCourses().filter(function (entry) {
    return entry && entry.id !== MAIN_ID && entry.holes && entry.holes.length > 0;
  });
}

function optionLabel(entry) {
  return entry.id + " · " + entry.name;
}

function courseIdFromOption(option) {
  const raw = String(option || "");
  const cut = raw.indexOf(" · ");
  return (cut >= 0 ? raw.slice(0, cut) : raw).trim();
}

function optionsFor(list) {
  return list.map(optionLabel);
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
  category(CREATE, "Create", "Generate a zone or build a hole by walking.", 300);
  category(CLUB, "Clubhouse", "Your round, the leaderboard, your clubs and the wind.", 200);
  category(TUNE, "Tuning", "One button per setting: the value is shown, tap to change it.", 100);

  buildHoles();
  buildPlay();
  buildCreate();
  buildClub();
  buildTuning();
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
 * @param {Array<object>} list les maps éditables
 * @param {string|null} currentId la map que les boutons proposent par défaut
 * @param {object|null} editing la map éditée (pour rédiger la description)
 * @param {object|null} draft le brouillon du joueur (tee / trou en attente)
 */
function createItems(list, currentId, editing, draft, seed) {
  const maps = mapInput(list, currentId);
  const none = list.length === 0;
  const ready = Boolean(draft && draft.tee && draft.hole);
  const editingText = editing ? "Now editing " + editing.id + "." : "Choose the map to work on.";
  return {
    "create.zone": {
      image: "Overgrown Grass Block",
      title: "Generate a zone",
      description:
        "Seed " + seed + ": basic hills of fairway, always the same ones. Pick a size, then press Generate.",
      buy: "Generate",
      priority: 900,
      userInput: numberInput(SIZES, GEN.size),
    },
    "create.seed": {
      image: "Stick",
      title: "Map seed",
      description:
        "Now " + seed + ". Type a number or a word, then press Set: the same seed always rebuilds the same hills at the same place.",
      buy: "Set",
      priority: 890,
      userInput: { type: "text", placeholderText: "seed or word", initialValue: String(seed) },
    },
    "create.new": {
      image: "Book",
      title: "New map",
      description: "Type a name, then press Create. You mark the tee and the hole by walking.",
      buy: "Create",
      priority: 800,
      userInput: { type: "text", placeholderText: "map name", wordCharsOnly: true },
    },
    "create.select": {
      image: "Compass",
      title: "Edit a map",
      description: editingText + " Every map you can edit is in the list.",
      buy: "Select",
      priority: 700,
      canBuy: !none,
      userInput: maps,
    },
    "create.tee": {
      image: "Block of Gold",
      title: "Mark the tee",
      description:
        "Stand where the hole starts, pick the map, then press Mark: Block of Gold under you, a grass apron around. Seed + spot decide the exact shape.",
      buy: "Mark",
      priority: 620,
      canBuy: !none,
      userInput: maps,
    },
    "create.hole": {
      image: "Finish Block",
      title: "Mark the hole",
      description:
        "Stand where the hole ends, pick the map, then press Mark: Finish Block, a grass ring, a green and the path from the tee. Seed + both spots decide the shape.",
      buy: "Mark",
      priority: 610,
      canBuy: !none,
      userInput: maps,
    },
    "create.add": {
      image: "Iron Hammer",
      title: "Add the hole",
      description: ready
        ? "The tee and the finish are ready. Pick the par, then press Add."
        : "Mark the tee and the hole first. Pick the par, then press Add.",
      buy: "Add",
      priority: 600,
      canBuy: ready,
      userInput: numberInput(PARS, 3),
    },
    "create.undo": {
      image: "Wrench",
      title: "Remove the last hole",
      description: "Pick the map, then press Remove: its last hole is dropped, its blocks stay.",
      buy: "Remove",
      priority: 500,
      canBuy: !none,
      userInput: maps,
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
    "create.autopar": {
      image: "Stick",
      title: "Recompute the pars",
      description: "Pick the map, then press Recompute: every par from the real tee-to-hole distance.",
      buy: "Recompute",
      priority: 300,
      canBuy: !none,
      userInput: maps,
    },
    "create.dump": {
      image: "Book",
      title: "Export the map table",
      description: "Print the maps to paste into src/config.js.",
      buy: "Print",
      priority: 200,
    },
    "create.reload": {
      image: "Compass",
      title: "Reload from the database",
      description: "Re-read the maps and the tuning saved in this lobby.",
      buy: "Reload",
      priority: 100,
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

function buildClub() {
  put(CLUB, "club.howto", {
    image: "Book",
    title: "How to play",
    description: "The three gestures, in the chat.",
    buy: "Show",
    priority: 900,
  });
  put(CLUB, "club.status", {
    image: "Compass",
    title: "My round",
    description: "Hole, strokes, distance, time.",
    buy: "Show",
    priority: 800,
  });
  put(CLUB, "club.ball", {
    image: "White Wool",
    title: "Bring my ball",
    description: "Your ball at your feet. Costs one stroke.",
    buy: "Bring",
    priority: 700,
  });
  put(CLUB, "club.top", {
    image: "Homing Beacon",
    title: "Session leaderboard",
    description: "The best rounds played since the world started.",
    buy: "Show",
    priority: 600,
  });
  put(CLUB, "club.pb", {
    image: "Book",
    title: "My records",
    description: "Your best time and stroke count, map by map.",
    buy: "Show",
    priority: 500,
  });
  put(CLUB, "club.maps", {
    image: "Compass",
    title: "Map list",
    description: "Every map in this world, and which one you are editing.",
    buy: "Show",
    priority: 450,
  });
  put(CLUB, "club.clubs", {
    image: "Iron Hammer",
    title: "My clubs",
    description: "The four clubs and what each one does.",
    buy: "Show",
    priority: 400,
  });
  put(CLUB, "club.give", {
    image: "Iron Hoe",
    title: "Get the missing clubs",
    description: "Putter, Iron, Driver, Wedge — added to your inventory.",
    buy: "Get",
    priority: 300,
  });
  put(CLUB, "club.rename", {
    image: "Wrench",
    title: "Rename my clubs",
    description: "Replace plain items with named, described clubs.",
    buy: "Rename",
    priority: 200,
  });
  put(CLUB, "club.wind", {
    image: "Snowball",
    title: "The wind",
    description: "Direction and speed. High shots drift more.",
    buy: "Show",
    priority: 150,
  });
  put(CLUB, "club.gust", {
    image: "Snowball",
    title: "Force a gust",
    description: "Turn the wind now instead of waiting.",
    buy: "Gust",
    priority: 100,
  });
  put(CLUB, "club.wind.toggle", {
    image: "Wrench",
    title: "Wind: on",
    description: "Turn the wind off or on for everyone.",
    buy: "Toggle",
    priority: 90,
  });
}

function buildTuning() {
  const keys = store.settingKeys();
  const values = store.settings();
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    put(TUNE, "tune." + key, {
      image: "Wrench",
      title: key,
      description: "Now " + values[key] + " · default " + store.defaultSettings()[key],
      buy: "Set",
      priority: 1000 - i,
      userInput: { type: "text", initialValue: String(values[key]) },
    });
  }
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

  const maps = playerCourses();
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
  const editing = draft.courseId ? store.findCourse(draft.courseId) : null;
  putFor(playerId, CREATE, "create.draft", {
    image: "Overgrown Pine Grass Block",
    title: editing ? "Editing " + editing.id : "No map selected",
    description: draftSummary(editing, draft),
    buy: "—",
    priority: 950,
    canBuy: false,
  });
  writeCreate(playerId, owner);

  /* --- Clubhouse --- */
  putFor(playerId, CLUB, "club.gust", owner ? gustCopy() : hiddenCopy());
  putFor(playerId, CLUB, "club.wind.toggle", owner ? windToggleCopy() : hiddenCopy());

  /* --- Tuning --- */
  const keys = store.settingKeys();
  const values = store.settings();
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    putFor(
      playerId,
      TUNE,
      "tune." + key,
      owner
        ? {
            image: "Wrench",
            title: key,
            description: "Now " + values[key] + " · default " + store.defaultSettings()[key],
            buy: "Set",
            priority: 1000 - i,
            userInput: { type: "text", initialValue: String(values[key]) },
          }
        : hiddenCopy(),
    );
  }
}

/** Le résumé du brouillon : « Tee ✓ · Hole — · 3 holes ». */
function draftSummary(editing, draft) {
  if (!editing) return "Generate a zone or create a map, then mark the tee and the finish.";
  return (
    (draft.tee ? "Tee ✓" : "Tee —") +
    " · " +
    (draft.hole ? "Finish ✓" : "Finish —") +
    " · " +
    editing.holes.length +
    " hole(s)" +
    (Number(editing.seed) >= 1 ? " · seed " + editing.seed : "")
  );
}

function hiddenCopy() {
  return { image: "Bedrock", title: "—", description: "", buy: "—", hidden: true, canBuy: false };
}

function gustCopy() {
  return { image: "Snowball", title: "Force a gust", description: "Turn the wind now instead of waiting.", buy: "Gust", priority: 100 };
}

function windToggleCopy() {
  const info = wind.state();
  return {
    image: "Wrench",
    title: info.enabled ? "Wind: on" : "Wind: off",
    description: info.enabled
      ? "Now " + Math.round(info.speed * 10) / 10 + " b/s toward the " + info.direction + ". Tap to turn it off."
      : "Shots fly straight. Tap to turn the wind back on.",
    buy: "Toggle",
    priority: 90,
  };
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
      hud.plainError(playerId, [text("The main course is gone.", hud.COLOURS.bad)]);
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
        hud.plainError(playerId, [text("The main course is gone.", hud.COLOURS.bad)]);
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
        hud.info(playerId, [text("Pick a map from the list first.", hud.COLOURS.info)]);
        break;
      }
      actions.startCourse(playerId, chosen);
      break;
    }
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
        hud.info(playerId, [text("Pick a size in the list, then press Generate.", hud.COLOURS.info)]);
        break;
      }
      actions.generateZone(playerId, size);
      break;
    }
    case "create.seed":
      if (!ownerOnly(playerId)) break;
      actions.setSeed(playerId, input);
      break;
    }
    case "create.new":
      if (!ownerOnly(playerId)) break;
      if (!String(input).trim()) {
        hud.info(playerId, [text("Type a map name, then press Create.", hud.COLOURS.info)]);
        break;
      }
      actions.createCourse(playerId, input, input);
      break;
    case "create.select": {
      if (!ownerOnly(playerId)) break;
      const chosen = courseIdFromOption(input);
      if (!chosen) {
        hud.info(playerId, [text("Pick a map in the list, then press Select.", hud.COLOURS.info)]);
        break;
      }
      actions.selectCourse(playerId, chosen);
      break;
    }
    case "create.tee":
      if (!ownerOnly(playerId)) break;
      if (targetMap(playerId, input)) actions.markTee(playerId);
      break;
    case "create.hole":
      if (!ownerOnly(playerId)) break;
      if (targetMap(playerId, input)) actions.markHole(playerId);
      break;
    case "create.add":
      if (!ownerOnly(playerId)) break;
      actions.addHole(playerId, Math.round(Number(input) || 3));
      break;
    case "create.undo":
      if (!ownerOnly(playerId)) break;
      if (targetMap(playerId, input)) actions.removeLastHole(playerId);
      break;
    case "create.remove": {
      if (!ownerOnly(playerId)) break;
      const doomed = courseIdFromOption(input);
      if (!doomed) {
        hud.info(playerId, [text("Pick a map in the list, then press Delete.", hud.COLOURS.info)]);
        break;
      }
      actions.deleteCourse(playerId, doomed);
      break;
    }
    case "create.autopar":
      if (!ownerOnly(playerId)) break;
      if (targetMap(playerId, input)) actions.recomputePars(playerId);
      break;
    case "create.dump":
      if (!ownerOnly(playerId)) break;
      actions.dumpCourses(playerId);
      break;
    case "create.reload":
      if (!ownerOnly(playerId)) break;
      actions.reloadStore(playerId);
      rebuild();
      break;

    case "club.howto":
      actions.howToPlay(playerId);
      break;
    case "club.status":
      actions.status(playerId);
      break;
    case "club.ball":
      actions.bringBall(playerId);
      break;
    case "club.top":
      actions.ranking(playerId);
      break;
    case "club.pb":
      actions.records(playerId);
      break;
    case "club.maps":
      actions.listCourses(playerId);
      break;
    case "club.clubs":
      actions.clubsInfo(playerId);
      break;
    case "club.give":
      actions.giveClubs(playerId);
      break;
    case "club.rename":
      actions.renameClubs(playerId);
      break;
    case "club.wind":
      actions.windInfo(playerId);
      break;
    case "club.gust":
      if (!ownerOnly(playerId)) break;
      actions.windGust(playerId);
      break;
    case "club.wind.toggle":
      if (!ownerOnly(playerId)) break;
      actions.windToggle(playerId);
      break;

    default:
      if (key.indexOf("tune.") === 0) {
        if (!ownerOnly(playerId)) break;
        actions.setSetting(playerId, key.slice("tune.".length), input);
        break;
      }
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
  hud.plainError(playerId, [text("Unknown map: " + chosen + ".", hud.COLOURS.bad)]);
  return false;
}

function ownerOnly(playerId) {
  if (store.isOwner(playerId)) return true;
  hud.plainError(playerId, [text("Only the world owner can do that.", hud.COLOURS.bad)]);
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
