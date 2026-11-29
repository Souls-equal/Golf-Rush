/* Le vent du monde : un seul pour tous, des rafales, et des particules.
 *
 * Pourquoi un seul vent : c'est une course. Deux joueurs qui s'élancent en même
 * temps doivent subir le même temps, sinon le classement ne veut rien dire.
 *
 * Le vent tourne toutes les `WIND.changeMs` millisecondes, prévient les joueurs
 * (direction + vitesse), et pousse la balle en vol — le calcul est dans
 * `src/core/wind.js`, ce module ne fait que l'horloge, l'annonce et les
 * particules.
 *
 * Les particules sont la seule indication VISIBLE du vent : de petits points
 * blancs qui passent autour de chaque joueur en course, dans le sens du vent.
 * Elles sont émises en amont du joueur pour qu'on les voie traverser l'espace
 * et partir sous le vent, pas naître dans son dos.
 */

import { WIND } from "../config.js";
import { compassOf, shiftWind, windVector } from "../core/wind.js";
import * as hud from "./hud.js";

/* Vent courant. `null` tant que le monde n'a pas encore tourné. */
let current = null;
/* enabled : le propriétaire peut couper le vent (`/gr wind off`). */
let enabled = WIND.enabled !== false;
let nextChangeMs = 0;
let tickCounter = 0;

function randomAngle() {
  return Math.random() * 360;
}

function randomSpeed() {
  const min = Math.max(0, Number(WIND.minSpeed) || 0);
  const max = Math.max(min, Number(WIND.maxSpeed) || min);
  return min + Math.random() * (max - min);
}

function announce(nowMs, previous) {
  if (!current) return;
  const where = compassOf(current.angleDeg);
  const speed = Math.round(current.speed * 10) / 10;
  hud.windChanged(where, speed, previous ? compassOf(previous.angleDeg) : null);
}

/** Le vent courant (toujours défini après le premier tick). */
export function state() {
  return {
    enabled: enabled,
    angleDeg: current ? current.angleDeg : 0,
    speed: current ? current.speed : 0,
    direction: current ? compassOf(current.angleDeg) : "calm",
    vector: current || windVector(0, 0),
  };
}

/** Vecteur utilisé par la physique (vecteur nul si le vent est coupé). */
export function vector() {
  if (!enabled || !current) return windVector(0, 0);
  return current;
}

export function isEnabled() {
  return enabled;
}

/** Coupe ou remet le vent (et les particules). */
export function setEnabled(value, nowMs) {
  enabled = !!value;
  if (enabled && !current) {
    current = windVector(randomAngle(), randomSpeed());
    nextChangeMs = (Number(nowMs) || Date.now()) + Math.max(5000, Number(WIND.changeMs) || 45000);
  }
  return enabled;
}

/** Force une rafale immédiate (bouton de test, `/gr wind now`). */
export function gust(nowMs) {
  const previous = current;
  current = current ? shiftWind(current, WIND) : windVector(randomAngle(), randomSpeed());
  nextChangeMs = (Number(nowMs) || Date.now()) + Math.max(5000, Number(WIND.changeMs) || 45000);
  announce(nowMs, previous);
  return state();
}

/* ------------------------------------------------------------------ *
 * Particules
 * ------------------------------------------------------------------ */

function emitAround(playerId, position) {
  if (!position) return false;
  const wind = vector();
  const speed = wind.speed;
  if (!(speed > 0.05)) return false;

  const settings = WIND.particles || {};
  const radius = Math.max(2, Number(settings.radius) || 7);
  const height = Math.max(1, Number(settings.height) || 3);
  const count = Math.max(1, Math.round(Number(settings.count) || 7));
  const life = Array.isArray(settings.lifeTime) ? settings.lifeTime : [0.9, 1.8];
  const size = Array.isArray(settings.size) ? settings.size : [0.06, 0.16];

  /* Direction unitaire du vent, et sa perpendiculaire horizontale. */
  const dirX = wind.x / speed;
  const dirZ = wind.z / speed;
  const perpX = -dirZ;
  const perpZ = dirX;

  /* Boîte d'émission : en AMONT du joueur, large sur les côtés, épaisse dans
   * le sens du vent. Les particules traversent ensuite l'espace du joueur. */
  const centreX = position[0] - dirX * radius * 0.55;
  const centreZ = position[2] - dirZ * radius * 0.55;
  const across = radius * 0.55;
  const thick = 1.4;
  const baseY = position[1] + 0.2;

  const opts = {
    texture: "drift",
    pos1: [centreX - perpX * across - dirX * thick, baseY, centreZ - perpZ * across - dirZ * thick],
    pos2: [centreX + perpX * across + dirX * thick, baseY + height, centreZ + perpZ * across + dirZ * thick],
    dir1: [dirX, 0, dirZ],
    dir2: [dirX, 0, dirZ],
    minLifeTime: Number(life[0]) || 0.9,
    maxLifeTime: Number(life[1]) || 1.8,
    minEmitPower: speed * 0.6,
    maxEmitPower: speed,
    minSize: Number(size[0]) || 0.06,
    maxSize: Number(size[1]) || 0.16,
    gravity: [0, 0, 0],
    manualEmitCount: count,
    colorGradients: [
      { timeFraction: 0, minColor: [255, 255, 255, 0.85], maxColor: [255, 255, 255, 0.95] },
      { timeFraction: 1, minColor: [255, 255, 255, 0], maxColor: [255, 255, 255, 0] },
    ],
    velocityGradients: [{ timeFraction: 0, factor: 1, factor2: 1 }],
    blendMode: 1,
    hideDist: 48,
  };

  try {
    api.playParticleEffect(opts, null);
    return true;
  } catch (_) {
    return false;
  }
}

/* ------------------------------------------------------------------ *
 * Boucle
 * ------------------------------------------------------------------ */

/**
 * Un tick de vent. Appelé par `worldCode.tick` à chaque tick, que des joueurs
 * jouent ou non : le vent doit exister avant le premier coup.
 *
 * @param {number} nowMs
 * @param {string[]} playerIds joueurs en course (les seuls à recevoir des
 *   particules : autour d'un spectateur, ce serait du bruit)
 */
export function onTick(nowMs, playerIds) {
  const now = Number(nowMs) || Date.now();
  if (!current) {
    current = windVector(randomAngle(), randomSpeed());
    nextChangeMs = now + Math.max(5000, Number(WIND.changeMs) || 45000);
    /* Premier vent : on le dit une fois, sinon les joueurs ne comprennent pas
     * d'où viennent les particules. */
    announce(now, null);
  } else if (now >= nextChangeMs) {
    const previous = current;
    current = shiftWind(current, WIND);
    nextChangeMs = now + Math.max(5000, Number(WIND.changeMs) || 45000);
    announce(now, previous);
  }

  if (!enabled || !Array.isArray(playerIds) || playerIds.length === 0) return;
  const every = Math.max(1, Math.round(Number((WIND.particles || {}).everyTicks) || 5));
  tickCounter++;
  if (tickCounter % every !== 0) return;
  for (let i = 0; i < playerIds.length; i++) {
    const playerId = playerIds[i];
    let position = null;
    try {
      position = api.getPosition(playerId);
    } catch (_) {
      position = null;
    }
    if (position) emitAround(playerId, position);
  }
}

/** Remise à zéro (tests). */
export function reset() {
  current = null;
  enabled = WIND.enabled !== false;
  nextChangeMs = 0;
  tickCounter = 0;
}
