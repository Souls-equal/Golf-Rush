/* La balle : un mob sans IA, coiffé d'un bloc.
 *
 * Bloxd n'a pas d'objet physique libre : un mesh ne bouge pas tout seul, un
 * item au sol ne roule pas. Un mob, si. C'est donc un `NPC` avec
 * `physicsOpts.collidesEntities:false` (il traverse joueurs et autres balles),
 * l'IA coupée, une échelle de 0.25 et un bloc de laine à la place de la tête.
 *
 * Ce module ne connaît que les entités : qui possède quoi, comment on
 * l'habille, comment on la supprime. La physique et les trous sont dans
 * `src/game/session.js`.
 */

import { BALL } from "../config.js";

/* id de mob → id de joueur propriétaire. Une balle sans entrée ici n'est pas
 * une balle : c'est ce qui distingue nos mobs de tout autre mob du monde. */
const ownerByBall = new Map();
let colourCursor = 0;

/**
 * Le nom de bloc existe-t-il ? `blockNameToBlockId` répond 0 (ou lève) pour un
 * nom inconnu, et un bloc inconnu attaché à un mob ne s'affiche pas du tout.
 * On retombe alors sur la laine blanche, qui existe à coup sûr.
 */
function safeBlockName(name) {
  try {
    if (typeof api.blockNameToBlockId === "function") {
      const id = api.blockNameToBlockId(name);
      if (id) return name;
    }
  } catch (_) {
    /* Nom inconnu : on garde le repli. */
  }
  return "White Wool";
}

function nextColour() {
  const list = BALL.colours && BALL.colours.length ? BALL.colours : ["White Wool"];
  const name = list[colourCursor % list.length];
  colourCursor++;
  return safeBlockName(name);
}

function dressUp(ballId, blockName, label) {
  try {
    api.setLifeformScale(ballId, BALL.scale);
  } catch (_) {
    /* Échelle indisponible : la balle reste plus grosse, elle reste jouable. */
  }
  try {
    api.setMobAiState(ballId, "disabled", null);
  } catch (_) {}
  try {
    api.updateEntityNodeMeshAttachment(ballId, BALL.node, BALL.meshType, {
      autoRotate: false,
      blockName,
      hideDist: 0,
      size: BALL.meshSize,
    });
  } catch (_) {
    /* Attachement indisponible : le mob reste un PNJ, la balle est moche mais
     * existe — et c'est mieux qu'une balle invisible. */
  }
  /* Un clic sur la balle ne doit pas la repousser : le coup part de la charge
   * (`onPlayerClick`/`onPlayerClickUp`), pas d'un coup de poing. Sans ça,
   * viser une balle la déplace avant même que la charge commence. */
  try {
    api.setTargetedPlayerSettingForEveryone(ballId, "canAttack", false);
  } catch (_) {}

  if (BALL.nameTag && label) setLabel(ballId, label);
}

/**
 * Fait apparaître une balle.
 * @returns {string|null} l'id du mob, ou null si le moteur a refusé.
 */
export function spawn(x, y, z, playerId, label) {
  const opts = {
    playSoundOnSpawn: false,
    physicsOpts: {
      collidesEntities: false,
      height: BALL.hitbox,
      width: BALL.hitbox,
    },
  };

  let ballId = null;
  try {
    ballId = api.attemptSpawnMob(BALL.mobType, x, y, z, opts);
  } catch (error) {
    try {
      api.log("[Golf Rush] spawn de la balle impossible : " + (error && error.message ? error.message : error));
    } catch (_) {}
  }

  /* Repli : certains mondes n'autorisent un mob que s'il est attribué à un
   * joueur (`spawnerId`), d'autres l'inverse. On essaie les deux plutôt que de
   * choisir, et le repli ne coûte qu'un appel en cas d'échec. */
  if (!ballId && playerId) {
    try {
      ballId = api.attemptSpawnMob(BALL.mobType, x, y, z, {
        spawnerId: playerId,
        playSoundOnSpawn: false,
        physicsOpts: opts.physicsOpts,
      });
    } catch (_) {}
  }
  if (!ballId) return null;

  ownerByBall.set(ballId, playerId);
  dressUp(ballId, nextColour(), label);
  return ballId;
}

/** Supprime une balle. Sans effet si elle n'existe déjà plus. */
export function despawn(ballId) {
  if (!ballId) return;
  ownerByBall.delete(ballId);
  try {
    api.despawnMob(ballId);
  } catch (_) {}
}

/** Le joueur à qui appartient cette balle, ou null. */
export function ownerOf(entityId) {
  if (!entityId) return null;
  const owner = ownerByBall.get(entityId);
  return owner === undefined ? null : owner;
}

export function isBall(entityId) {
  return !!entityId && ownerByBall.has(entityId);
}

/** La balle existe-t-elle encore côté moteur ? */
export function exists(ballId) {
  if (!ballId) return false;
  try {
    if (typeof api.checkValid === "function") return api.checkValid(ballId) !== false;
    return !!api.getPosition(ballId);
  } catch (_) {
    return false;
  }
}

/** Oublier une balle disparue (appelé par `onMobDespawned`). */
export function forget(ballId) {
  ownerByBall.delete(ballId);
}

/**
 * Texte au-dessus de la balle. C'est la seule information que les autres
 * joueurs voient d'une balle : « Alice · 4 » se lit sans ouvrir de menu, et
 * c'est ce qui rend la course lisible à plusieurs.
 */
export function setLabel(ballId, label) {
  if (!ballId) return false;
  try {
    api.setTargetedPlayerSettingForEveryone(ballId, "nameTagInfo", {
      content: [{ str: label }],
      healthbar: { display: "never" },
    });
    return true;
  } catch (_) {
    return false;
  }
}
