/* Everything the player sees: chat, sounds, charge bar, ground arrow, card.
 *
 * No game rule lives here: this module only receives already-computed results
 * (a shot, a finished hole, a total) and formats them. That is what lets the
 * tone of the game change without touching physics.
 *
 * All player-facing text is English — the game is meant for English-speaking
 * players. Code comments stay French, like the rest of this project.
 */

import { MESSAGES } from "../config.js";
import { COLOURS, bold, error as textError, info as textInfo, line, say, sayAll, text, warn as textWarn } from "../utils/text.js";
import { formatDuration, formatToPar, round as roundNumber } from "../utils/math.js";

/** Play a sound for a player. Names come from Bloxd's sound list. */
export function sound(playerId, name, volume, rate) {
  try {
    api.playSound(playerId, name, volume === undefined ? 1 : volume, rate === undefined ? 1 : rate);
    return true;
  } catch (_) {
    return false;
  }
}

/** A message that flies across the middle of the screen. */
export function flying(playerId, parts, lifetimeMs) {
  try {
    api.sendFlyingMiddleMessage(playerId, parts, 0, lifetimeMs || 1200);
    return true;
  } catch (_) {
    return false;
  }
}

/* ------------------------------------------------------------------ *
 * Right info box (client option `RightInfoText`)
 * ------------------------------------------------------------------ */

/**
 * Le panneau de droite de Bloxd. C'est un `clientOption` : il RESTE affiché
 * tant qu'on ne le réécrit pas, joueur par joueur. C'est exactement ce qu'il
 * faut pour le vent — une valeur lente, mondiale, qu'on veut pouvoir lire à
 * tout moment sans qu'elle arrive dans le chat à chaque changement.
 *
 * `parts` accepte un tableau de morceaux `{ str, style:{ color } }`, comme le
 * chat (`CustomTextStyling` dans l'API de Bloxd) : un `\n` dans `str` fait la
 * ligne suivante.
 */
export function rightInfo(playerId, parts) {
  if (!playerId) return false;
  try {
    if (typeof api.setClientOption === "function") {
      api.setClientOption(playerId, "RightInfoText", parts);
      return true;
    }
    if (typeof api.setClientOptions === "function") {
      api.setClientOptions(playerId, { RightInfoText: parts });
      return true;
    }
  } catch (_) {}
  return false;
}

/** Rend le panneau de droite au moteur (valeur par défaut : vide). */
export function clearRightInfo(playerId) {
  if (!playerId) return false;
  try {
    if (typeof api.setClientOptionToDefault === "function") {
      api.setClientOptionToDefault(playerId, "RightInfoText");
      return true;
    }
  } catch (_) {}
  return rightInfo(playerId, "");
}

/**
 * Le vent, dans le panneau de droite : direction, vitesse, et rien d'autre.
 * C'est la SEULE annonce du vent (avec les particules) : plus une ligne dans
 * le chat à chaque changement, elle noyait les coups.
 *
 * @param {object} info l'état renvoyé par `wind.state()`
 */
export function showWind(playerId, info) {
  const speed = Math.round((Number(info && info.speed) || 0) * 10) / 10;
  const parts = [bold("Golf Rush\n", COLOURS.title)];
  if (!info || info.enabled === false) {
    parts.push(text("Wind off\n", COLOURS.warn));
    parts.push(text("shots fly straight", COLOURS.info));
  } else if (!(speed > 0)) {
    parts.push(text("Wind calm", COLOURS.info));
  } else {
    parts.push(text("Wind ", COLOURS.info));
    parts.push({ str: info.direction + " · " + speed + " b/s\n", style: { color: COLOURS.stroke } });
    parts.push(text("higher shots drift more", COLOURS.info));
  }
  return rightInfo(playerId, parts);
}

/* ------------------------------------------------------------------ *
 * Charge bar
 * ------------------------------------------------------------------ */

/** A bar that fills over `durationMs`: the power of the shot reads on it. */
export function chargeBarStart(playerId, durationMs) {
  try {
    /* `false`: the bar stays full instead of vanishing, so the player sees
     * they are at maximum before releasing. */
    api.initiateMiddleScreenBar(playerId, durationMs, false);
    return true;
  } catch (_) {
    return false;
  }
}

export function chargeBarStop(playerId) {
  try {
    api.removeMiddleScreenBar(playerId);
    return true;
  } catch (_) {
    return false;
  }
}

/* ------------------------------------------------------------------ *
 * Ground arrow (client option `groundArrowPath`)
 * ------------------------------------------------------------------ */

/**
 * Draw a terrain-following chevron path from the player to a position, in their
 * colour. It is a CLIENT option: only that player sees it, which is exactly
 * what we want — a ball you cannot find is a ball you cannot play.
 */
export function groundArrow(playerId, colour, target) {
  if (!playerId || !target) return false;
  const value = { colour: colour, target: [target[0], target[1], target[2]] };
  try {
    if (typeof api.setClientOption === "function") {
      api.setClientOption(playerId, "groundArrowPath", value);
      return true;
    }
    if (typeof api.setClientOptions === "function") {
      api.setClientOptions(playerId, { groundArrowPath: value });
      return true;
    }
  } catch (_) {}
  return false;
}

export function clearGroundArrow(playerId) {
  if (!playerId) return false;
  try {
    if (typeof api.setClientOption === "function") {
      api.setClientOption(playerId, "groundArrowPath", null);
      return true;
    }
    if (typeof api.setClientOptions === "function") {
      api.setClientOptions(playerId, { groundArrowPath: null });
      return true;
    }
  } catch (_) {}
  return false;
}

/* ------------------------------------------------------------------ *
 * HUD direction arrow (`setDirectionArrow`)
 * ------------------------------------------------------------------ */

/* One id per purpose: the engine updates an arrow in place when the same id is
 * reused, so this constant is what keeps the arrow from stacking up. */
export const NEXT_ARROW_ID = "golfrush.next";

/**
 * A chevron at the edge of the screen pointing at a world position, with an
 * optional label and distance. It is a HUD element, not a world marker: only
 * that player sees it.
 *
 * `api.setDirectionArrow(playerId, id, position, text, showDistance, style)`
 */
export function directionArrow(playerId, id, target, label, colour, showDistance) {
  if (!playerId || !target) return false;
  const position = [target[0], target[1], target[2]];
  const style = colour ? { color: colour } : null;
  try {
    if (typeof api.setDirectionArrow === "function") {
      api.setDirectionArrow(playerId, id, position, label === undefined ? null : label, showDistance !== false, style);
      return true;
    }
  } catch (_) {}
  /* Older engine without the HUD arrow: fall back to the ground chevron, so
   * the player is never left without a direction. */
  return groundArrow(playerId, colour, position);
}

/** Clear one arrow (`id`) or all of them (`null`). */
export function clearDirectionArrow(playerId, id) {
  if (!playerId) return false;
  try {
    if (typeof api.clearDirectionArrow === "function") {
      api.clearDirectionArrow(playerId, id === undefined ? null : id);
      return true;
    }
  } catch (_) {}
  return clearGroundArrow(playerId);
}

/* ------------------------------------------------------------------ *
 * Game messages
 * ------------------------------------------------------------------ */

export function welcome(playerId, tutorialRunning) {
  info(playerId, [
    text("Welcome! ", COLOURS.title),
    text("Hold ", COLOURS.info),
    text("left click", COLOURS.stroke),
    text(" to charge, release to shoot. ", COLOURS.info),
    text("Open the Shop", COLOURS.stroke),
    text(" to play a hole, practice, or build a map. ", COLOURS.info),
    text(" Your clubs come out when a hole starts: hold one (Putter, Iron, Driver, Wedge) to swing.", COLOURS.info),
    text(tutorialRunning ? " Follow your arrow to the ball." : "", COLOURS.info),
  ]);
}

export function holeStart(playerId, hole, index, count, courseName, distance) {
  say(playerId, [
    bold("[Golf Rush] ", COLOURS.title),
    text("Hole " + (index + 1) + "/" + count + " ", COLOURS.good),
    text("· par " + (hole && hole.par ? hole.par : "?"), COLOURS.info),
    text(" · " + Math.round(distance) + " blocks", COLOURS.info),
    text(" · " + courseName, COLOURS.info),
  ]);
  flying(playerId, [{ str: "Hole " + (index + 1), style: { color: COLOURS.title } }], 900);
}

/** Practice mode: nothing is built, nothing is scored. The tutorial is a
 * real ball in the real world, with an arrow. */
export function tutorialStart(playerId) {
  info(playerId, [
    text("Practice mode ", COLOURS.title),
    text("· nothing is built, nothing is scored. Your ball is nearby: ", COLOURS.info),
    text("follow the arrow", COLOURS.good),
    text(". Hold left click, release to shoot. ", COLOURS.info),
    text("Leave the round", COLOURS.stroke),
    text(" in the Shop → Clubhouse when you are done.", COLOURS.info),
  ]);
}

export function tutorialRest(playerId, strokes) {
  say(playerId, [
    text("Practice ", COLOURS.info),
    text("· " + strokes + " stroke" + (strokes === 1 ? "" : "s") + " ", COLOURS.stroke),
    text("· keep going, or leave from the Shop", COLOURS.info),
  ]);
}

export function shot(playerId, index, power, velocity, distanceToHole, clubName) {
  const powerPercent = Math.round(power * 100);
  const speed = roundNumber(velocity.speed, 0);
  say(playerId, [
    text(clubName ? clubName + " · " : "", COLOURS.title),
    text("Shot " + index + " ", COLOURS.stroke),
    text("· " + powerPercent + "%", powerPercent > 85 ? COLOURS.good : COLOURS.info),
    text(" · " + speed + " b/s", COLOURS.info),
    text(" · " + Math.round(distanceToHole) + " blocks to the hole", COLOURS.info),
  ]);
}

export function ballResting(playerId, strokes, distanceToHole, par) {
  const gap = par && strokes ? strokes - par : 0;
  const gapColour = gap < 0 ? COLOURS.good : gap === 0 ? COLOURS.info : COLOURS.warn;
  const standing = gap === 0 ? "on par" : formatToPar(gap);
  say(playerId, [
    text("Ball stopped ", COLOURS.info),
    text("· " + strokes + " stroke" + (strokes > 1 ? "s" : "") + " ", COLOURS.stroke),
    bold("· " + Math.round(distanceToHole) + " blocks to the hole ", COLOURS.title),
    text("(" + standing + ")", gapColour),
  ]);
}

/** Une map vient d'être publiée : tout le monde peut la jouer. */
export function published(name, holes, author, colour) {
  sayAll([
    bold("[Golf Rush] ", COLOURS.title),
    text("New course: ", COLOURS.info),
    bold(name, colour || COLOURS.stroke),
    text(" · " + holes + " hole" + (holes === 1 ? "" : "s") + " by " + author, COLOURS.info),
    text(" · Play → A player's map", COLOURS.good),
  ]);
}

export function hazard(playerId, kind, strokes) {
  const what = kind === "lava" ? "lava" : kind === "water" ? "water" : "the void";
  warn(playerId, [
    text("Ball lost in " + what + " ", COLOURS.warn),
    text("· +1 stroke (" + strokes + ")", COLOURS.info),
  ]);
  sound(playerId, "splash1", 1, kind === "lava" ? 0.7 : 1.1);
}

export function sunk(playerId, result, totals, index, count) {
  const colour = result.diff < 0 ? COLOURS.good : result.diff === 0 ? COLOURS.info : COLOURS.warn;
  const names = { "-3": "albatross", "-2": "eagle", "-1": "birdie", "0": "par", "1": "bogey", "2": "double bogey" };
  const name = names[String(result.diff)] || "par " + formatToPar(result.diff);
  const verdict = result.diff === 0 ? "par" : formatToPar(result.diff) + " " + name;
  say(playerId, [
    bold("Hole " + (index + 1) + "/" + count + " in " + result.strokes + " ", COLOURS.good),
    text("(par " + (result.par || "?") + ") ", COLOURS.info),
    bold(verdict, colour),
    text(" · total " + totals.strokes + " " + formatToPar(totals.toPar) + " · " + formatDuration(totals.timeMs), COLOURS.info),
  ]);
  sound(playerId, "exp_levelup", 1, 1 + Math.random() * 0.1);
  flying(playerId, [{ str: name.toUpperCase() + "!", style: { color: colour, fontWeight: "bold" } }], 1600);
}

export function lostBall(playerId) {
  warn(playerId, [text("Ball lost — it is back at the last safe spot.", COLOURS.warn)]);
}

/** Score card over several lines, for `/gr status` and the end of a round. */
export function scorecard(round, course, totals) {
  const lines = [];
  let line = [];
  for (let i = 0; i < round.strokes.length; i++) {
    const hole = round.strokes[i];
    line.push(i + 1 + ":" + hole.strokes);
    if (line.length === 9) {
      lines.push(line.join("  "));
      line = [];
    }
  }
  if (line.length) lines.push(line.join("  "));
  if (!lines.length) lines.push("no hole finished yet");
  return lines;
}

export function finished(playerId, round, course, totals, personalBest) {
  say(playerId, [
    bold("Course complete ", COLOURS.good),
    text("· " + totals.strokes + " strokes", COLOURS.title),
    text(" (" + formatToPar(totals.toPar) + ")", COLOURS.info),
    text(" · " + formatDuration(totals.timeMs), COLOURS.info),
  ]);
  const cards = scorecard(round, course, totals);
  for (let i = 0; i < cards.length; i++) say(playerId, [text("  " + cards[i], COLOURS.info)]);
  if (personalBest && personalBest.improved) {
    say(playerId, [
      bold("New personal best! ", COLOURS.record),
      text(formatDuration(personalBest.best.timeMs) + " · " + personalBest.best.strokes + " strokes", COLOURS.info),
    ]);
  } else if (personalBest && personalBest.best) {
    say(playerId, [text("Personal best: " + formatDuration(personalBest.best.timeMs) + " · " + personalBest.best.strokes + " strokes", COLOURS.info)]);
  }
  sound(playerId, "trumpetFlare", 1, 1);
}

/**
 * End of the course: tell the player where to go next, and point a HUD arrow
 * at it. The arrow persists (the engine keeps it until cleared), which is
 * exactly what we want — a finished player must not have to guess where the
 * next tee is. It is cleared when the next round starts or when they leave.
 */
export function nextDestination(playerId, target, tee, distance, colour) {
  say(playerId, [
    bold("Next: " + target.name + " ", COLOURS.title),
    text("· " + Math.round(distance) + " blocks away · follow the arrow", COLOURS.info),
  ]);
  directionArrow(playerId, NEXT_ARROW_ID, tee, target.name, colour, true);
}

export function finishAnnounce(name, courseName, totals, personalBest, colour) {
  sayAll([
    bold("[Golf Rush] ", COLOURS.title),
    bold(name, colour || COLOURS.stroke),
    text(" finished " + courseName + " in ", COLOURS.info),
    bold(formatDuration(totals.timeMs), COLOURS.good),
    text(" · " + totals.strokes + " strokes (" + formatToPar(totals.toPar) + ")", COLOURS.info),
    text(personalBest && personalBest.improved ? " · personal best!" : "", personalBest && personalBest.improved ? COLOURS.record : COLOURS.info),
  ]);
}

export function ranking(entries, colourOf) {
  if (!entries.length) return [text("Nobody has finished yet.", COLOURS.info)];
  const parts = [bold("Leaderboard: ", COLOURS.title)];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    parts.push(text(i + 1 + ". ", COLOURS.info));
    parts.push(bold(String(entry.name || "?"), colourOf && entry.playerId ? colourOf(entry.playerId) : COLOURS.stroke));
    parts.push(text(" " + formatDuration(entry.timeMs) + " · " + entry.strokes + " strokes (" + formatToPar(entry.toPar) + ")", COLOURS.info));
    if (i < entries.length - 1) parts.push(text("  |  ", COLOURS.info));
  }
  return parts;
}

export function help(playerId, lines) {
  for (let i = 0; i < lines.length; i++) {
    const parts = lines[i];
    if (typeof parts === "string") say(playerId, [text(parts, COLOURS.info)]);
    else say(playerId, parts);
  }
}

export function plainError(playerId, parts) {
  return textError(playerId, parts);
}

/* ------------------------------------------------------------------ *
 * Le Shop : le retour des boutons
 * ------------------------------------------------------------------ */

/* Qui a le Shop ouvert. Un retour de bouton n'a rien à faire dans le chat : il
 * y noierait les coups des autres joueurs, alors que le Shop a une ligne
 * dédiée (`api.sendOverShopInfo`), au même endroit que `onBoughtMessage`, qui
 * s'affiche deux secondes puis disparaît. */
const shopsOpen = {};

/** Le Shop vient de s'ouvrir ou de se fermer (callback Bloxd). */
export function setShopOpen(playerId, isOpen) {
  if (!playerId) return;
  if (isOpen) shopsOpen[playerId] = true;
  else delete shopsOpen[playerId];
}

export function shopOpen(playerId) {
  return !!shopsOpen[playerId];
}

function partsOf(parts, colour) {
  if (Array.isArray(parts)) return parts;
  if (parts && typeof parts === "object" && typeof parts.str === "string") return [parts];
  return [text(parts, colour)];
}

/**
 * Un message qui répond à un bouton du Shop, par `api.sendOverShopInfo` :
 * beaucoup plus lisible qu'une ligne de chat, et il ne noie rien.
 *
 * Shop fermé — une génération qui se termine après la fermeture, une commande
 * de console — le message repart dans le chat : un message que personne ne
 * peut lire est un message perdu.
 */
export function overShop(playerId, parts) {
  if (playerId && shopsOpen[playerId]) {
    try {
      if (typeof api.sendOverShopInfo === "function") {
        api.sendOverShopInfo(playerId, line(parts));
        return true;
      }
    } catch (_) {}
  }
  return info(playerId, parts);
}

/** La même chose, en rouge : un clic qui n'a pas pu aboutir. */
export function shopError(playerId, parts) {
  const styled = [text("✖ ", COLOURS.bad)].concat(partsOf(parts, COLOURS.bad));
  if (playerId && shopsOpen[playerId]) {
    try {
      if (typeof api.sendOverShopInfo === "function") {
        api.sendOverShopInfo(playerId, line(styled));
        return true;
      }
    } catch (_) {}
  }
  return plainError(playerId, parts);
}

/* Shortcuts: game modules import the whole HUD from here. */
export function info(playerId, parts) {
  return textInfo(playerId, parts);
}

export function warn(playerId, parts) {
  return textWarn(playerId, parts);
}

export { MESSAGES, COLOURS };
