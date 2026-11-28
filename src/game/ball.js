/* The ball: a mob with no AI, wearing a white block.
 *
 * Bloxd has no free physical object: a mesh does not move on its own, a
 * dropped item does not roll. A mob does. So the ball is an `NPC` with
 * `physicsOpts.collidesEntities:false` (it passes through players and other
 * balls), its AI off, a 0.25 scale and a white wool block for a head.
 *
 * This module only knows about entities: who owns what, how a ball is dressed,
 * how it is removed. Physics and holes live in `src/game/session.js`.
 */

import { BALL } from "../config.js";
import * as identity from "./identity.js";

/* mob id → player id. A mob without an entry here is not a ball: that is what
 * tells our mobs apart from any other mob in the world. */
const ownerByBall = new Map();

/**
 * Does the block name exist? `blockNameToBlockId` answers 0 (or throws) for an
 * unknown name, and an unknown block attached to a mob does not render at all.
 * We fall back to white wool, which exists for sure.
 */
function safeBlockName(name) {
  try {
    if (typeof api.blockNameToBlockId === "function") {
      const id = api.blockNameToBlockId(name);
      if (id) return name;
    }
  } catch (_) {
    /* Unknown name: keep the fallback. */
  }
  return "White Wool";
}

/**
 * The name tag is the only place a player is told apart from another, so it
 * carries everything that matters: who owns the ball, which hole, how many
 * strokes, and a coloured glow matching their arrow.
 *
 * `NameTagInfo` accepts content, subtitle, colours and a border; every field is
 * optional, but the whole call is in a try because one rejected field would
 * otherwise take the entire tag down.
 */
function applyNameTag(ballId, name, subtitle, colour) {
  if (!ballId) return false;
  const tag = {
    content: [{ str: name, style: { color: colour, fontWeight: "bold" } }],
    backgroundColor: "#0d0d0d",
    border: { colour: colour, style: "glow", applyTo: "nametag" },
    healthbar: { display: "never" },
  };
  if (subtitle) {
    tag.subtitle = [{ str: subtitle, style: { color: "#dddddd" } }];
    tag.subtitleBackgroundColor = "#1b1b1b";
  }
  try {
    api.setTargetedPlayerSettingForEveryone(ballId, "nameTagInfo", tag);
    return true;
  } catch (_) {
    return false;
  }
}

function dressUp(ballId, name, subtitle) {
  const colour = identity.colourOf(ownerByBall.get(ballId));

  try {
    api.setLifeformScale(ballId, BALL.scale);
  } catch (_) {
    /* Scale unavailable: the ball is bigger, it is still playable. */
  }
  try {
    api.setMobAiState(ballId, "disabled", null);
  } catch (_) {}
  try {
    api.updateEntityNodeMeshAttachment(ballId, BALL.node, BALL.meshType, {
      autoRotate: false,
      blockName: safeBlockName(BALL.block),
      hideDist: 0,
      size: BALL.meshSize,
    });
  } catch (_) {
    /* Attachment unavailable: the mob stays a plain NPC. Ugly, still a ball. */
  }

  /* A click must not shove the ball: the shot comes from the charge
   * (`onPlayerClick`/`onPlayerClickUp`), not from a punch. `canAttack:false`
   * also keeps the ball out of every "hit that mob" path. */
  try {
    api.setTargetedPlayerSettingForEveryone(ballId, "canAttack", false);
  } catch (_) {}
  /* Keep sending the ball to every player at any distance: on a 200-block
   * hole, a ball that only exists near you is a ball you cannot aim at. */
  if (BALL.alwaysInInterest) {
    try {
      api.setTargetedPlayerSettingForEveryone(ballId, "alwaysInInterest", true);
    } catch (_) {}
  }

  applyNameTag(ballId, name, subtitle, colour);
}

/**
 * Spawn a ball.
 * @returns {string|null} the mob id, or null if the engine refused.
 */
export function spawn(x, y, z, playerId, name, subtitle) {
  const physicsOpts = {
    collidesEntities: false,
    height: BALL.hitbox,
    width: BALL.hitbox,
  };

  let ballId = null;
  try {
    ballId = api.attemptSpawnMob(BALL.mobType, x, y, z, { playSoundOnSpawn: false, physicsOpts });
  } catch (error) {
    try {
      api.log("[Golf Rush] ball spawn failed: " + (error && error.message ? error.message : error));
    } catch (_) {}
  }

  /* Fallback: some worlds only allow a mob that is attributed to a player
   * (`spawnerId`), others only the opposite. Try both rather than pick — the
   * fallback costs one call, and only when the first failed. */
  if (!ballId && playerId) {
    try {
      ballId = api.attemptSpawnMob(BALL.mobType, x, y, z, {
        spawnerId: playerId,
        playSoundOnSpawn: false,
        physicsOpts,
      });
    } catch (_) {}
  }
  if (!ballId) return null;

  ownerByBall.set(ballId, playerId);
  dressUp(ballId, name || "Ball", subtitle);
  return ballId;
}

/** Remove a ball. No effect if it is already gone. */
export function despawn(ballId) {
  if (!ballId) return;
  ownerByBall.delete(ballId);
  try {
    api.despawnMob(ballId);
  } catch (_) {}
}

/** The player who owns this ball, or null. */
export function ownerOf(entityId) {
  if (!entityId) return null;
  const owner = ownerByBall.get(entityId);
  return owner === undefined ? null : owner;
}

export function isBall(entityId) {
  return !!entityId && ownerByBall.has(entityId);
}

/** Does the ball still exist on the engine side? */
export function exists(ballId) {
  if (!ballId) return false;
  try {
    if (typeof api.checkValid === "function") return api.checkValid(ballId) !== false;
    return !!api.getPosition(ballId);
  } catch (_) {
    return false;
  }
}

/** Forget a ball that disappeared (called by `onMobDespawned`). */
export function forget(ballId) {
  ownerByBall.delete(ballId);
}

/** Update the name tag of a ball already spawned. */
export function setLabel(ballId, name, subtitle) {
  if (!ballId) return false;
  return applyNameTag(ballId, name, subtitle, identity.colourOf(ownerByBall.get(ballId)));
}

/** The colour of a ball's owner, for arrows and messages. */
export function colourOf(ballId) {
  return identity.colourOf(ownerByBall.get(ballId));
}
