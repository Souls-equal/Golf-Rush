/* The clubs: which item the player is holding, and what it does to the shot.
 *
 * A club is not an abstraction, it is a Bloxd item in the player's hand:
 *
 *   Putter  → Iron Hoe
 *   Iron    → Iron Hammer
 *   Driver  → Homing Beacon
 *   Wedge   → Wrench
 *
 * `api.getHeldItem(playerId)` answers `{ name, amount }` or null, so the whole
 * mapping is a lookup on the item name (case-insensitive on purpose: item
 * names come from the engine, not from us).
 *
 * This module only knows about items and clubs. The physics is in
 * `src/core/swing.js` (`clubTuning`, `applyScatter`), the gate in
 * `src/game/charge.js`.
 */

import { CLUBS, DEFAULT_CLUB } from "../config.js";

function normalize(name) {
  return String(name === undefined || name === null ? "" : name)
    .trim()
    .toLowerCase();
}

/* item name (normalised) → club */
const byItemName = new Map();
const byClubId = new Map();
for (let i = 0; i < CLUBS.length; i++) {
  const club = CLUBS[i];
  byItemName.set(normalize(club.item), club);
  byClubId.set(club.id, club);
}

export function all() {
  return CLUBS;
}

export function byId(clubId) {
  return byClubId.get(clubId) || byClubId.get(DEFAULT_CLUB) || CLUBS[0] || null;
}

/** The club an item name stands for, or null if that item is not a club. */
export function fromItemName(name) {
  return byItemName.get(normalize(name)) || null;
}

/**
 * The club the player is holding, or null.
 *
 * `getHeldItem` can answer the item as an object `{name, amount}`, as a plain
 * string, or null (empty hand / API absent). All three are handled: a missing
 * API means "no club", which blocks the swing instead of letting it through.
 */
export function held(playerId) {
  if (!playerId) return null;
  let item = null;
  try {
    if (typeof api.getHeldItem !== "function") return null;
    item = api.getHeldItem(playerId);
  } catch (_) {
    return null;
  }
  if (!item) return null;
  const name = typeof item === "string" ? item : item.name || item.itemName || null;
  return fromItemName(name);
}

/** How many clubs the player has on them (uses `findItem` when available). */
export function ownedCount(playerId) {
  if (!playerId || typeof api.findItem !== "function") return null;
  let count = 0;
  for (let i = 0; i < CLUBS.length; i++) {
    try {
      /* `findItem` returns `null` when the item is absent — an index of 0 is a
       * valid slot, so this must not be a falsy test. */
      if (api.findItem(playerId, CLUBS[i].item) !== null) count++;
    } catch (_) {}
  }
  return count;
}

/**
 * Hand the player any club they are missing. Only does something when
 * `findItem` exists: without it we cannot know what is already in the
 * inventory, and giving the same club on every join would fill it for nothing.
 *
 * @returns {number} how many items were given
 */
export function giveMissing(playerId) {
  if (!playerId || typeof api.giveItem !== "function" || typeof api.findItem !== "function") return 0;
  let given = 0;
  for (let i = 0; i < CLUBS.length; i++) {
    const club = CLUBS[i];
    try {
      if (api.findItem(playerId, club.item) !== null) continue;
      const added = api.giveItem(playerId, club.item, 1);
      if (added > 0) given++;
    } catch (_) {}
  }
  return given;
}
