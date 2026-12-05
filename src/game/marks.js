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
import {
  discCells,
  mixSeeds,
  pathCells,
  pathHalfWidthOf,
  pathLabel,
  pathMode,
  pathStyle,
  reliefShape,
  routeCells,
  routePoints,
} from "../core/gen.js";

/**
 * La hauteur à couvrir au-dessus du point de référence d'une marque, en blocs :
 * `paint.js` cherche le sol en descendant de `centreY + span`. Sans ça, une
 * colonne plus haute que la moyenne de trois blocs serait peinte dans le sol.
 *
 * @param {object|number} [course] une map, ou directement sa taille
 */
export function spanFor(course) {
  const size = typeof course === "number" ? course : Number(course && course.size) || Number(GEN.size) || 128;
  return reliefShape(size).amplitude + 2;
}

/* Pose la portée de lecture sur chaque opération d'une marque. */
function spread(list, span) {
  const value = Math.max(1, Math.round(Number(span) || reliefShape(GEN.size).amplitude + 2));
  for (let i = 0; i < list.length; i++) list[i].span = value;
  return list;
}

/**
 * La bande qui relie le départ au green. Toujours calculée (départ, trou) dans
 * cet ordre : marquer le trou avant le départ donne exactement le même chemin.
 *
 * La bande naît SUR le départ : sans le filtre de la première colonne, elle
 * repeindrait le bloc d'or en herbe de chemin et la marque disparaîtrait.
 */
export function linkOperations(from, to, courseSeed, mode, options) {
  if (!from || !to) return [];
  const generated = !!(options && options.generated);
  const halfWidth = pathMode(mode) ? pathHalfWidthOf(pathMode(mode).width) : Math.max(1, Math.round(Number(GEN.pads.pathHalfWidth) || 4));
  const seed = mixSeeds(courseSeed, from[0], from[2], to[0], to[2], 23);
  const chosen = pathMode(mode);
  let cells = [];
  if (generated) {
    /* Une map entièrement générée a de VRAIES routes : une ligne qui serpente
     * une dizaine de fois (voir `routePoints`), large de `GEN.course.halfWidth`
     * blocs de chaque côté. */
    const points = routePoints([from[0], from[2]], [to[0], to[2]], mixSeeds(seed, 41, 7, 3, 5), {
      plan: options && options.plan,
    });
    cells = routeCells(points, Math.max(halfWidth, Math.round(Number(GEN.course && GEN.course.halfWidth) || halfWidth)));
  } else {
    const trimEnd = Math.max(1, Math.round(Number(GEN.pads.greenRadius) || 6) + 1);
    cells = pathCells([from[0], from[2]], [to[0], to[2]], {
      seed,
      trimEnd,
      /* Un mode impose sa forme ET sa largeur ; sans mode, l'allure vient du
       * seed et la largeur de la config (comportement historique). */
      mode: chosen ? chosen.id : "",
      halfWidth: chosen ? pathHalfWidthOf(chosen.width) : GEN.pads.pathHalfWidth,
    });
  }
  if (!cells.length) return [];
  const startX = Math.floor(from[0]);
  const startZ = Math.floor(from[2]);
  const kept = cells.filter(function (cell) {
    return !(cell[0] === startX && cell[1] === startZ);
  });
  if (!kept.length) return [];
  return spread(
    [
      {
        kind: "cells",
        cells: kept,
        block: GEN.blocks.fairway,
        centreY: Math.round((from[1] + to[1]) / 2),
        style: chosen ? chosen.id : pathStyle(seed),
      },
    ],
    options && options.span,
  );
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
export function teePad(seed, tee, options) {
  if (!tee) return [];
  return spread([disc(tee, GEN.pads.teeRadius, GEN.pads.teeWobble, GEN.blocks.fairway, seed, 11)], options && options.span);
}

/** L'anneau d'herbe du trou, puis le green (l'herbe de jungle) dedans. */
export function finishPads(seed, hole, options) {
  if (!hole) return [];
  return spread(
    [
      disc(hole, GEN.pads.finishRadius, GEN.pads.finishWobble, GEN.blocks.fairway, seed, 31),
      disc(hole, GEN.pads.greenRadius, GEN.pads.greenWobble, GEN.blocks.green, seed, 37),
    ],
    options && options.span,
  );
}

/**
 * Les bunkers autour du green : `count` disques de sable posés à `ring` blocs
 * du trou, donc sur le bord du green et de son anneau. Chaque case descend d'un
 * bloc (voir `paint.js`) : le sable est un cran plus bas que l'herbe, le bord se
 * voit et la balle y repose plus bas.
 *
 * Le tirage vient du seed du trou : mêmes bunkers à chaque reconstruction.
 */
export function bunkerOperations(seed, hole, options) {
  if (!hole) return [];
  const settings = GEN.bunkers || {};
  const range = Array.isArray(settings.count) ? settings.count : [2, 4];
  const low = Math.max(0, Math.round(Number(range[0]) || 2));
  const high = Math.max(low, Math.round(Number(range[1]) || low));
  const count = low + Math.floor(mixSeeds(seed, hole[0], hole[2], 0, 91) % (high - low + 1));
  const radiusRange = Array.isArray(settings.radius) ? settings.radius : [2, 4];
  const smallRadius = Math.max(1, Math.round(Number(radiusRange[0]) || 2));
  const bigRadius = Math.max(smallRadius, Math.round(Number(radiusRange[1]) || smallRadius));
  const ring = Math.max(2, Math.round(Number(settings.ring) || 10));
  const wobble = Number(settings.wobble === undefined ? 0.3 : settings.wobble);
  const base = mixSeeds(seed, hole[0], hole[2], 1, 93) % 628 / 100;
  const ops = [];
  for (let i = 0; i < count; i++) {
    const angle = base + (i * Math.PI * 2) / count + ((mixSeeds(seed, i, 3, 5, 97) % 60) - 30) / 100;
    const distance = ring + (mixSeeds(seed, i, 7, 11, 99) % 3);
    const x = Math.round(hole[0] + Math.cos(angle) * distance);
    const z = Math.round(hole[2] + Math.sin(angle) * distance);
    const radius = smallRadius + Math.floor(((mixSeeds(seed, i, 13, 17, 101) % 100) / 100) * (bigRadius - smallRadius + 1));
    ops.push({
      kind: "bunker",
      cells: discCells(x, z, radius, wobble, mixSeeds(seed, x, z, i, 103)),
      block: GEN.blocks.sand,
      centreY: hole[1],
    });
  }
  return spread(ops, options && options.span);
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

/** Le nom du tracé, pour le chat : « Large Whirl », « curved », … */
export function styleName(style) {
  return pathLabel(style);
}

/** Un mode choisi donne un « parkour » ; une allure du seed, un « path ». */
export function styleKind(style) {
  return pathMode(style) ? "parkour" : "path";
}

/**
 * Toutes les opérations d'un trou déjà enregistré, dans l'ordre où le joueur
 * les aurait posées : tablier du départ, chemin, anneau et green, puis les deux
 * marques.
 *
 * @param {number} seed seed de la map
 * @param {number[]} tee
 * @param {number[]} hole
 * @param {string} [mode] identifiant d'un `PATH_MODES` (voir `course.mode`)
 * @returns {Array<object>}
 */
export function holeOperations(seed, tee, hole, mode, options) {
  const span = (options && options.span) || spanFor(options && options.size);
  const settings = { span: span, generated: !!(options && options.generated), plan: options && options.plan };
  const ops = [];
  const add = function (list) {
    for (let i = 0; i < list.length; i++) if (list[i]) ops.push(list[i]);
  };
  add(teePad(seed, tee, settings));
  add(linkOperations(tee, hole, seed, mode, settings));
  add(finishPads(seed, hole, settings));
  /* Les bunkers passent APRÈS l'herbe du green : ils la mordent, sinon ils
   * seraient repeints. */
  add(bunkerOperations(seed, hole, settings));
  add([markerOf(tee, GEN.blocks.tee), markerOf(hole, GEN.blocks.finish)]);
  return ops;
}
