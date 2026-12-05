/* Changer le mode du parcours : tout redessiner.
 *
 * Un mode, c'est une forme (ligne, slalom, tourbillon) et une largeur
 * (normale, large) — voir `PATH_MODES` dans `core/gen.js`. Appliquer un mode
 * **refait complètement** le parcours de la map : on ne repeint pas la nouvelle
 * bande par-dessus l'ancienne, on efface d'abord l'ancienne, sinon on garderait
 * les deux tracés et la map serait un gribouillis.
 *
 * Quatre temps, dans cet ordre (l'ordre EST la règle) :
 *
 *   1. EFFACER   chaque colonne de l'ancien chemin redevient du rough ;
 *   2. REPOUSSER la végétation revient au-dessus de ces colonnes (`plants`) —
 *                sans elle, l'ancien tracé resterait une bande pelée ;
 *   3. REDESSINER les tabliers, le chemin neuf, l'anneau, le green et les
 *                marques de CHAQUE trou (les mêmes fonctions que le marquage
 *                en marche, `marks.holeOperations`) ;
 *   4. LES ARBRES `forest.refresh` retire ceux qui se retrouvent sur le nouveau
 *                chemin et replante là où l'ancien est effacé.
 *
 * Un seul travail à la fois : `apply` refuse si une peinture tourne déjà, et
 * sinon la peinture met les opérations en file (`paint.enqueue`), donc la
 * cadence reste celle de `GEN.budget.paintPerTick`.
 */

import { GEN } from "../config.js";
import { planForSeed } from "../core/gen.js";
import { text } from "../utils/text.js";
import * as forest from "./forest.js";
import * as hud from "./hud.js";
import * as marks from "./marks.js";
import * as paint from "./paint.js";
import * as store from "./store.js";

/** Le plan d'une map générée (`null` pour une map écrite à la main). */
function planFor(course, seed) {
  if (!course || course.kind !== "generated") return null;
  return planForSeed(seed, Number(course.size) || 128, store.courseSpot(course));
}

/** Les colonnes de l'ancien chemin, tous trous confondus (sans doublon). */
function oldPathCells(course, seed, mode) {
  const cells = [];
  const seen = new Set();
  const holes = Array.isArray(course.holes) ? course.holes : [];
  const plan = planFor(course, seed);
  for (let i = 0; i < holes.length; i++) {
    const hole = holes[i];
    if (!hole || !hole.tee || !hole.hole) continue;
    const link = marks.linkOperations(hole.tee, hole.hole, seed, mode, {
      size: course.size,
      generated: course.kind === "generated",
      plan: plan,
      holes: holes,
    });
    for (let j = 0; j < link.length; j++) {
      const list = link[j].cells || [];
      for (let k = 0; k < list.length; k++) {
        const key = list[k][0] + "," + list[k][1];
        if (seen.has(key)) continue;
        seen.add(key);
        cells.push(list[k]);
      }
    }
  }
  return cells;
}

/** Le `centreY` d'un trou : la hauteur de son départ, arrondie. */
function centreYOf(hole) {
  return Math.round((Number(hole.tee[1]) + Number(hole.hole[1])) / 2);
}

/**
 * Applique un mode à une map : le parcours est entièrement retracé.
 *
 * @param {object} course la map (son `mode` doit déjà être le NOUVEAU mode)
 * @param {{playerId?:string, previousMode?:string, onDone?:Function}} [options]
 *   `previousMode` sert à retrouver l'ancien tracé pour l'effacer
 * @returns {{ok:boolean, reason?:string}}
 */
export function apply(course, options) {
  if (!course) return { ok: false, reason: "no map" };
  const playerId = (options && options.playerId) || null;
  const previous = (options && options.previousMode) || "";
  const done = (options && typeof options.onDone === "function" ? options.onDone : null) || function () {};
  const holes = Array.isArray(course.holes) ? course.holes.filter((hole) => hole && hole.tee && hole.hole) : [];

  if (!holes.length) {
    hud.shopError(playerId, [
      text("Add a hole first.", hud.COLOURS.bad),
    ]);
    return { ok: false, reason: "no hole" };
  }
  if (paint.isRunning()) {
    hud.shopError(playerId, [text("Painting — try again in a moment.", hud.COLOURS.bad)]);
    return { ok: false, reason: "painting" };
  }

  const seed = Number(course.seed) >= 1 ? Math.round(Number(course.seed)) : 1;
  const oldCells = oldPathCells(course, seed, previous);

  const operations = [];
  /* 1. et 2. L'ancien chemin redevient du rough, puis l'herbe repousse. */
  if (oldCells.length) {
    const centreY = centreYOf(holes[0]);
    operations.push({ kind: "cells", cells: oldCells, block: GEN.blocks.rough, centreY: centreY, style: "-" });
    operations.push({ kind: "plants", cells: oldCells, block: GEN.blocks.vegetation, centreY: centreY });
  }
  /* 3. Le parcours neuf, trou après trou. */
  const plan = planFor(course, seed);
  for (let i = 0; i < holes.length; i++) {
    const list = marks.holeOperations(seed, holes[i].tee, holes[i].hole, course.mode, {
      size: course.size,
      generated: course.kind === "generated",
      plan: plan,
      holes: holes,
    });
    for (let j = 0; j < list.length; j++) operations.push(list[j]);
  }

  paint.enqueue(operations, {
    playerId: playerId,
    then: function () {
      /* 4. Les arbres suivent : ceux du nouveau chemin s'en vont, ceux de
       * l'ancien reviennent. */
      /* La forêt se replante autour de l'herbe, donc à l'emplacement du
       * lobby — pas à l'endroit que le seed imposerait ailleurs. */
      forest.refresh(plan || planForSeed(seed, Number(course.size) || 128, store.courseSpot(course)), {
        playerId: playerId,
        plant: true,
        /* Le rough et le fairway sont le même bloc : le tracé neuf est une
         * liste de colonnes, pas une couleur (`marks.mowedColumns`). */
        mowed: marks.mowedColumns(course, seed, plan),
      });
      hud.overShop(playerId, text("Path redrawn · " + marks.styleName(course.mode), hud.COLOURS.info));
      done();
    },
  });
  return { ok: true };
}
