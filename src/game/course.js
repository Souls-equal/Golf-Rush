/* Géométrie des maps : où est le départ, où est le trou, quel bloc est là.
 *
 * Une map ne contient aucune information que le monde ne possède pas déjà :
 * un trou est un couple de blocs et un par. Tout le reste — collines, bunkers,
 * glace, murs — vient de la construction, et c'est `src/core/terrain.js` qui
 * décide comment la balle s'y comporte. Ce module ne fait que convertir des
 * coordonnées de blocs en positions de jeu.
 */

import { distanceXZ } from "../utils/math.js";
import { normalize3 } from "../utils/math.js";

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

/** Bloc sous la balle, en un seul `getBlock` (le centre de la balle est à
 * ~0.2 au-dessus de la surface, donc 0.4 plus bas tombe dans le sol). */
export function groundUnder(pos) {
  if (!pos) return null;
  return blockName(pos[0], pos[1] - 0.4, pos[2]);
}

/** Distance horizontale d'une position au trou, en blocs. */
export function distanceToHole(pos, hole) {
  const centre = holeCentre(hole);
  if (!pos || !centre) return 0;
  return distanceXZ(pos, centre);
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
