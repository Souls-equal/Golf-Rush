/* Tenir un joueur au-dessus de sa map pendant qu'elle se construit.
 *
 * Une map de 256 × 256 se taille en une dizaine de secondes. Le joueur qui
 * clique **Play** ne doit pas rester dans le Shop à attendre en lisant un
 * message : il arrive tout de suite sur sa map, et il la voit se construire
 * autour de lui.
 *
 * Le seul problème, c'est qu'il n'y a RIEN à cet endroit avant la première
 * pierre. D'où ce module :
 *
 *   1. il pose une **plaque temporaire** d'un bloc à l'endroit exact où le sol
 *      sortira (le milieu de la zone, à la hauteur que le plan annonce) ;
 *   2. il y téléporte le joueur — le chunk se charge en même temps, puisque le
 *      moteur charge les chunks autour des joueurs ;
 *   3. il le rattrape s'il tombe avant que la plaque soit là, ou s'il passe à
 *      travers pendant la construction.
 *
 * La plaque n'est pas un décor : c'est le bloc du sol lui-même, à la hauteur du
 * sol. Le terrain la recouvre en se posant, et il n'en reste rien — pas un bloc
 * flottant à nettoyer après coup.
 *
 * Ça s'arrête tout seul : quand la map est jouable (`until`), quand le joueur
 * quitte, ou au bout d'un temps raisonnable — et dans ce dernier cas il est
 * reposé là où il était, pour ne pas tomber dans le vide.
 */

import { GEN } from "../config.js";
import { everyTicks } from "../utils/scheduler.js";
import * as chunks from "./chunks.js";

/* Un tick sur deux : assez pour rattraper une chute (le joueur descend de
 * quelques dixièmes de bloc par tick), assez peu pour ne rien coûter. */
const HOLD_INTERVAL = 2;

/* Plafond : une map de 256 se taille en ~400 ticks. Au-delà, quelque chose ne
 * vient pas comme prévu et il vaut mieux rendre le joueur à son point de
 * départ que le laisser en l'air. */
const MAX_HOLD_TICKS = 2400;

/* Hauteur de la plaque quand le chunk n'est pas encore chargé : on garde le
 * joueur au-dessus du vide en attendant de pouvoir poser. */
const WAITING_LIFT = 4;
const FALL_MARGIN = 2;

/* Les tenues en cours, une par joueur : `hold` remplace la précédente. */
const holds = new Map();

function inGame(playerId) {
  try {
    if (typeof api.playerIsInGame === "function") return !!api.playerIsInGame(playerId);
  } catch (_) {}
  return true;
}

function positionOf(playerId) {
  try {
    const pos = api.getPosition(playerId);
    return Array.isArray(pos) ? pos.slice(0, 3) : null;
  } catch (_) {
    return null;
  }
}

function place(playerId, x, y, z) {
  try {
    api.setPosition(playerId, x, y, z);
    return true;
  } catch (_) {
    return false;
  }
}

/** La tenue en cours d'un joueur, ou `null`. */
export function holding(playerId) {
  return holds.get(playerId) || null;
}

/**
 * Lâche un joueur : il n'est plus déplacé.
 *
 * @param {string} playerId
 * @param {{restore?:boolean}} [options] `restore` = le reposer là où il était
 *   avant la tenue (la map ne sera pas construite, il ne doit pas rester en
 *   l'air au-dessus du vide).
 */
export function release(playerId, options) {
  const entry = holds.get(playerId);
  if (!entry) return false;
  holds.delete(playerId);
  entry.timer.stop();
  if (options && options.restore && entry.from) {
    place(playerId, entry.from[0], entry.from[1], entry.from[2]);
  }
  return true;
}

export function releaseAll() {
  holds.forEach(function (entry) {
    entry.timer.stop();
  });
  holds.clear();
}

/**
 * Téléporte le joueur sur une plaque temporaire au point donné, et l'y tient.
 *
 * @param {string} playerId
 * @param {Array<number>} point `[x, y, z]` : le bloc de sol prévu (la plaque se
 *   pose à cette hauteur, le joueur dessus).
 * @param {{until?:Function, onReady?:Function, onGiveUp?:Function}} [options]
 *   `until` = la map est prête (la manche va téléporter le joueur pour de bon) ;
 *   `onReady` = c'est fini, la map est jouable ; `onGiveUp` = on a renoncé, le
 *   joueur est reposé où il était.
 * @returns {{stop:Function}|null} la tenue, ou `null` si le point est absurde
 */
export function hold(playerId, point, options) {
  const x = Math.round(Number(point && point[0]));
  const y = Math.round(Number(point && point[1]));
  const z = Math.round(Number(point && point[2]));
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;

  release(playerId);
  const until = options && typeof options.until === "function" ? options.until : null;
  const onReady = options && typeof options.onReady === "function" ? options.onReady : null;
  const onGiveUp = options && typeof options.onGiveUp === "function" ? options.onGiveUp : null;
  const block = (GEN.blocks && GEN.blocks.rough) || "Grass Block";
  const loader = chunks.createLoader({ retryTicks: 2 });
  const from = positionOf(playerId);
  let placed = false;
  let ticks = 0;

  const attempt = function () {
    ticks += HOLD_INTERVAL;
    /* La map est faite (ou la manche a commencé) : la partie s'occupe de lui. */
    if (until && until()) {
      release(playerId);
      if (onReady) onReady();
      return;
    }
    if (!inGame(playerId)) {
      release(playerId);
      return;
    }
    if (ticks > MAX_HOLD_TICKS) {
      release(playerId);
      if (from && !placed) place(playerId, from[0], from[1], from[2]);
      if (onGiveUp) onGiveUp();
      return;
    }

    if (!placed) {
      if (!loader.ensure(x, y, z)) {
        /* Son chunk n'est pas là : on le demande, et on garde le joueur
         * au-dessus du chantier au lieu de le laisser tomber dedans. */
        place(playerId, x + 0.5, y + WAITING_LIFT, z + 0.5);
        return;
      }
      try {
        api.setBlock(x, y, z, block);
        api.setBlock(x, y + 1, z, "Air");
        api.setBlock(x, y + 2, z, "Air");
        placed = true;
      } catch (_) {
        return;
      }
      place(playerId, x + 0.5, y + 1.05, z + 0.5);
      return;
    }

    /* Il est passé sous la plaque (chute, saut raté) : on l'y remet. */
    const pos = positionOf(playerId);
    if (!pos || pos[1] < y - FALL_MARGIN) place(playerId, x + 0.5, y + 1.05, z + 0.5);
  };

  /* Une première tentative TOUT DE SUITE : le clic doit emmener le joueur sur
   * place, pas au tick d'après — et la plaque doit être posée avant que le
   * terrain ne commence à sortir de terre. */
  const timer = everyTicks(attempt, HOLD_INTERVAL);
  holds.set(playerId, { timer: timer, from: from });
  attempt();
  return timer;
}

/** Remise à zéro (tests). */
export function reset() {
  releaseAll();
}
