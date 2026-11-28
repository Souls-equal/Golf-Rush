/* Who is who without painting the balls.
 *
 * Every ball is white wool — that is the point: one white dot on green reads
 * instantly, ten coloured ones read as confetti. Identity lives in two places
 * instead, and both use the same colour for a given player:
 *
 *   - the ball's name tag (name, hole, strokes, coloured border);
 *   - the ground arrow pointing at the ball from the player's own screen.
 *
 * Colours are handed out in order on first sight and kept for the session, so
 * a player keeps the same colour from hole 1 to hole 18.
 */

import { PLAYER_COLOURS } from "../config.js";

const byPlayer = new Map();
let cursor = 0;

/** The player's colour, assigned on first use. */
export function colourOf(playerId) {
  if (!playerId) return PLAYER_COLOURS[0];
  const known = byPlayer.get(playerId);
  if (known) return known;
  const colour = PLAYER_COLOURS[cursor % PLAYER_COLOURS.length];
  cursor++;
  byPlayer.set(playerId, colour);
  return colour;
}

/** Forget a player who left (their colour comes back in the pool on rejoin). */
export function forget(playerId) {
  byPlayer.delete(playerId);
}

/** Number of colours handed out (diagnostics). */
export function assignedCount() {
  return byPlayer.size;
}
