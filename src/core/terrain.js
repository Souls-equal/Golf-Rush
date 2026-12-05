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
