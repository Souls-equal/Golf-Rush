/* Le terrain : ce que fait la balle selon le bloc qu'elle touche.
 *
 * Module pur. Le monde est lu ailleurs (`src/game/ball.js`) ; ici on décide
 * seulement quoi faire d'une vitesse et d'un nom de bloc.
 *
 * Pourquoi écrire la vitesse nous-mêmes : le moteur a sa propre friction, la
 * même pour tous les blocs. Un bunker qui freine et une plaque de glace qui
 * conserve la vitesse n'existent donc que si le code corrige la vitesse à
 * chaque tick. Les facteurs sont volontairement doux (0.93/tick sur le sable,
 * soit -76 % en une seconde) pour ne jamais lutter visiblement contre le
 * moteur.
 */

import { clamp } from "../utils/math.js";
import { TERRAIN } from "../config.js";

/**
 * Entrée de la table des matériaux pour un nom de bloc.
 * Un bloc inconnu (ou absent) tombe sur `default` : une map ne casse jamais
 * parce qu'elle contient un bloc que la table ne connaît pas.
 */
export function materialOf(blockName, terrain) {
  const table = terrain || TERRAIN;
  if (typeof blockName === "string") {
    const entry = table[blockName];
    if (entry) return entry;
  }
  return table.default;
}

/** Résout `drag` (nombre ou nom de réglage) en multiplicateur par tick. */
export function dragOf(entry, tuning) {
  const value = entry && entry.drag !== undefined ? entry.drag : 1;
  if (typeof value === "number") return clamp(value, 0.5, 1);
  if (typeof value === "string" && tuning && Number.isFinite(tuning[value])) {
    return clamp(tuning[value], 0.5, 1);
  }
  return 1;
}

/**
 * Cette surface laisse-t-elle la balle ROUler ?
 *
 * L'herbe (rough, fairway, green) oui ; le sable non (un bunker arrête la
 * balle), la glace non (elle a son propre glissement), le slime non (il
 * rebondit). C'est `drag === 1` qui le dit : toute entrée qui freine par tick
 * (`"sandDrag"`, `0.96`…) ou qui a un autre rôle ne fait pas rouler.
 */
export function rollsOn(entry) {
  if (!entry) return true;
  if (entry.hazard || entry.glide || entry.bounce) return false;
  return entry.drag === 1 || entry.drag === undefined;
}

/**
 * Le roulement d'un coup : la vitesse que la balle doit garder après avoir
 * touché le sol, et combien elle en perd par tick.
 *
 * Un club qui « roule » tient une vitesse qui s'éteint **linéairement** jusqu'à
 * zéro en `rollMs` millisecondes : la balle parcourt alors `v0 × rollMs / 2000`
 * blocs, plafonné à `rollMax`. C'est le moteur qui freine ; on lui rend
 * seulement la vitesse qu'il a ôtée (voir `rollNext`), donc le roulement est le
 * même quel que soit sa friction — c'est ce qui rend le putter prévisible.
 *
 * @param {number} landingSpeed vitesse horizontale au moment du contact
 * @param {{rollMs?:number, rollMax?:number}|null} club
 * @param {number} tickSeconds durée d'un tick
 * @returns {{floor:number, loss:number}|null} `null` : pas de roulement
 */
export function rollPlan(landingSpeed, club, tickSeconds) {
  const v0 = Math.max(0, Number(landingSpeed) || 0);
  const ms = Math.max(0, Number(club && club.rollMs) || 0);
  const cap = Math.max(0, Number(club && club.rollMax) || 0);
  const dt = Math.max(0.001, Number(tickSeconds) || 0.05);
  if (!(v0 > 0.5) || !(ms > 0) || !(cap > 0)) return null;
  const distance = Math.min((v0 * ms) / 2000, cap);
  if (!(distance > 0.5)) return null;
  /* Décélération LINÉAIRE : de `v0` à zéro, la balle parcourt `v0 × T / 2`.
   * D'où le temps du roulement, puis la perte de vitesse par tick. Le plafond
   * du club (`rollMax`) raccourcit donc le roulement au lieu de le laisser
   * traîner : une balle très rapide s'arrête plus vite. */
  const ticks = Math.max(1, (2 * distance) / v0 / dt);
  return { floor: v0, loss: v0 / ticks };
}

/**
 * Le tick suivant du roulement : la nouvelle vitesse à tenir, ou `null` quand
 * le roulement est fini (la balle s'arrête alors d'elle-même).
 */
export function rollNext(plan, tickSeconds) {
  if (!plan) return null;
  const dt = Math.max(0.001, Number(tickSeconds) || 0.05);
  const floor = Number(plan.floor) - Number(plan.loss) * (dt / 0.05);
  if (!Number.isFinite(floor) || floor <= 0.05) return null;
  return { floor, loss: plan.loss };
}

/**
 * Réaction du terrain à la vitesse courante.
 *
 * @param {{vx:number, vy:number, vz:number}} velocity vitesse actuelle
 * @param {object} entry entrée de `TERRAIN`
 * @param {object} tuning réglages (pour `sandDrag`, `iceGlide`, `bounceImpulse`)
 * @param {number|null} cruise vitesse horizontale de croisière (glace)
 * @param {{impact?:boolean}} [options] `impact` : le tick où la balle touche le
 *   sol après un vol (c'est là que `slow` s'applique)
 * @returns {{vx:number, vy:number, vz:number, cruise:number, hazard:string|null, changed:boolean}}
 */
export function reactToTerrain(velocity, entry, tuning, cruise, options) {
  const vx0 = Number(velocity.vx) || 0;
  const vy0 = Number(velocity.vy) || 0;
  const vz0 = Number(velocity.vz) || 0;

  if (entry && entry.hazard) {
    return { vx: vx0, vy: vy0, vz: vz0, cruise: 0, hazard: entry.hazard, changed: false };
  }

  let vx = vx0;
  let vy = vy0;
  let vz = vz0;
  let speedH = Math.sqrt(vx * vx + vz * vz);
  let nextCruise = Number.isFinite(cruise) ? cruise : speedH;
  let changed = false;

  /* L'herbe (le rough comme le fairway tondu) freine à l'ATTERRISSAGE : `slow`
   * divise la vitesse horizontale une seule fois (2.5 → la balle garde 40 %). Appliqué à chaque tick, il
   * arrêterait net une balle qui roule — ce n'est pas la même chose. */
  if (entry && Number(entry.slow) > 1 && options && options.impact) {
    const factor = 1 / Number(entry.slow);
    vx *= factor;
    vz *= factor;
    speedH *= factor;
    changed = true;
  }

  if (entry && entry.glide) {
    /* Glace : si le moteur a ralenti la balle, on lui rend sa vitesse de
     * croisière — diminuée de `iceGlide` par tick, donc la balle s'arrête
     * quand même, mais beaucoup plus loin. */
    const floor = nextCruise * clamp(Number(tuning.iceGlide) || 0.997, 0.9, 1);
    if (speedH > 0.4 && speedH < floor) {
      const factor = floor / speedH;
      vx *= factor;
      vz *= factor;
      speedH = floor;
      changed = true;
    }
    nextCruise = Math.max(speedH, floor);
  } else {
    const drag = dragOf(entry, tuning);
    if (drag < 1) {
      vx *= drag;
      vz *= drag;
      speedH *= drag;
      changed = true;
    }
    nextCruise = speedH;
  }

  if (entry && entry.bounce) {
    const impulse = Math.max(0, Number(tuning.bounceImpulse) || 0);
    /* Un seul rebond à la fois : si la balle monte déjà plus vite que
     * l'impulsion, on ne la relance pas (sinon elle rebondirait sans fin). */
    if (vy < impulse * 0.5 && speedH > 0.5) {
      vy = impulse;
      changed = true;
    }
  }

  return { vx, vy, vz, cruise: nextCruise, hazard: null, changed };
}
