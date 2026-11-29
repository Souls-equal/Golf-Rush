/* Géométrie des maps : où est le départ, où est le trou, quel bloc est là.
 *
 * Une map ne contient aucune information que le monde ne possède pas déjà :
 * un trou est un couple de blocs et un par. Tout le reste — collines, bunkers,
 * glace, murs — vient de la construction, et c'est `src/core/terrain.js` qui
 * décide comment la balle s'y comporte. Ce module ne fait que convertir des
 * coordonnées de blocs en positions de jeu.
 */

import { GEN } from "../config.js";
import { distanceXZ, normalize3 } from "../utils/math.js";

/* La balle est un mob de 0.4 bloc : son centre se pose à ~0.2 au-dessus du
 * bloc de départ. `tee[1] + 1.25` la fait apparaître juste au-dessus de la
 * surface, sans traverser. */
const BALL_HEIGHT = 1.25;

export function validHole(hole) {
  return !!(
    hole &&
    Array.isArray(hole.tee) &&
    hole.tee.length >= 3 &&
    Array.isArray(hole.hole) &&
    hole.hole.length >= 3 &&
    Number.isFinite(hole.tee[0]) &&
    Number.isFinite(hole.tee[1]) &&
    Number.isFinite(hole.tee[2]) &&
    Number.isFinite(hole.hole[0]) &&
    Number.isFinite(hole.hole[1]) &&
    Number.isFinite(hole.hole[2])
  );
}

/** Position du joueur au départ d'un trou. */
export function teeSpawn(hole) {
  if (!validHole(hole)) return null;
  return [hole.tee[0] + 0.5, hole.tee[1] + 1.05, hole.tee[2] + 0.5];
}

/** Position de la balle au départ d'un trou. */
export function ballSpawn(hole) {
  if (!validHole(hole)) return null;
  return [hole.tee[0] + 0.5, hole.tee[1] + BALL_HEIGHT, hole.tee[2] + 0.5];
}

/** Centre du trou : le milieu du bloc marqué. */
export function holeCentre(hole) {
  if (!hole || !Array.isArray(hole.hole)) return null;
  return [hole.hole[0] + 0.5, hole.hole[1] + 0.5, hole.hole[2] + 0.5];
}

/**
 * Where the ball appears at the start of a hole: a random point in a circle
 * around the tee, the spot the players are teleported to.
 *
 * Two rules, both asked for by the course owner:
 *   1. the point is anywhere in the circle (uniform over the disc, not the
 *      circumference: `sqrt(random)` keeps the density even);
 *   2. the cell must be air. If it is not — a wall, a bush, a step — go up one
 *      block at a time until it is. So a ball never appears inside the ground,
 *      and never silently at a fixed spot either.
 *
 * If nothing is free within `maxRise` (a very deep hole in the build), the
 * ball falls back to the middle of the tee: a worse spot, but a playable one.
 *
 * @param {object} hole
 * @param {number} radius
 * @param {function} [rng] random source, for tests
 * @param {function} [blockAt] block reader, for tests
 * @returns {number[]|null} ball centre
 */
export function randomBallSpawn(hole, radius, rng, blockAt) {
  if (!validHole(hole)) return null;
  const random = typeof rng === "function" ? rng : Math.random;
  const read = typeof blockAt === "function" ? blockAt : function (x, y, z) {
    return blockName(x, y, z);
  };
  const centreX = hole.tee[0] + 0.5;
  const centreZ = hole.tee[2] + 0.5;
  /* The cell the player stands in, just above the tee block. */
  const startY = Math.floor(hole.tee[1]) + 1;

  const span = Math.max(0, Number(radius) || 0);
  if (span <= 0) {
    const cell = firstAirCell([centreX, startY, centreZ], read, 40) || [Math.floor(centreX), startY, Math.floor(centreZ)];
    return [cell[0] + 0.5, cell[1] + 0.6, cell[2] + 0.5];
  }

  const angle = random() * Math.PI * 2;
  const distance = Math.sqrt(random()) * span;
  const x = centreX + Math.cos(angle) * distance;
  const z = centreZ + Math.sin(angle) * distance;

  const cell = firstAirCell([x, startY, z], read, 40);
  if (!cell) return ballSpawn(hole);
  return [cell[0] + 0.5, cell[1] + 0.6, cell[2] + 0.5];
}

/** Nom du bloc à une case, ou null si le chunk n'est pas chargé. */
export function blockName(x, y, z) {
  try {
    const name = api.getBlock(Math.floor(x), Math.floor(y), Math.floor(z));
    return name === undefined ? null : name;
  } catch (_) {
    return null;
  }
}

/**
 * Le bloc sur lequel se tient un joueur.
 * La position d'un joueur est à ses pieds : la case juste en dessous est
 * `floor(y - 0.5)`, ce qui reste vrai qu'il soit pile sur le bloc ou en train
 * de tomber dessus.
 */
export function standingBlock(playerId) {
  let pos = null;
  try {
    pos = api.getPosition(playerId);
  } catch (_) {
    return null;
  }
  if (!pos) return null;
  return [Math.floor(pos[0]), Math.floor(pos[1] - 0.5), Math.floor(pos[2])];
}

/**
 * Le bloc SOLIDE sous un joueur, en descendant si besoin : un joueur qui saute,
 * qui tombe ou qui se tient dans la végétation ne doit pas poser sa marque
 * dans l'air. Renvoie `null` si le chunk n'est pas chargé (on ne devine pas)
 * ou si rien de solide n'est trouvé sous lui.
 *
 * @returns {number[]|null} `[x, y, z]` du bloc à marquer
 */
export function standingSurface(playerId, maxDown) {
  const cell = standingBlock(playerId);
  if (!cell) return null;
  const limit = Math.max(1, Math.round(Number(maxDown) || 6));
  for (let dy = 0; dy < limit; dy++) {
    const y = cell[1] - dy;
    const name = blockName(cell[0], y, cell[2]);
    if (name === null || name === "Unloaded") return null;
    if (name === "Air") continue;
    if (name === GEN.blocks.vegetation) continue;
    return [cell[0], y, cell[2]];
  }
  return null;
}

/**
 * First air cell going up from a cell (`+1` in Y each time).
 *
 * `blockAt(x, y, z)` is injected so this stays testable without a world: the
 * course module is the only place that knows the world exists. A cell counts
 * as free when the engine answers `"Air"` (or when the chunk is not loaded and
 * answers `null` — a ball in an unloaded chunk is moved anyway, and refusing to
 * spawn there would be worse).
 *
 * @returns {number[]|null} the cell `[x, y, z]`, or null if nothing is free
 *   within `maxRise` blocks.
 */
export function firstAirCell(cell, blockAt, maxRise) {
  if (!cell || typeof blockAt !== "function") return null;
  const limit = Math.max(1, Math.round(Number(maxRise) || 40));
  const x = Math.floor(cell[0]);
  const z = Math.floor(cell[2]);
  const startY = Math.floor(cell[1]);
  for (let dy = 0; dy < limit; dy++) {
    const y = startY + dy;
    let name = null;
    try {
      name = blockAt(x, y, z);
    } catch (_) {
      name = null;
    }
    if (name === null || name === undefined || name === "Air") return [x, y, z];
  }
  return null;
}

/** Bloc sous la balle, en un seul `getBlock` (le centre de la balle est à
 * ~0.2 au-dessus de la surface, donc 0.4 plus bas tombe dans le sol). */
export function groundUnder(pos) {
  if (!pos) return null;
  return blockName(pos[0], pos[1] - 0.4, pos[2]);
}

/* Les blocs d'un arbre : troncs et feuilles des trois essences. */
const TREE_BLOCKS = {};
for (let i = 0; i < GEN.trees.species.length; i++) {
  TREE_BLOCKS[GEN.trees.species[i].log] = true;
  TREE_BLOCKS[GEN.trees.species[i].leaves] = true;
}

/**
 * La balle est-elle dans un arbre ? Vrai si elle est DANS un tronc ou des
 * feuilles, ou posée SUR une cime (le bloc sous elle est un bloc d'arbre).
 */
export function inTree(pos) {
  if (!pos) return false;
  const here = blockName(pos[0], pos[1], pos[2]);
  if (here && TREE_BLOCKS[here]) return true;
  const under = blockName(pos[0], pos[1] - 0.4, pos[2]);
  return !!under && !!TREE_BLOCKS[under];
}

/**
 * Une case libre près d'un point, pour reposer une balle coincée dans un arbre :
 * la colonne du point d'abord, puis les huit voisines, puis les deux suivantes.
 * Une case convient quand elle est vide, que la case au-dessus l'est aussi et
 * qu'il y a un sol solide juste dessous.
 *
 * @returns {number[]|null} `[x, y, z]` du centre de la case, ou null
 */
export function freeBallSpot(pos) {
  if (!pos) return null;
  const base = [Math.floor(pos[0]), Math.floor(pos[1]), Math.floor(pos[2])];
  const rings = [
    [0, 0],
    [1, 0], [-1, 0], [0, 1], [0, -1],
    [1, 1], [-1, 1], [1, -1], [-1, -1],
    [2, 0], [-2, 0], [0, 2], [0, -2],
  ];
  const free = function (name) {
    return name === "Air" || name === null;
  };
  for (let r = 0; r < rings.length; r++) {
    const x = base[0] + rings[r][0];
    const z = base[2] + rings[r][1];
    /* On descend jusqu'au sol : la balle est peut-être dans la cime, à dix
     * blocs au-dessus de la terre. */
    for (let y = base[1] + 3; y >= base[1] - 6; y--) {
      if (!free(blockName(x, y, z)) || !free(blockName(x, y + 1, z))) continue;
      const floor = blockName(x, y - 1, z);
      /* Un sol d'arbre ne compte pas : sinon la balle se reposerait sur la même
       * cime, un bloc plus loin. */
      if (floor === null || floor === "Air" || TREE_BLOCKS[floor]) continue;
      return [x + 0.5, y + 0.2, z + 0.5];
    }
  }
  return null;
}

/** Distance horizontale d'une position au trou, en blocs. */
export function distanceToHole(pos, hole) {
  const centre = holeCentre(hole);
  if (!pos || !centre) return 0;
  return distanceXZ(pos, centre);
}

/** Distance horizontale tee → hole d'un trou, en blocs. */
export function holeDistance(hole) {
  if (!validHole(hole)) return 0;
  return distanceXZ(teeSpawn(hole), holeCentre(hole));
}

/**
 * Une case debout sûre près d'un point : la case elle-même si elle est vide
 * et que le sol existe, sinon une des cases voisines. `null` si rien ne
 * convient — le joueur marchera, ce qui vaut mieux que de l'enterrer.
 */
export function safeStand(pos) {
  if (!pos) return null;
  const base = [Math.floor(pos[0]), Math.floor(pos[1]), Math.floor(pos[2])];
  const offsets = [
    [0, 0, 0],
    [0, 1, 0],
    [1, 0, 0],
    [-1, 0, 0],
    [0, 0, 1],
    [0, 0, -1],
  ];
  for (let i = 0; i < offsets.length; i++) {
    const x = base[0] + offsets[i][0];
    const y = base[1] + offsets[i][1];
    const z = base[2] + offsets[i][2];
    const feet = blockName(x, y, z);
    const head = blockName(x, y + 1, z);
    const floor = blockName(x, y - 1, z);
    const feetFree = feet === "Air" || feet === null;
    const headFree = head === "Air" || head === null;
    const floorSolid = floor !== null && floor !== "Air";
    if (feetFree && headFree && floorSolid) return [x + 0.5, y + 0.05, z + 0.5];
  }
  return null;
}

/** Ligne prête à coller dans `COURSES`, pour `/gr tee` et `/gr holepos`. */
export function pasteHole(tee, hole, par) {
  const show = function (value) {
    return value ? "[" + value.join(", ") + "]" : "null";
  };
  return "{ tee: " + show(tee) + ", hole: " + show(hole) + ", par: " + (par || 3) + " },";
}

/** Direction horizontale regardée par un joueur, pour poser le trou d'essai
 * devant lui. */
export function facingHorizontal(playerId) {
  try {
    const info = api.getPlayerFacingInfo(playerId);
    if (!info || !Array.isArray(info.dir)) return [0, 1];
    const dir = normalize3(info.dir);
    const horizontal = normalize3([dir[0], 0, dir[2]]);
    if (!Number.isFinite(horizontal[0]) || !Number.isFinite(horizontal[2])) return [0, 1];
    if (Math.abs(horizontal[0]) + Math.abs(horizontal[2]) < 0.001) return [0, 1];
    return [horizontal[0], horizontal[2]];
  } catch (_) {
    return [0, 1];
  }
}
