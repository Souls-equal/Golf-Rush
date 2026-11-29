/* Les arbres du fairway.
 *
 * Pas pendant la génération : la zone sort de terre nue, le joueur peint son
 * herbe (tablier du départ, chemin, anneau du trou, green), et **seulement
 * là** la forêt se plante. C'est `actions.markHole` qui donne le signal, via le
 * `then` de `paint.enqueue` : le dernier bloc du dernier tablier posé.
 *
 * L'intérêt de l'ordre : à ce moment-là, une colonne peinte n'est plus du
 * fairway (c'est de l'herbe, du chemin, du green ou le bloc d'or), et l'arbre
 * qui tomberait dessus **passe son tour**. La forêt contourne donc le parcours
 * au lieu de le recouvrir — sans jamais avoir à arracher un arbre.
 *
 * Deux passes : toutes les feuilles d'abord, tous les troncs ensuite. Dans une
 * forêt serrée (`GEN.trees`) les houppiers de 5 × 5 se recouvrent, et un tronc
 * planté en même temps que sa propre couronne finirait sous celle du voisin.
 *
 * Comme partout ailleurs : un chunk chargé avant d'écrire (une écriture dans un
 * chunk non chargé serait perdue SANS erreur), `treesPerTick` arbres par tick,
 * et rien de tiré au sort — la forêt vient du seed de la map.
 */

import { GEN } from "../config.js";
import { treeRects, treeTop, treesInPlan } from "../core/gen.js";
import { afterTicks } from "../utils/scheduler.js";
import { text } from "../utils/text.js";
import * as chunks from "./chunks.js";
import * as hud from "./hud.js";

const MAX_STALL_TICKS = 400;

/* La plantation en cours, ou null. */
let job = null;
/* Les zones déjà plantées : marquer le trou deux fois ne replante pas 40 000
 * blocs. La clé vient du plan (même seed = même forêt = même clé). */
const planted = {};
let lastError = "";

function report(error) {
  const message = error && error.message ? error.message : String(error);
  if (message === lastError) return;
  lastError = message;
  try {
    api.log("[Golf Rush] forest: " + message);
  } catch (_) {}
}

export function isRunning() {
  return !!job;
}

function keyOf(plan) {
  return [plan.minX, plan.minZ, plan.maxX - plan.minX].join(":");
}

function blockAt(x, y, z) {
  try {
    return api.getBlock(Math.floor(x), Math.floor(y), Math.floor(z));
  } catch (_) {
    return null;
  }
}

function placeRect(rect) {
  try {
    if (typeof api.setBlockRect === "function") {
      api.setBlockRect(rect.p1, rect.p2, rect.block);
      return rect.cost;
    }
  } catch (error) {
    report(error);
  }
  /* Repli : les blocs un par un, pour les mondes sans `setBlockRect`. */
  let placed = 0;
  try {
    for (let x = rect.p1[0]; x <= rect.p2[0]; x++) {
      for (let y = rect.p1[1]; y <= rect.p2[1]; y++) {
        for (let z = rect.p1[2]; z <= rect.p2[2]; z++) {
          api.setBlock(x, y, z, rect.block);
          placed++;
        }
      }
    }
  } catch (error) {
    report(error);
  }
  return placed;
}

/**
 * La place est-elle libre ? Les quatre coins du houppier doivent être dans des
 * chunks chargés (5 blocs de large, ça chevauche deux chunks en X comme en Z),
 * et le sol sous le tronc doit être resté du fairway : dès que le joueur a posé
 * de l'herbe dessus, ce n'est plus à la forêt de s'y mettre.
 *
 * @returns {"ok"|"skip"|"wait"}
 */
function roomFor(loader, tree) {
  const low = tree.y + 1;
  const high = treeTop(tree);
  const corners = [
    [-2, -2],
    [2, -2],
    [-2, 2],
    [2, 2],
  ];
  let ready = loader.ensure(tree.x, tree.y, tree.z);
  for (let i = 0; i < corners.length; i++) {
    if (!loader.ensure(tree.x + corners[i][0], low, tree.z + corners[i][1])) ready = false;
    if (!loader.ensure(tree.x + corners[i][0], high, tree.z + corners[i][1])) ready = false;
  }
  if (!ready) return "wait";

  const ground = blockAt(tree.x, tree.y, tree.z);
  if (ground === null || ground === "Unloaded") return "wait";
  return ground === GEN.blocks.fairway ? "ok" : "skip";
}

function schedule() {
  afterTicks(step, 1);
}

/**
 * Plante la forêt d'un plan (une map). Sans effet si cette zone est déjà
 * plantée, ou si une plantation tourne déjà : deux `setBlockRect` concurrents
 * sur la même forêt, et ce sont les arbres qui partent en morceaux.
 *
 * @param {object} plan `planForSeed(seed, size)`
 * @param {{playerId?:string}} [options]
 */
export function plant(plan, options) {
  if (!plan) return { ok: false, reason: "no plan" };
  if (job) return { ok: false, reason: "already planting" };
  const key = keyOf(plan);
  if (planted[key]) return { ok: false, reason: "already planted" };

  const trees = treesInPlan(plan);
  if (!trees.length) {
    planted[key] = true;
    return { ok: false, reason: "no trees" };
  }

  job = {
    key,
    playerId: (options && options.playerId) || null,
    trees,
    index: 0,
    /* false : on plante les feuilles ; true : les troncs. */
    trunks: false,
    /* Ce que la forêt a réellement planté, et ce que le joueur lui a pris. */
    placed: 0,
    leftToPlayer: 0,
    blocks: 0,
    rects: 0,
    loader: chunks.createLoader(),
    stalls: 0,
  };
  schedule();
  return { ok: true, trees: trees.length };
}

function finish() {
  const current = job;
  job = null;
  if (!current) return;
  planted[current.key] = true;
  if (!current.playerId) return;
  hud.info(current.playerId, [
    text("Forest planted", hud.COLOURS.good),
    text(" · " + current.placed + " trees", hud.COLOURS.info),
    text(" · " + current.leftToPlayer + " skipped where you painted", hud.COLOURS.info),
    text(" · " + current.blocks + " blocks", hud.COLOURS.info),
  ]);
}

function step() {
  if (!job) return;
  const budget = Math.max(1, Math.round(Number((GEN.budget || {}).treesPerTick) || 20));
  job.loader.beginTick();

  let handled = 0;
  while (handled < budget && job.index < job.trees.length) {
    const tree = job.trees[job.index];
    const room = roomFor(job.loader, tree);
    if (room === "wait") break;
    if (room === "skip") {
      /* L'herbe du joueur est là : l'arbre passe son tour. (Compté une fois :
       * la passe des troncs écarte les mêmes arbres.) */
      if (!job.trunks) job.leftToPlayer++;
      job.index++;
      handled++;
      continue;
    }

    const rects = treeRects(tree, { only: job.trunks ? "trunk" : "leaves" });
    for (let i = 0; i < rects.length; i++) {
      job.blocks += placeRect(rects[i]);
      job.rects++;
    }
    if (!job.trunks) job.placed++;
    job.index++;
    handled++;
  }

  if (job.index >= job.trees.length) {
    if (job.trunks) {
      finish();
      return;
    }
    /* Toutes les feuilles sont posées : on repasse pour les troncs, sur la
     * même liste — les arbres écartés le sont une fois pour toutes. */
    job.trunks = true;
    job.index = 0;
    schedule();
    return;
  }

  if (handled === 0) {
    job.stalls++;
    if (job.stalls > MAX_STALL_TICKS) {
      const current = job;
      job = null;
      planted[current.key] = true;
      if (current.playerId) {
        hud.plainError(current.playerId, [
          text("The world refused to load the chunks of this zone — the forest was skipped.", hud.COLOURS.bad),
        ]);
      }
      return;
    }
  } else {
    job.stalls = 0;
  }
  schedule();
}

/** Remise à zéro (tests). */
export function reset() {
  job = null;
  for (const key in planted) delete planted[key];
}
