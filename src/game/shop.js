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
 * n'est débité, et `onPlayerBoughtShopItem` reçoit la clé de l'article. Les
 * articles qui dépendent du joueur (brouillon en cours, map choisie, vent)
 * sont réécrits pour ce joueur à l'ouverture du Shop — c'est le seul moment où
 * l'affichage peut mentir.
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
  put(PLAY, "play.map", {
    image: "Compass",
    title: "A player's map",
    description: "Pick a map made by a player and play it.",
    buy: "Play",
    priority: 400,
  });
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

/** Les articles de Create : une seule table, utilisée pour la version
 * globale et pour les copies par joueur (propriétaire / pas propriétaire). */
const CREATE_ITEMS = {
  "create.zone": {
    image: "Overgrown Grass Block",
    title: "Generate a zone",
    description: "Basic hills of fairway, far away. You are teleported there; then mark the tee and the finish.",
    buy: "Generate",
    priority: 900,
    userInput: { type: "dropdown", dropdownOptions: SIZES.map(String), autoSubmit: true },
  },
  "create.new": {
    image: "Book",
    title: "New map",
    description: "Name it, then mark the tee and the hole by walking.",
    buy: "Create",
    priority: 800,
    userInput: { type: "text", placeholderText: "map name", wordCharsOnly: true },
  },
  "create.select": {
    image: "Compass",
    title: "Edit a map",
    description: "Choose the map the next tee / hole marks go into.",
    buy: "Select",
    priority: 700,
  },
  "create.tee": {
    image: "Block of Gold",
    title: "Mark the tee",
    description: "Stand where the hole starts: swaps that block for a Block of Gold and paints a grass apron around it.",
    buy: "Mark",
    priority: 620,
  },
  "create.hole": {
    image: "Finish Block",
    title: "Mark the hole",
    description: "Stand where the hole ends: Finish Block, a wide grass ring and a jungle-grass green around it.",
    buy: "Mark",
    priority: 610,
  },
  "create.add": {
    image: "Iron Hammer",
    title: "Add the hole",
    description: "Keep the tee and the hole you just marked.",
    buy: "Add",
    priority: 600,
    userInput: { type: "dropdown", dropdownOptions: PARS.map(String), autoSubmit: true },
  },
  "create.undo": {
    image: "Wrench",
    title: "Remove the last hole",
    description: "Undo the hole you just added to the selected map.",
    buy: "Remove",
    priority: 500,
  },
  "create.remove": {
    image: "Bedrock",
    title: "Delete a map",
    description: "Forget a map at once, no undo: its holes are dropped, its blocks stay.",
    buy: "Delete",
    priority: 400,
  },
  "create.autopar": {
    image: "Stick",
    title: "Recompute the pars",
    description: "Every par from the real tee-to-hole distance.",
    buy: "Recompute",
    priority: 300,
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

function buildCreate() {
  for (const key in CREATE_ITEMS) put(CREATE, key, CREATE_ITEMS[key]);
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
  const editable = editableCourses();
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
  putFor(playerId, PLAY, "play.map", {
    image: "Compass",
    title: maps.length ? "A player's map" : "A player's map (none yet)",
    description: maps.length
      ? "Pick one of the " + maps.length + " map(s) made here."
      : "Nobody has built a map here yet. Create one!",
    buy: maps.length ? "Play" : "—",
    priority: 400,
    canBuy: maps.length > 0,
    userInput: maps.length
      ? { type: "dropdown", dropdownOptions: optionsFor(maps), shouldResetSelectionOnOptionsChange: true, autoSubmit: true }
      : undefined,
  });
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
  putFor(playerId, CREATE, "create.select", {
    image: "Compass",
    title: "Edit a map",
    description: editing ? "Now editing " + editing.id + "." : "Choose the map the next marks go into.",
    buy: "Select",
    priority: 700,
    canBuy: editable.length > 0,
    userInput: editable.length
      ? { type: "dropdown", dropdownOptions: optionsFor(editable), shouldResetSelectionOnOptionsChange: true, autoSubmit: true }
      : undefined,
  });
  putFor(playerId, CREATE, "create.remove", {
    image: "Bedrock",
    title: "Delete a map",
    description: "Forget a map at once, no undo: its holes are dropped, its blocks stay.",
    buy: "Delete",
    priority: 400,
    canBuy: editable.length > 0,
    userInput: editable.length ? { type: "dropdown", dropdownOptions: optionsFor(editable), autoSubmit: true } : undefined,
  });
  for (const key in CREATE_ITEMS) {
    putFor(playerId, CREATE, key, owner ? CREATE_ITEMS[key] : hiddenCopy());
  }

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
    " hole(s)"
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

    case "create.zone":
      if (!ownerOnly(playerId)) break;
      actions.generateZone(playerId, Math.round(Number(input) || GEN.size));
      break;
    case "create.new":
      if (!ownerOnly(playerId)) break;
      actions.createCourse(playerId, input, input);
      break;
    case "create.select":
      if (!ownerOnly(playerId)) break;
      actions.selectCourse(playerId, courseIdFromOption(input));
      break;
    case "create.tee":
      if (!ownerOnly(playerId)) break;
      actions.markTee(playerId);
      break;
    case "create.hole":
      if (!ownerOnly(playerId)) break;
      actions.markHole(playerId);
      break;
    case "create.add":
      if (!ownerOnly(playerId)) break;
      actions.addHole(playerId, Math.round(Number(input) || 3));
      break;
    case "create.undo":
      if (!ownerOnly(playerId)) break;
      actions.removeLastHole(playerId);
      break;
    case "create.remove":
      if (!ownerOnly(playerId)) break;
      actions.deleteCourse(playerId, courseIdFromOption(input));
      break;
    case "create.autopar":
      if (!ownerOnly(playerId)) break;
      actions.recomputePars(playerId);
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
  put(PLAY, "play.map", {
    image: "Compass",
    title: "A player's map",
    description: "Pick a map made by a player and play it.",
    buy: "Play",
    priority: 400,
  });
}

/** Remise à zéro (tests). */
export function reset() {
  built = false;
  holeItems = 0;
  lastError = "";
}
