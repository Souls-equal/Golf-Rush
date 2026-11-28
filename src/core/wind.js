/* Le vent : ce qu'il fait à une balle en vol.
 *
 * Module pur (aucun appel à `api`) : la trajectoire déviée par le vent se teste
 * donc sans monde Bloxd.
 *
 * Le modèle, et c'est le seul que le joueur doit sentir :
 *   - le vent pousse HORIZONTALEMENT, jamais vers le haut ni vers le bas ;
 *   - il ne pousse que la balle en l'air, et d'autant plus qu'elle est haute :
 *     une balle au sol roule droit, une balle à 16 blocs prend tout le vent.
 *
 * C'est ce qui rend un wedge (arc très haut) plus sensible qu'un putter (balle
 * qui roule), sans avoir à traiter les clubs différemment.
 */

import { clamp } from "../utils/math.js";

/** Un pas de simulation : Bloxd tourne à 20 ticks par seconde. */
export const TICK_SECONDS = 0.05;

const COMPASS = ["east", "south-east", "south", "south-west", "west", "north-west", "north", "north-east"];

/**
 * Vecteur de vent à partir d'un cap et d'une vitesse.
 * 0° = +X (est), 90° = +Z (sud), comme les axes de Bloxd.
 */
export function windVector(angleDeg, speed) {
  const radians = ((Number(angleDeg) || 0) * Math.PI) / 180;
  const strength = Math.max(0, Number(speed) || 0);
  return {
    angleDeg: Number(angleDeg) || 0,
    speed: strength,
    x: Math.cos(radians) * strength,
    z: Math.sin(radians) * strength,
  };
}

/** Nom de la direction (huit secteurs), pour les messages. */
export function compassOf(angleDeg) {
  const normalized = (((Number(angleDeg) || 0) % 360) + 360) % 360;
  const index = Math.round(normalized / 45) % 8;
  return COMPASS[index];
}

/**
 * Nouveau vent après une rafale : le cap tourne d'au plus `turnDeg`, la vitesse
 * est retirée dans `[minSpeed, maxSpeed]`.
 *
 * @param {{angleDeg:number}} previous
 * @param {object} tuning `WIND`
 * @param {function} [rng]
 */
export function shiftWind(previous, tuning, rng) {
  const random = typeof rng === "function" ? rng : Math.random;
  const minSpeed = Math.max(0, Number(tuning.minSpeed) || 0);
  const maxSpeed = Math.max(minSpeed, Number(tuning.maxSpeed) || minSpeed);
  const turn = Math.max(0, Number(tuning.turnDeg) || 0);
  const before = Number(previous && previous.angleDeg) || 0;
  const angleDeg = (((before + (random() * 2 - 1) * turn) % 360) + 360) % 360;
  const speed = minSpeed + random() * (maxSpeed - minSpeed);
  return windVector(angleDeg, speed);
}

/**
 * Accélération horizontale du vent à une hauteur donnée.
 * `height` est la hauteur de la balle au-dessus de sa dernière position de
 * repos (le sol local, en pratique). Au sol : rien. À `fullHeight` : tout.
 */
export function windAcceleration(wind, tuning, height) {
  if (!wind || !tuning || tuning.enabled === false) return { ax: 0, az: 0 };
  const full = Math.max(1, Number(tuning.fullHeight) || 16);
  const factor = clamp((Number(height) || 0) / full, 0, 1);
  const gain = Math.max(0, Number(tuning.gain) || 0);
  /* `|| 0` : évite les `-0` qui feraient échouer une comparaison stricte. */
  return { ax: wind.x * gain * factor || 0, az: wind.z * gain * factor || 0 };
}

/**
 * Un tick de vent sur la vitesse de la balle.
 *
 * @param {{vx:number, vy:number, vz:number}} velocity
 * @param {{x:number, z:number}} wind
 * @param {object} tuning `WIND`
 * @param {number} height hauteur au-dessus du sol local
 * @param {number} [dt] secondes (0.05 par défaut)
 * @returns {{vx:number, vy:number, vz:number, changed:boolean}}
 */
export function driftByWind(velocity, wind, tuning, height, dt) {
  const vx0 = Number(velocity && velocity.vx) || 0;
  const vy0 = Number(velocity && velocity.vy) || 0;
  const vz0 = Number(velocity && velocity.vz) || 0;
  const step = Number.isFinite(dt) && dt > 0 ? dt : TICK_SECONDS;
  const accel = windAcceleration(wind, tuning, height);
  if (accel.ax === 0 && accel.az === 0) return { vx: vx0, vy: vy0, vz: vz0, changed: false };
  return {
    vx: vx0 + accel.ax * step,
    vy: vy0,
    vz: vz0 + accel.az * step,
    changed: true,
  };
}
