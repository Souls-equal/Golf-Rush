/* La console du propriétaire.
 *
 * Le joueur ne tape plus rien : tout passe par le Shop (`src/game/shop.js`).
 * Ce module reste pour deux raisons, et deux seulement :
 *
 *   - le propriétaire du monde garde un accès direct pour réparer quelque
 *     chose en jeu (`/gr reload`, `/gr dump`) sans rouvrir le Shop ;
 *   - les tests de bout en bout pilotent le monde par ici, ce qui vérifie les
 *     mêmes fonctions que les boutons, sans dépendre du rendu du Shop.
 *
 * Aucune aide n'est affichée : `/gr help` renvoie vers le Shop, et un joueur
 * qui n'est pas propriétaire n'a pas de console du tout.
 */

import { bold, text } from "../utils/text.js";
import * as actions from "./actions.js";
import * as shop from "./shop.js";
import * as hud from "./hud.js";
import * as store from "./store.js";

export function forgetPlayer(playerId) {
  actions.forgetPlayer(playerId);
}

function notOwner(playerId) {
  hud.plainError(playerId, [text("Only the world owner can use the console. Everything else is in the Shop.", hud.COLOURS.bad)]);
}

/**
 * Entrée de la console : `playerCommand`.
 * @returns {boolean} true si la commande était la nôtre (le chat est consommé).
 */
export function handle(playerId, raw) {
  const input = String(raw === undefined || raw === null ? "" : raw).trim();
  if (!input) return false;
  const cleaned = input.replace(/^[!/]/, "").trim();
  const parts = cleaned.split(/\s+/);
  const head = (parts.shift() || "").toLowerCase();
  if (head !== "gr" && head !== "golf" && head !== "golfrush") return false;

  /* La console est réservée au propriétaire : les joueurs ont le Shop. */
  if (!store.isOwner(playerId)) {
    notOwner(playerId);
    return true;
  }

  const verb = (parts.shift() || "help").toLowerCase();
  const argument = parts[0];

  switch (verb) {
    case "help":
    case "?":
      hud.help(playerId, [
        [bold("Everything is in the Shop", hud.COLOURS.title)],
        [text("  Play · Create · Clubhouse · Tuning", hud.COLOURS.info)],
        [text("  This console stays for the owner: /gr reload, /gr dump, /gr status.", hud.COLOURS.info)],
      ]);
      return true;

    case "start":
    case "play":
    case "go":
      actions.startCourse(playerId, argument || null);
      return true;

    case "practice":
    case "tutorial":
    case "train":
      actions.practice(playerId);
      return true;

    case "again":
    case "restart":
      actions.again(playerId);
      return true;

    case "stop":
    case "quit":
    case "leave":
      actions.stopRound(playerId);
      return true;

    case "status":
    case "score":
      actions.status(playerId);
      return true;

    case "ball":
      actions.bringBall(playerId);
      return true;

    case "top":
    case "leaderboard":
      actions.ranking(playerId);
      return true;

    case "pb":
    case "records":
      actions.records(playerId);
      return true;

    case "maps":
    case "courses":
      actions.listCourses(playerId);
      return true;

    case "wind":
    case "vent": {
      const sub = String(argument || "").toLowerCase();
      if (sub === "now") actions.windGust(playerId);
      else if (sub === "on" || sub === "off") actions.windToggle(playerId);
      else actions.windInfo(playerId);
      return true;
    }

    case "clubs":
    case "club": {
      const sub = String(argument || "").toLowerCase();
      if (sub === "give") actions.giveClubs(playerId);
      else if (sub === "rename") actions.renameClubs(playerId);
      else actions.clubsInfo(playerId);
      return true;
    }

    case "new":
      actions.createCourse(playerId, argument, parts.slice(1).join(" ") || argument);
      shop.refresh(playerId);
      return true;

    case "use":
    case "edit":
      if (argument) actions.selectCourse(playerId, argument);
      else notOwner(playerId);
      shop.refresh(playerId);
      return true;

    case "pos":
    case "where":
      actions.showPosition(playerId);
      return true;

    case "tee":
      actions.markTee(playerId);
      return true;

    case "holepos":
    case "pin":
      actions.markHole(playerId);
      return true;

    case "add":
      actions.addHole(playerId, argument);
      return true;

    case "delhole": {
      const target = actions.editingCourse(playerId);
      const index = Math.round(Number(argument));
      if (!target || !Number.isFinite(index)) {
        hud.plainError(playerId, [text("Usage: /gr delhole <number>", hud.COLOURS.bad)]);
        return true;
      }
      if (!store.removeHole(target, index - 1)) {
        hud.plainError(playerId, [text("Invalid hole number (1 → " + target.holes.length + ").", hud.COLOURS.bad)]);
        return true;
      }
      hud.info(playerId, text("Hole " + index + " removed from " + target.name + ".", hud.COLOURS.info));
      return true;
    }

    case "undo":
      actions.removeLastHole(playerId);
      return true;

    case "delmap":
      actions.deleteCourse(playerId, argument);
      return true;

    case "seed":
      actions.setSeed(playerId, argument);
      return true;

    case "random":
    case "gen":
    case "generate":
      /* `/gr gen 48 [seed]` : le seed est ce qui définit le terrain. */
      if (parts.length > 1) actions.setSeed(playerId, parts[1]);
      actions.generateZone(playerId, argument);
      return true;

    case "autopar":
      actions.recomputePars(playerId);
      return true;

    case "dump":
      actions.dumpCourses(playerId);
      return true;

    case "set":
      actions.setSetting(playerId, argument, parts[1]);
      return true;

    case "settings":
      actions.settingsInfo(playerId, "current");
      return true;

    case "defaults":
      actions.settingsInfo(playerId, "defaults");
      return true;

    case "reset":
      actions.resetSettings(playerId);
      return true;

    case "reload":
      actions.reloadStore(playerId);
      shop.rebuild();
      return true;

    case "clear":
      actions.clearResults(playerId);
      return true;

    default:
      hud.plainError(playerId, [text("Unknown console verb: " + verb + ".", hud.COLOURS.bad)]);
      return true;
  }
}
