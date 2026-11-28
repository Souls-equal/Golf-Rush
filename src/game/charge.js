/* The gesture: hold the click, then release.
 *
 * `onPlayerClick` arms the charge, `onPlayerClickUp` fires it. The middle
 * screen bar (`initiateMiddleScreenBar`) fills over the maximum charge time:
 * the player reads their power on it and releases whenever they want.
 *
 * Two conditions, and they are the point of the club system:
 *   - the player must HOLD a club (Iron Hoe, Iron Hammer, Homing Beacon or
 *     Wrench) — an empty hand swings nothing;
 *   - the player must stand next to their OWN ball — the shot is not a remote
 *     control, walking to the ball is part of the game.
 *
 * A refused click says why, at most once every few seconds: clicking is also
 * how you mine or interact, so a warning on every click would flood the chat.
 *
 * This module knows neither the ball nor the score: it measures a time, reads
 * a club and calls `session.strike`.
 */

import { powerFromHold } from "../core/swing.js";
import { text } from "../utils/text.js";
import * as clubs from "./clubs.js";
import * as hud from "./hud.js";
import * as session from "./session.js";
import * as store from "./store.js";

/* playerId → { startMs, clubId } */
const charges = new Map();
/* playerId → ms of the last "why you cannot swing" hint */
const lastHint = new Map();

/* One hint per player every few seconds. */
const HINT_COOLDOWN_MS = 4000;

export function isCharging(playerId) {
  return charges.has(playerId);
}

export function chargingCount() {
  return charges.size;
}

function hint(playerId, nowMs, message) {
  const now = Number(nowMs) || Date.now();
  const last = lastHint.get(playerId) || 0;
  if (now - last < HINT_COOLDOWN_MS) return;
  lastHint.set(playerId, now);
  hud.warn(playerId, [text(message, hud.COLOURS.warn)]);
}

/**
 * Arm the charge. Without a round the click is not intercepted at all (so the
 * engine keeps its own click behaviour for a spectator).
 *
 * @returns {boolean} true if the bar started
 */
export function begin(playerId, nowMs) {
  if (charges.has(playerId)) return false;
  const active = session.get(playerId);
  if (!active || active.state !== "playing") return false;

  const club = clubs.held(playerId);
  if (!club) {
    hint(playerId, nowMs, "Hold a club to swing: Putter (Iron Hoe), Driver (Homing Beacon), Iron (Iron Hammer) or Wedge (Wrench).");
    return false;
  }
  if (!session.ownBallInReach(playerId)) {
    hint(playerId, nowMs, "Walk to your ball before you swing — your arrow on the ground points at it.");
    return false;
  }

  charges.set(playerId, { startMs: Number(nowMs) || Date.now(), clubId: club.id });
  hud.chargeBarStart(playerId, Math.max(150, Number(store.settings().chargeMs) || 900));
  return true;
}

/**
 * Release the click and hit.
 * @returns {{ok:boolean, reason?:string|null, power?:number, club?:string}}
 */
export function release(playerId, nowMs) {
  const charge = charges.get(playerId);
  if (!charge) return { ok: false, reason: null };
  charges.delete(playerId);
  hud.chargeBarStop(playerId);

  /* The club is the one held when the charge STARTED: switching item in the
   * middle of a swing must not change the shot under the player's feet. */
  const club = clubs.byId(charge.clubId);

  /* They walked away during the charge: the shot is cancelled, not fired from
   * three blocks away. No stroke is counted, nothing moves. */
  if (!session.ownBallInReach(playerId)) {
    hud.warn(playerId, [text("Shot cancelled: you are no longer next to your ball.", hud.COLOURS.warn)]);
    return { ok: false, reason: "away from your ball", club: club ? club.name : null };
  }

  const config = store.settings();
  const heldMs = Math.max(0, (Number(nowMs) || Date.now()) - charge.startMs);
  const power = powerFromHold(heldMs, config);

  const target = session.nearestBall(playerId);
  if (!target) {
    hud.plainError(playerId, [text("No ball in reach: walk to your ball (or to an opponent's).", hud.COLOURS.bad)]);
    return { ok: false, reason: "out of reach", club: club ? club.name : null };
  }

  const result = session.strike(playerId, target, power, nowMs, club);
  if (!result.ok && result.reason) {
    hud.plainError(playerId, [text(result.reason + ".", hud.COLOURS.bad)]);
  }
  return { ok: result.ok, reason: result.reason, power, club: club ? club.name : null };
}

/** Cancel without hitting (leaving, stopped round, visited player). */
export function cancel(playerId) {
  if (charges.delete(playerId)) hud.chargeBarStop(playerId);
}

export function cancelAll() {
  const list = Array.from(charges.keys());
  for (let i = 0; i < list.length; i++) cancel(list[i]);
}

/** Forget a player who left (so a rejoin starts with a clean cooldown). */
export function forget(playerId) {
  cancel(playerId);
  lastHint.delete(playerId);
}

/**
 * Cleanup: a charge whose release never came (player left, window lost, phone
 * locked) must not hang forever — and above all, a player who is no longer
 * playing must not be able to hit on their return.
 */
export function onTick(nowMs) {
  if (charges.size === 0) return;
  const config = store.settings();
  const limit = Math.max(1000, (Number(config.chargeMs) || 900) * 8);
  const now = Number(nowMs) || Date.now();
  charges.forEach(function (charge, playerId) {
    if (!session.isPlaying(playerId) || now - charge.startMs > limit) cancel(playerId);
  });
}
