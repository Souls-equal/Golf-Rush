/* Les marques d'un trou, en opérations de peinture.
 *
 * Un trou, c'est deux blocs (le départ et le trou) et quatre formes autour :
 * le tablier du départ, le chemin qui les relie, l'anneau d'herbe du trou et le
 * green. Tout est calculé ici, à partir du seed de la map et des deux
 * positions — jamais d'un tirage.
 *
 * Deux appelants, et c'est pour ça que ce module existe : `actions.markTee` /
 * `actions.markHole` quand le joueur marque en marchant, et
 * `rebuild.js` quand il faut refaire l'herbe d'un trou déjà enregistré (map
 * jouée sur un monde où son terrain n'existe pas encore). Les deux doivent
 * donner **les mêmes blocs**, sinon une map ne serait pas la même selon qui la
 * joue.
 *
 * L'ordre compte : chaque forme recouvre la précédente, et les marques
 * (`Block of Gold`, `Finish Block`) passent en dernier, sinon elles seraient
 * enterrées.
 */

import { GEN } from "../config.js";
import { mixSeeds, pathCells, pathStyle } from "../core/gen.js";

/**
 * La bande qui relie le départ au green. Toujours calculée (départ, trou) dans
 * cet ordre : marquer le trou avant le départ donne exactement le même chemin.
 *
 * La bande naît SUR le départ : sans le filtre de la première colonne, elle
 * repeindrait le bloc d'or en herbe de chemin et la marque disparaîtrait.
 */
export function linkOperations(from, to, courseSeed) {
  if (!from || !to) return [];
  const seed = mixSeeds(courseSeed, from[0], from[2], to[0], to[2], 23);
  const trimEnd = Math.max(1, Math.round(Number(GEN.pads.greenRadius) || 6) + 1);
  const cells = pathCells([from[0], from[2]], [to[0], to[2]], {
    seed,
    halfWidth: GEN.pads.pathHalfWidth,
    trimEnd,
  });
  if (!cells.length) return [];
  const startX = Math.floor(from[0]);
  const startZ = Math.floor(from[2]);
  const kept = cells.filter(function (cell) {
    return !(cell[0] === startX && cell[1] === startZ);
  });
  if (!kept.length) return [];
  return [
    {
      kind: "cells",
      cells: kept,
      block: GEN.blocks.path,
      centreY: Math.round((from[1] + to[1]) / 2),
      style: pathStyle(seed),
    },
  ];
}

/** Un disque organique d'herbe (ou de green) autour d'une colonne. */
function disc(position, radius, wobble, block, seed, salt) {
  return {
    kind: "disc",
    x: position[0],
    z: position[2],
    radius: radius,
    wobble: wobble,
    seed: mixSeeds(seed, position[0], position[2], radius, salt),
    block: block,
    centreY: position[1],
  };
}

/** Le tablier du départ : de l'herbe normale, forme organique. */
export function teePad(seed, tee) {
  if (!tee) return [];
  return [disc(tee, GEN.pads.teeRadius, GEN.pads.teeWobble, GEN.blocks.grass, seed, 11)];
}

/** L'anneau d'herbe du trou, puis le green (l'herbe de jungle) dedans. */
export function finishPads(seed, hole) {
  if (!hole) return [];
  return [
    disc(hole, GEN.pads.finishRadius, GEN.pads.finishWobble, GEN.blocks.grass, seed, 31),
    disc(hole, GEN.pads.greenRadius, GEN.pads.greenWobble, GEN.blocks.green, seed, 37),
  ];
}

/**
 * Une marque (un bloc seul) à poser après la peinture. `null` quand la position
 * n'est pas connue : `filter(Boolean)` s'en débarrasse.
 *
 * @param {number[]|null} position `[x, y, z]`
 * @param {string} block
 */
export function markerOf(position, block) {
  if (!position) return null;
  return {
    kind: "marker",
    x: Math.floor(position[0]),
    y: Math.floor(position[1]),
    z: Math.floor(position[2]),
    block: block,
  };
}

/** Le nom du tracé, pour le chat : `straight`, `curved` ou `S-shaped`. */
export function styleName(style) {
  if (style === "curve") return "curved";
  if (style === "s") return "S-shaped";
  return "straight";
}

/**
 * Toutes les opérations d'un trou déjà enregistré, dans l'ordre où le joueur
 * les aurait posées : tablier du départ, chemin, anneau et green, puis les deux
 * marques.
 *
 * @param {number} seed seed de la map
 * @param {number[]} tee
 * @param {number[]} hole
 * @returns {Array<object>}
 */
export function holeOperations(seed, tee, hole) {
  const ops = [];
  const add = function (list) {
    for (let i = 0; i < list.length; i++) if (list[i]) ops.push(list[i]);
  };
  add(teePad(seed, tee));
  add(linkOperations(tee, hole, seed));
  add(finishPads(seed, hole));
  add([markerOf(tee, GEN.blocks.tee), markerOf(hole, GEN.blocks.finish)]);
  return ops;
}
