/* Le coup : de la durée de maintien à une vitesse de départ.
 *
 * Module pur (aucun appel à `api`) pour que la trajectoire se teste sans
 * monde Bloxd : `npm test`.
 *
 * Principe, et c'est le seul que le joueur doit comprendre :
 *   - la PUISSANCE vient du temps de maintien du clic ;
 *   - la DIRECTION vient d'où il regarde ;
 *   - la HAUTEUR de l'arc vient de l'inclinaison de la caméra.
 * Une balle de golf ne part jamais parfaitement à plat : même en visant
 * l'horizon, `baseLoft` donne un minimum d'angle. Viser vers le bas met
 * l'arc à plat (putt), viser le ciel le monte.
 */

import { clamp, normalize3, normalizeXZ } from "../utils/math.js";

/**
 * Puissance d'un coup à partir de la durée de maintien.
 * @param {number} heldMs temps de maintien en millisecondes
 * @param {{chargeMs:number, minPower:number}} tuning
 * @returns {number} entre `minPower` et 1
 */
export function powerFromHold(heldMs, tuning) {
  const duration = Math.max(0, Number(heldMs) || 0);
  const chargeMs = Math.max(1, Number(tuning.chargeMs) || 1);
  const fraction = clamp(duration / chargeMs, 0, 1);
  const minPower = clamp(Number(tuning.minPower) || 0, 0, 1);
  return minPower + (1 - minPower) * fraction;
}

/**
 * Vitesse à donner à la balle.
 *
 * @param {number[]} dir direction de la caméra (norme libre)
 * @param {number} power puissance 0 → 1
 * @param {{maxSpeed:number, baseLoft:number, aimLoft:number}} tuning
 * @returns {{vx:number, vy:number, vz:number, speed:number, loft:number}}
 */
export function launchVelocity(dir, power, tuning) {
  const aim = normalize3(Array.isArray(dir) ? dir : [0, 0, 1]);
  const speed = Math.max(0, Number(tuning.maxSpeed) || 0) * clamp(power, 0, 1);

  /* Horizontal : une caméra qui regarde droit vers le bas n'a pas de
   * direction horizontale. On garde la dernière connue côté appelant ; ici, un
   * vecteur nul retombe sur +Z pour ne jamais produire NaN. */
  const horizontal = normalizeXZ([aim[0], aim[2]]) || [0, 1];

  const loft = clamp(
    (Number(tuning.baseLoft) || 0) + aim[1] * (Number(tuning.aimLoft) || 0),
    0.02,
    0.95,
  );
  const flat = Math.sqrt(1 - loft * loft);

  return {
    vx: horizontal[0] * flat * speed,
    vy: loft * speed,
    vz: horizontal[1] * flat * speed,
    speed,
    loft,
  };
}

/** Angle de l'arc en degrés, pour les rapports (`/gr status`). */
export function loftDegrees(loft) {
  return (Math.asin(clamp(loft, -1, 1)) * 180) / Math.PI;
}

/**
 * Vitesse d'une balle, telle que lue dans `getVelocity`.
 * Renvoie 0 pour tout ce qui n'est pas un triplet de nombres : une balle
 * supprimée par le moteur répond `null`, et une vitesse nulle vaut mieux
 * qu'une exception dans le tick.
 */
export function speedOf(velocity) {
  if (!Array.isArray(velocity) || velocity.length < 3) return 0;
  const x = Number(velocity[0]) || 0;
  const y = Number(velocity[1]) || 0;
  const z = Number(velocity[2]) || 0;
  return Math.sqrt(x * x + y * y + z * z);
}
