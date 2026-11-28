/* Tout ce que le joueur voit : chat, sons, barre de charge, carte de score.
 *
 * Aucune règle du jeu ici : ce module ne reçoit que des résultats déjà
 * calculés (un coup, un trou fini, un total) et les met en forme. C'est ce qui
 * permet de changer le ton du jeu sans toucher à la physique.
 */

import { MESSAGES } from "../config.js";
import { COLOURS, bold, error as textError, info as textInfo, say, sayAll, text, warn as textWarn } from "../utils/text.js";
import { formatDuration, formatToPar, round as roundNumber } from "../utils/math.js";

/** Joue un son pour un joueur. Les noms viennent de la liste Bloxd. */
export function sound(playerId, name, volume, rate) {
  try {
    api.playSound(playerId, name, volume === undefined ? 1 : volume, rate === undefined ? 1 : rate);
    return true;
  } catch (_) {
    return false;
  }
}

/** Message au milieu de l'écran, qui « vole » vers le joueur. */
export function flying(playerId, parts, lifetimeMs) {
  try {
    api.sendFlyingMiddleMessage(playerId, parts, 0, lifetimeMs || 1200);
    return true;
  } catch (_) {
    return false;
  }
}

/* ------------------------------------------------------------------ *
 * Barre de charge
 * ------------------------------------------------------------------ */

/** Barre qui se remplit en `durationMs` : la puissance du coup se lit dessus. */
export function chargeBarStart(playerId, durationMs) {
  try {
    /* `false` : la barre reste pleine au lieu de disparaître, pour que le
     * joueur voie qu'il est au maximum avant de relâcher. */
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
 * Messages de jeu
 * ------------------------------------------------------------------ */

export function welcome(playerId) {
  info(playerId, [
    text("Bienvenue ! ", COLOURS.title),
    text("Tape ", COLOURS.info),
    text("/gr help", COLOURS.stroke),
    text(" pour les commandes, ", COLOURS.info),
    text("/gr demo", COLOURS.stroke),
    text(" pour tester un trou d'entraînement.", COLOURS.info),
  ]);
}

export function holeStart(playerId, hole, index, count, courseName, distance) {
  say(playerId, [
    bold("[Golf Rush] ", COLOURS.title),
    text("Trou " + (index + 1) + "/" + count + " ", COLOURS.good),
    text("· par " + (hole && hole.par ? hole.par : "?"), COLOURS.info),
    text(" · " + Math.round(distance) + " blocs", COLOURS.info),
    text(" · " + courseName, COLOURS.info),
  ]);
  flying(playerId, [{ str: "Trou " + (index + 1), style: { color: COLOURS.title } }], 900);
}

export function shot(playerId, index, power, velocity, distanceToHole) {
  const powerPercent = Math.round(power * 100);
  const speed = roundNumber(velocity.speed, 0);
  say(playerId, [
    text("Coup " + index + " ", COLOURS.stroke),
    text("· " + powerPercent + " %", powerPercent > 85 ? COLOURS.good : COLOURS.info),
    text(" · " + speed + " blocs/s", COLOURS.info),
    text(" · " + Math.round(distanceToHole) + " blocs du trou", COLOURS.info),
  ]);
}

export function ballResting(playerId, strokes, distanceToHole, par) {
  const gap = par && strokes ? strokes - par : 0;
  const gapColour = gap < 0 ? COLOURS.good : gap === 0 ? COLOURS.info : COLOURS.warn;
  say(playerId, [
    text("Balle arrêtée ", COLOURS.info),
    text("· " + strokes + " coup" + (strokes > 1 ? "s" : "") + " ", COLOURS.stroke),
    bold("· " + Math.round(distanceToHole) + " blocs du trou ", COLOURS.title),
    text("(" + formatToPar(gap) + ")", gapColour),
  ]);
}

export function hazard(playerId, kind, strokes) {
  const what = kind === "lava" ? "la lave" : kind === "water" ? "l'eau" : "le vide";
  warn(playerId, [
    text("Balle tombée dans " + what + " ", COLOURS.warn),
    text("· +1 coup (" + strokes + ")", COLOURS.info),
  ]);
  sound(playerId, "splash1", 1, kind === "lava" ? 0.7 : 1.1);
}

export function sunk(playerId, result, totals, index, count) {
  const diff = formatToPar(result.diff);
  const colour = result.diff < 0 ? COLOURS.good : result.diff === 0 ? COLOURS.info : COLOURS.warn;
  const names = { "-3": "albatros", "-2": "eagle", "-1": "birdie", "0": "par", "1": "bogey", "2": "double bogey" };
  const name = names[String(result.diff)] || "trou " + (index + 1);
  say(playerId, [
    bold("Trou " + (index + 1) + "/" + count + " en " + result.strokes + " ", COLOURS.good),
    text("(" + (result.par ? "par " + result.par : "sans par") + ") ", COLOURS.info),
    bold(diff + (result.diff !== 0 ? " " + name : " par"), colour),
    text(" · total " + totals.strokes + " " + formatToPar(totals.toPar) + " · " + formatDuration(totals.timeMs), COLOURS.info),
  ]);
  sound(playerId, "exp_levelup", 1, 1 + Math.random() * 0.1);
  flying(playerId, [{ str: name.toUpperCase() + " !", style: { color: colour, fontWeight: "bold" } }], 1600);
}

export function lostBall(playerId) {
  warn(playerId, [text("Balle perdue : elle revient sur le départ du trou.", COLOURS.warn)]);
}

/** Carte de score sur plusieurs lignes, pour `/gr status` et la fin de partie. */
export function scorecard(round, course, totals) {
  const lines = [];
  let line = [];
  for (let i = 0; i < round.strokes.length; i++) {
    const hole = round.strokes[i];
    line.push((i + 1) + ":" + hole.strokes);
    if (line.length === 9) {
      lines.push(line.join("  "));
      line = [];
    }
  }
  if (line.length) lines.push(line.join("  "));
  if (!lines.length) lines.push("aucun trou terminé");
  return lines;
}

export function finished(playerId, round, course, totals, personalBest) {
  say(playerId, [
    bold("Parcours terminé ", COLOURS.good),
    text("· " + totals.strokes + " coups", COLOURS.title),
    text(" (" + formatToPar(totals.toPar) + ")", COLOURS.info),
    text(" · " + formatDuration(totals.timeMs), COLOURS.info),
  ]);
  const cards = scorecard(round, course, totals);
  for (let i = 0; i < cards.length; i++) say(playerId, [text("  " + cards[i], COLOURS.info)]);
  if (personalBest && personalBest.improved) {
    say(playerId, [bold("Nouveau record personnel ! ", COLOURS.record), text(formatDuration(personalBest.best.timeMs) + " · " + personalBest.best.strokes + " coups", COLOURS.info)]);
  } else if (personalBest && personalBest.best) {
    say(playerId, [text("Record personnel : " + formatDuration(personalBest.best.timeMs) + " · " + personalBest.best.strokes + " coups", COLOURS.info)]);
  }
  sound(playerId, "trumpetFlare", 1, 1);
}

export function finishAnnounce(name, courseName, totals, personalBest) {
  sayAll([
    bold("[Golf Rush] ", COLOURS.title),
    bold(name, COLOURS.stroke),
    text(" termine " + courseName + " en ", COLOURS.info),
    bold(formatDuration(totals.timeMs), COLOURS.good),
    text(" · " + totals.strokes + " coups (" + formatToPar(totals.toPar) + ")", COLOURS.info),
    text(personalBest && personalBest.improved ? " · record !" : "", personalBest && personalBest.improved ? COLOURS.record : COLOURS.info),
  ]);
}

export function ranking(entries) {
  if (!entries.length) return [text("Aucun joueur n'a encore fini.", COLOURS.info)];
  const parts = [bold("Classement : ", COLOURS.title)];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    parts.push(text((i + 1) + ". ", COLOURS.info));
    parts.push(bold(String(entry.name || "?"), COLOURS.stroke));
    parts.push(text(" " + formatDuration(entry.timeMs) + " · " + entry.strokes + " coups (" + formatToPar(entry.toPar) + ")", COLOURS.info));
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

/* Raccourcis : les modules de jeu importent tout le HUD depuis ici. */
export function info(playerId, parts) {
  return textInfo(playerId, parts);
}

export function warn(playerId, parts) {
  return textWarn(playerId, parts);
}

export { MESSAGES, COLOURS };
