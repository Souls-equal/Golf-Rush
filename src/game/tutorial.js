/* Practice mode (`/gr practice`, `/gr tutorial`).
 *
 * The old `/gr demo` BUILT a test platform in the world — a slab of blocks,
 * clear air above it, a black target. That is fine in an empty test world and
 * catastrophic on a hand-built course: run it once and there is a 31×31 stone
 * square in the middle of a fairway.
 *
 * So this version builds NOTHING. It takes the ground the player is already
 * standing on as the tee, drops a real ball in a small circle around them (in
 * air, see `course.randomBallSpawn`), points their arrow at it and lets them
 * hit. Practice is `session` in tutorial mode: no hole capture, no score, no
 * record, no leaderboard entry. The only thing it touches is the player's own
 * screen.
 */

import * as course from "./course.js";
import * as session from "./session.js";

/**
 * Start practice where the player stands.
 * @returns {{ok:boolean, reason?:string, session?:object}}
 */
export function start(playerId, nowMs) {
  const standing = course.standingBlock(playerId);
  if (!standing) return { ok: false, reason: "could not read the block under you" };

  /* A one-hole course that is never played as a hole: `tee` is the ground
   * under the player, `hole` is the same cell (practice ignores capture).
   * Keeping it valid matters: `session.start` refuses anything it cannot
   * place, and that check is what keeps the ball out of a wall. */
  const hole = {
    tee: [standing[0], standing[1], standing[2]],
    hole: [standing[0], standing[1], standing[2]],
    par: 0,
  };
  const courseRef = { id: "practice", name: "Practice", holes: [hole] };

  return session.start(playerId, courseRef, nowMs, { tutorial: true });
}
