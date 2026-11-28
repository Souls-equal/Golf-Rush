/* Le geste : clic maintenu, puis relâché.
 *
 * `onPlayerClick` démarre la charge, `onPlayerClickUp` la termine. La barre du
 * milieu d'écran (`initiateMiddleScreenBar`) se remplit sur la durée de charge
 * maximale : le joueur lit sa puissance dessus et relâche quand il veut.
 *
 * Ce module ne connaît ni la balle ni le score : il mesure un temps et appelle
 * `session.strike`.
 */

import { powerFromHold } from "../core/swing.js";
import { text } from "../utils/text.js";
import * as hud from "./hud.js";
import * as session from "./session.js";
import * as store from "./store.js";

/* playerId → { startMs } */
const charges = new Map();

export function isCharging(playerId) {
  return charges.has(playerId);
}

export function chargingCount() {
  return charges.size;
}

/** Démarre la charge. Sans partie en cours, le clic n'est pas intercepté. */
export function begin(playerId, nowMs) {
  if (!session.isPlaying(playerId)) return false;
  if (charges.has(playerId)) return false;
  const config = store.settings();
  charges.set(playerId, { startMs: Number(nowMs) || Date.now() });
  hud.chargeBarStart(playerId, Math.max(150, Number(config.chargeMs) || 850));
  return true;
}

/**
 * Relâche le clic et frappe.
 * @returns {{ok:boolean, reason?:string, power?:number}}
 */
export function release(playerId, nowMs) {
  const charge = charges.get(playerId);
  if (!charge) return { ok: false, reason: null };
  charges.delete(playerId);
  hud.chargeBarStop(playerId);

  const config = store.settings();
  const heldMs = Math.max(0, (Number(nowMs) || Date.now()) - charge.startMs);
  const power = powerFromHold(heldMs, config);

  const target = session.nearestBall(playerId);
  if (!target) {
    hud.plainError(playerId, [text("No ball in reach: walk to your ball (or to an opponent's).", hud.COLOURS.bad)]);
    return { ok: false, reason: "out of reach" };
  }

  const result = session.strike(playerId, target, power, nowMs);
  if (!result.ok && result.reason) {
    hud.plainError(playerId, [text(result.reason + ".", hud.COLOURS.bad)]);
  }
  return { ok: result.ok, reason: result.reason, power };
}

/** Annule sans frapper (départ, mort, exclusion). */
export function cancel(playerId) {
  if (charges.delete(playerId)) hud.chargeBarStop(playerId);
}

export function cancelAll() {
  const list = Array.from(charges.keys());
  for (let i = 0; i < list.length; i++) cancel(list[i]);
}

/**
 * Nettoyage : une charge dont le relâchement n'est jamais arrivé (joueur qui
 * quitte, fenêtre perdue, téléphone verrouillé) ne doit pas rester pendue
// * indéfiniment — et surtout, un joueur qui n'est plus en jeu ne doit pas
 * pouvoir frapper à son retour.
 */
export function onTick(nowMs) {
  if (charges.size === 0) return;
  const config = store.settings();
  const limit = Math.max(1000, (Number(config.chargeMs) || 850) * 8);
  const now = Number(nowMs) || Date.now();
  charges.forEach(function (charge, playerId) {
    if (!session.isPlaying(playerId) || now - charge.startMs > limit) cancel(playerId);
  });
}
