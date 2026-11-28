/* Les commandes de chat : `/gr …`.
 *
 * Deux familles, et c'est volontaire :
 *   - JOUER : start, stop, again, status, ball, top, pb, demo ;
 *   - CONSTRUIRE : pos, new, use, tee, holepos, add, delhole, delmap, dump.
 *
 * Les secondes existent parce qu'une map se bâtit en marchant : on se place
 * sur le bloc de départ, `/gr tee`, on marche jusqu'au trou, `/gr holepos`,
 * `/gr add 3`, et le trou est ajouté — sans jamais ouvrir un éditeur. La table
 * produite par `/gr dump` se colle ensuite dans `src/config.js` pour être
 * versionnée, ou reste dans la base du lobby telle quelle.
 */

import { rank } from "../core/round.js";
import { formatDuration, formatToPar } from "../utils/math.js";
import { bold, say, text } from "../utils/text.js";
import * as course from "./course.js";
import * as demo from "./demo.js";
import * as hud from "./hud.js";
import * as session from "./session.js";
import * as store from "./store.js";

/* Brouillon de construction par joueur : la dernière case « départ » et la
 * dernière case « trou » posées, en attendant `/gr add`. */
const scratch = new Map();

function scratchFor(playerId) {
  let state = scratch.get(playerId);
  if (!state) {
    state = { courseId: null, tee: null, hole: null };
    scratch.set(playerId, state);
  }
  return state;
}

export function forgetPlayer(playerId) {
  scratch.delete(playerId);
}

function ownerOnly(playerId) {
  if (store.isOwner(playerId)) return true;
  hud.plainError(playerId, "Commande réservée au propriétaire du monde.");
  return false;
}

function editCourse(playerId) {
  const state = scratchFor(playerId);
  const selected = state.courseId ? store.findCourse(state.courseId) : null;
  if (selected) return selected;
  const list = store.allCourses();
  if (!list.length) return null;
  state.courseId = list[0].id;
  return list[0];
}

function showHelp(playerId) {
  const t = text;
  const c = hud.COLOURS;
  const rows = [
    [bold("Golf Rush — commandes", c.title)],
    [t("/gr start [map]", c.stroke), t("  lancer une partie (défaut : la première map)", c.info)],
    [t("/gr stop", c.stroke), t("  abandonner", c.info), t("   ·  ", c.info), t("/gr again", c.stroke), t("  rejouer la même map", c.info)],
    [t("/gr status", c.stroke), t("  où j'en suis (trou, coups, distance)", c.info)],
    [t("/gr ball", c.stroke), t("  ramener ma balle à moi (+1 coup)", c.info)],
    [t("/gr top", c.stroke), t("  classement de la session", c.info), t("   ·  ", c.info), t("/gr pb", c.stroke), t("  mes records", c.info)],
    [t("/gr demo", c.stroke), t("  bâtir un trou d'essai devant moi et jouer (propriétaire)", c.info)],
    [bold("Construire une map", c.title)],
    [t("/gr new <id> [nom]", c.stroke), t("  créer une map", c.info), t("   ·  ", c.info), t("/gr use <id>", c.stroke), t("  choisir la map à éditer", c.info)],
    [t("/gr pos", c.stroke), t("  ma position et le bloc sous mes pieds", c.info)],
    [t("/gr tee", c.stroke), t("  marquer le départ ici", c.info), t("   ·  ", c.info), t("/gr holepos", c.stroke), t("  marquer le trou ici", c.info)],
    [t("/gr add [par]", c.stroke), t("  ajouter le trou marqué", c.info), t("   ·  ", c.info), t("/gr dump", c.stroke), t("  la table à coller", c.info)],
    [bold("Réglages", c.title), t("  /gr set <clé> <valeur>", c.stroke), t("  (propriétaire)", c.info), t("   ·  ", c.info), t("/gr settings", c.stroke), t("  valeurs", c.info)],
    [t("Coup : ", c.info), t("garde le clic gauche", c.stroke), t(" pour charger la puissance, ", c.info), t("relâche", c.stroke), t(" pour frapper. Tu vises avec la caméra : vers le haut = balle qui monte.", c.info)],
  ];
  hud.help(playerId, rows);
}

function showSettings(playerId, values, title) {
  const keys = store.settingKeys();
  const rows = [[bold(title, hud.COLOURS.title)]];
  let line = [];
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    line.push(key + "=" + values[key]);
    if (line.length === 4) {
      rows.push([text("  " + line.join("  "), hud.COLOURS.info)]);
      line = [];
    }
  }
  if (line.length) rows.push([text("  " + line.join("  "), hud.COLOURS.info)]);
  hud.help(playerId, rows);
}

function showCourses(playerId) {
  const list = store.allCourses();
  if (!list.length) {
    hud.warn(playerId, "Aucune map. `/gr new <id>` pour en créer une, `/gr demo` pour tester tout de suite.");
    return;
  }
  const state = scratchFor(playerId);
  const rows = [[bold("Maps", hud.COLOURS.title)]];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    const selected = state.courseId === item.id ? " ←" : "";
    const par = item.holes.reduce(function (sum, hole) {
      return sum + (Number(hole.par) || 0);
    }, 0);
    rows.push([
      text("  " + item.id, hud.COLOURS.stroke),
      text("  " + item.name + " · " + item.holes.length + " trou(s) · par " + par + selected, hud.COLOURS.info),
    ]);
  }
  hud.help(playerId, rows);
}

function showPosition(playerId) {
  let pos = null;
  try {
    pos = api.getPosition(playerId);
  } catch (_) {}
  const standing = course.standingBlock(playerId);
  if (!pos || !standing) {
    hud.plainError(playerId, "Position illisible.");
    return;
  }
  const under = course.blockName(standing[0], standing[1], standing[2]);
  const facing = course.facingHorizontal(playerId);
  const front = [
    Math.floor(pos[0] + facing[0] * 2),
    Math.floor(pos[1] - 0.5),
    Math.floor(pos[2] + facing[1] * 2),
  ];
  const frontBlock = course.blockName(front[0], front[1], front[2]);
  hud.info(playerId, [
    text("debout sur ", hud.COLOURS.info),
    bold("[" + standing.join(", ") + "]", hud.COLOURS.stroke),
    text(" " + (under || "?"), hud.COLOURS.info),
    text(" · devant : " + (frontBlock || "?") + " [" + front.join(", ") + "]", hud.COLOURS.info),
  ]);
  say(playerId, [text(course.pasteHole(standing, null, 3), hud.COLOURS.stroke)]);
}

function startRound(playerId, mapId) {
  let target = mapId ? store.findCourse(mapId) : null;
  if (mapId && !target) {
    hud.plainError(playerId, "Map inconnue : " + mapId + ". `/gr maps` pour la liste.");
    return;
  }
  if (!target) {
    const state = scratchFor(playerId);
    target = (state.courseId && store.findCourse(state.courseId)) || store.firstCourse();
  }
  if (!target) {
    hud.plainError(playerId, "Aucune map définie. `/gr demo` pour tester, `/gr new <id>` pour créer.");
    return;
  }
  const result = session.start(playerId, target, Date.now());
  if (!result.ok) hud.plainError(playerId, result.reason + ".");
}

function addHole(playerId, parToken) {
  const target = editCourse(playerId);
  if (!target) {
    hud.plainError(playerId, "Aucune map : `/gr new <id>` d'abord.");
    return;
  }
  const state = scratchFor(playerId);
  if (!state.tee) {
    hud.plainError(playerId, "Place-toi au départ et tape `/gr tee` d'abord.");
    return;
  }
  if (!state.hole) {
    hud.plainError(playerId, "Place-toi sur le trou et tape `/gr holepos` d'abord.");
    return;
  }
  const par = Math.max(1, Math.round(Number(parToken) || 3));
  const hole = store.addHole(target, state.tee, state.hole, par);
  say(playerId, [
    text("Trou " + target.holes.length + " ajouté à ", hud.COLOURS.good),
    bold(target.id, hud.COLOURS.stroke),
    text(" · " + target.holes.length + " trou(s) au total", hud.COLOURS.info),
  ]);
  say(playerId, [text("  " + course.pasteHole(hole.tee, hole.hole, hole.par), hud.COLOURS.stroke)]);
  state.tee = null;
  state.hole = null;
}

function demoRound(playerId) {
  const built = demo.build(playerId, function (courseRef) {
    const result = session.start(playerId, courseRef, Date.now());
    if (!result.ok) hud.plainError(playerId, result.reason + ".");
  });
  if (built && built.error) hud.plainError(playerId, "Terrain d'essai impossible : " + built.error + ".");
  else hud.info(playerId, "Construction du terrain d'essai (" + built.blocks + " blocs)…");
}

function showRanking(playerId) {
  const state = scratchFor(playerId);
  const active = session.get(playerId);
  const courseId = active ? active.course.id : state.courseId;
  const entries = rank(store.resultsFor(courseId || null));
  say(playerId, hud.ranking(entries.slice(0, 12)));
}

function showRecords(playerId) {
  const list = store.allCourses();
  const rows = [[bold("Records personnels", hud.COLOURS.title)]];
  let found = false;
  for (let i = 0; i < list.length; i++) {
    const best = store.personalBest(playerId, list[i].id);
    if (!best) continue;
    found = true;
    rows.push([
      text("  " + list[i].id + " ", hud.COLOURS.stroke),
      text(formatDuration(best.timeMs) + " · " + best.strokes + " coups", hud.COLOURS.info),
    ]);
  }
  if (!found) rows.push([text("  Aucun record : finis une map.", hud.COLOURS.info)]);
  hud.help(playerId, rows);
}

/**
 * Point d'entrée : appelé par `playerCommand`.
 * @returns {boolean} true si la commande nous appartenait (le chat est alors
 * considéré comme consommé par l'appelant).
 */
export function handle(playerId, raw) {
  const input = String(raw === undefined || raw === null ? "" : raw).trim();
  if (!input) return false;
  const cleaned = input.replace(/^[!/]/, "").trim();
  const parts = cleaned.split(/\s+/);
  const head = (parts.shift() || "").toLowerCase();
  if (head !== "gr" && head !== "golf" && head !== "golfrush") return false;

  const verb = (parts.shift() || "help").toLowerCase();
  const argument = parts[0];

  switch (verb) {
    case "help":
    case "aide":
    case "?":
      showHelp(playerId);
      return true;

    case "start":
    case "play":
    case "go":
    case "jouer":
      startRound(playerId, argument);
      return true;

    case "again":
    case "rejouer":
    case "restart": {
      const active = session.get(playerId);
      /* On rejoue l'objet de map, pas son identifiant : le terrain d'essai
       * n'est pas dans la table et ne se retrouverait pas par son id. */
      if (active && active.course) {
        const result = session.start(playerId, active.course, Date.now());
        if (!result.ok) hud.plainError(playerId, result.reason + ".");
        return true;
      }
      startRound(playerId, argument);
      return true;
    }

    case "stop":
    case "quit":
    case "abandon":
    case "leave":
      if (session.stop(playerId)) hud.info(playerId, "Partie abandonnée.");
      else hud.info(playerId, "Tu n'as pas de partie en cours.");
      return true;

    case "status":
    case "etat":
    case "score": {
      const info = session.describe(playerId, Date.now());
      if (!info) {
        hud.info(playerId, "Pas de partie en cours. `/gr start` ou `/gr demo`.");
        return true;
      }
      hud.info(playerId, [
        bold(info.course, hud.COLOURS.title),
        text(" · trou " + (info.holeIndex + 1) + "/" + info.holeCount, hud.COLOURS.info),
        text(" · par " + info.par, hud.COLOURS.info),
        text(" · " + info.strokes + " coup(s)", hud.COLOURS.stroke),
        text(" · " + Math.round(info.distance) + " blocs du trou", hud.COLOURS.info),
        text(" · " + info.time, hud.COLOURS.info),
        text(" · total " + info.total.strokes + " (" + formatToPar(info.total.toPar) + ")", hud.COLOURS.info),
      ]);
      return true;
    }

    case "ball":
    case "balle":
      if (session.bringBallToPlayer(playerId)) {
        hud.info(playerId, "Balle ramenée à tes pieds · +1 coup.");
      } else {
        hud.info(playerId, "Pas de partie en cours.");
      }
      return true;

    case "top":
    case "classement":
    case "leaderboard":
      showRanking(playerId);
      return true;

    case "pb":
    case "records":
      showRecords(playerId);
      return true;

    case "demo":
    case "test":
      /* Le terrain d'essai ÉCRIT des blocs : c'est la seule commande de jeu
       * capable d'abîmer un parcours. Réservée au propriétaire. */
      if (!ownerOnly(playerId)) return true;
      demoRound(playerId);
      return true;

    case "maps":
    case "courses":
    case "map":
      showCourses(playerId);
      return true;

    case "new": {
      if (!ownerOnly(playerId)) return true;
      if (!argument) {
        hud.plainError(playerId, "Usage : /gr new <id> [nom]");
        return true;
      }
      const name = parts.slice(1).join(" ") || argument;
      const created = store.addCourse(argument, name);
      if (!created) {
        hud.plainError(playerId, "Cette map existe déjà : " + argument);
        return true;
      }
      scratchFor(playerId).courseId = created.id;
      hud.info(playerId, "Map « " + created.name + " » créée. Marque le départ : `/gr tee`.");
      return true;
    }

    case "use":
    case "edit": {
      if (!argument) {
        hud.plainError(playerId, "Usage : /gr use <id>");
        return true;
      }
      const target = store.findCourse(argument);
      if (!target) {
        hud.plainError(playerId, "Map inconnue : " + argument);
        return true;
      }
      scratchFor(playerId).courseId = target.id;
      hud.info(playerId, "Map d'édition : " + target.name + " (" + target.holes.length + " trou(s)).");
      return true;
    }

    case "pos":
    case "where":
    case "ici":
      showPosition(playerId);
      return true;

    case "tee":
    case "depart": {
      const standing = course.standingBlock(playerId);
      if (!standing) {
        hud.plainError(playerId, "Position illisible.");
        return true;
      }
      const state = scratchFor(playerId);
      state.tee = standing;
      const target = editCourse(playerId);
      hud.info(playerId, [
        text("Départ marqué ", hud.COLOURS.good),
        bold("[" + standing.join(", ") + "]", hud.COLOURS.stroke),
        text(" · map " + (target ? target.id : "aucune (fais `/gr new`)") + " · marque le trou : `/gr holepos`", hud.COLOURS.info),
      ]);
      return true;
    }

    case "holepos":
    case "arrivee": {
      const standing = course.standingBlock(playerId);
      if (!standing) {
        hud.plainError(playerId, "Position illisible.");
        return true;
      }
      const state = scratchFor(playerId);
      state.hole = standing;
      hud.info(playerId, [
        text("Trou marqué ", hud.COLOURS.good),
        bold("[" + standing.join(", ") + "]", hud.COLOURS.stroke),
        text(" · `/gr add 3` pour ajouter le trou (par 3).", hud.COLOURS.info),
      ]);
      return true;
    }

    case "add":
    case "ajouter":
      if (!ownerOnly(playerId)) return true;
      addHole(playerId, argument);
      return true;

    case "delhole": {
      if (!ownerOnly(playerId)) return true;
      const target = editCourse(playerId);
      const index = Math.round(Number(argument));
      if (!target || !Number.isFinite(index)) {
        hud.plainError(playerId, "Usage : /gr delhole <numéro>");
        return true;
      }
      if (!store.removeHole(target, index - 1)) {
        hud.plainError(playerId, "Numéro de trou invalide (1 → " + target.holes.length + ").");
        return true;
      }
      hud.info(playerId, "Trou " + index + " supprimé de " + target.id + ".");
      return true;
    }

    case "delmap": {
      if (!ownerOnly(playerId)) return true;
      if (!argument || !store.removeCourse(argument)) {
        hud.plainError(playerId, "Usage : /gr delmap <id>");
        return true;
      }
      if (scratchFor(playerId).courseId === argument) scratchFor(playerId).courseId = null;
      hud.info(playerId, "Map « " + argument + " » supprimée.");
      return true;
    }

    case "dump": {
      if (!ownerOnly(playerId)) return true;
      hud.info(playerId, "Table des maps (à coller dans src/config.js) :");
      hud.help(playerId, store.coursesAsCode().split("\n"));
      return true;
    }

    case "set": {
      if (!ownerOnly(playerId)) return true;
      const key = argument;
      const value = parts[1];
      if (!key || value === undefined) {
        hud.plainError(playerId, "Usage : /gr set <clé> <valeur> · `/gr settings` pour les clés.");
        return true;
      }
      if (!store.setSetting(key, value)) {
        hud.plainError(playerId, "Réglage inconnu ou valeur invalide : " + key + " = " + value);
        return true;
      }
      store.saveSettings();
      hud.info(playerId, [
        text(key + " = ", hud.COLOURS.info),
        bold(String(store.settings()[key]), hud.COLOURS.good),
        text(" (enregistré)", hud.COLOURS.info),
      ]);
      return true;
    }

    case "settings":
    case "reglages":
      showSettings(playerId, store.settings(), "Réglages actuels");
      return true;

    case "defaults":
    case "defauts":
      showSettings(playerId, store.defaultSettings(), "Valeurs par défaut (config.js)");
      return true;

    case "reset": {
      if (!ownerOnly(playerId)) return true;
      store.resetSettings();
      hud.info(playerId, "Réglages remis aux valeurs de config.js.");
      return true;
    }

    case "reload":
      if (!ownerOnly(playerId)) return true;
      store.reload();
      hud.info(playerId, "Maps et réglages relus depuis la base du lobby.");
      return true;

    case "clear":
      if (!ownerOnly(playerId)) return true;
      store.clearResults();
      hud.info(playerId, "Classement de la session vidé.");
      return true;

    default:
      hud.plainError(playerId, "Commande inconnue : " + verb + ". `/gr help`.");
      return true;
  }
}
