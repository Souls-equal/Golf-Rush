/* Les arbres du rough.
 *
 * Pas pendant la génération : la zone sort de terre nue, le joueur peint son
 * herbe (tablier du départ, chemin, anneau du trou, green), et **seulement
 * là** la forêt se plante. C'est `actions.markTee` / `actions.markHole` qui
 * donnent le signal, via le `then` de `paint.enqueue` : le dernier bloc du
 * dernier tablier posé.
 *
 * L'intérêt de l'ordre : à ce moment-là, une colonne peinte n'est plus du
 * rough (c'est du fairway tondu, du chemin, du green ou le bloc d'or), et
 * l'arbre qui tomberait dessus **passe son tour**.
 *
 * Et parce qu'une map se construit trou après trou, chaque nouvelle marque
 * relance un **rafraîchissement** :
 *
 *   1. RETIRER : les arbres déjà debout dont le tronc se retrouve dans l'herbe
 *      fraîche sont débités (seuls les blocs de CETTE essence sont retirés, on
 *      ne touche pas à ce que le joueur a posé) ;
 *   2. REPLACER : les arbres prévus qui manquent — parce qu'ils avaient été
 *      écartés, ou parce qu'une marque précédente les avait pris — poussent.
 *
 * `Mark the tee` ne fait que l'étape 1 (l'herbe n'est pas finie) ; `Mark the
 * hole` fait les deux. L'état « planté » est gardé par zone, donc une nouvelle
 * marque ne replante que ce qui change : quelques arbres, jamais 37 000 blocs.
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

/* La forêt de chaque zone, retenue en mémoire : les arbres prévus, et lesquels
 * sont debout (`1`) ou non (`0`). C'est ce qui permet de ne traiter que le
 * changement quand une marque arrive. */
const zones = {};

/* Le travail en cours, ou null. */
let job = null;
/* Les demandes arrivées pendant qu'un travail tourne : elles attendent leur
 * tour, dans l'ordre. Une file, pas un seul emplacement — deux joueurs qui
 * marquent en même temps ont chacun leur forêt à planter. */
let pending = [];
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

function stateFor(plan) {
  const key = keyOf(plan);
  if (!zones[key]) {
    const trees = treesInPlan(plan);
    zones[key] = { trees, planted: new Uint8Array(trees.length) };
  }
  return zones[key];
}

function blockAt(x, y, z) {
  try {
    return api.getBlock(Math.floor(x), Math.floor(y), Math.floor(z));
  } catch (_) {
    return null;
  }
}

function setBlock(x, y, z, name) {
  try {
    api.setBlock(Math.floor(x), Math.floor(y), Math.floor(z), name);
    return true;
  } catch (error) {
    report(error);
    return false;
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
 * Les quatre coins du houppier dans des chunks chargés ? Un arbre fait 5 blocs
 * de large : il peut chevaucher deux chunks en X comme en Z, et une écriture
 * (ou une lecture) hors chunk ne donnerait rien.
 */
function loaded(loader, tree) {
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
  return ready;
}

/**
 * La place est-elle libre pour cet arbre ?
 *
 * @returns {"ok"|"skip"|"wait"} « skip » quand le joueur a posé de l'herbe :
 *   ce n'est plus à la forêt de s'y mettre.
 */
function roomFor(loader, tree, mowed) {
  if (!loaded(loader, tree)) return "wait";
  const ground = blockAt(tree.x, tree.y, tree.z);
  if (ground === null || ground === "Unloaded") return "wait";
  if (ground !== GEN.blocks.rough) return "skip";
  /* Le rough et le fairway sont le MÊME bloc (de l'herbe sur toutes les faces,
   * sans terre) : une colonne tondue ne se reconnaît plus à son bloc. C'est la
   * liste du parcours qui le dit — `marks.mowedColumns`, passée par l'appelant.
   * Sans elle (un rafraîchissement sans map), tout le rough est plantable. */
  if (mowed && mowed.has(tree.x + ":" + tree.z)) return "skip";
  return "ok";
}

/**
 * Débiter un arbre : chaque bloc de CETTE essence est remis à l'air. On relit
 * avant d'écrire, donc un houppier de voisin (autre essence) reste intact, et
 * l'herbe du joueur — qui n'est ni un tronc ni une feuille — ne craint rien.
 *
 * @returns {number} blocs retirés, ou -1 si les chunks ne sont pas prêts
 */
function stripTree(tree) {
  let removed = 0;
  const rects = treeRects(tree);
  for (let i = 0; i < rects.length; i++) {
    const rect = rects[i];
    for (let x = rect.p1[0]; x <= rect.p2[0]; x++) {
      for (let y = rect.p1[1]; y <= rect.p2[1]; y++) {
        for (let z = rect.p1[2]; z <= rect.p2[2]; z++) {
          if (blockAt(x, y, z) !== rect.block) continue;
          if (setBlock(x, y, z, "Air")) removed++;
        }
      }
    }
  }
  return removed;
}

function schedule() {
  afterTicks(step, 1);
}

/**
 * Mettre la forêt d'une zone en accord avec son herbe : retirer les arbres qui
 * se retrouvent sous une marque, puis replacer ceux qui manquent.
 *
 * @param {object} plan `planForSeed(seed, size)`
 * @param {{playerId?:string, plant?:boolean, mowed?:Set<string>}} [options]
 *   `plant:false` = retirer seulement (le joueur n'a pas fini de peindre son
 *   herbe) ; `mowed` = les colonnes tondues de la map
 *   (`marks.mowedColumns`), où aucun arbre ne pousse.
 */
export function refresh(plan, options) {
  if (!plan) return { ok: false, reason: "no plan" };
  const request = {
    plan,
    playerId: (options && options.playerId) || null,
    plant: !(options && options.plant === false),
    mowed: (options && options.mowed) || null,
  };
  if (job) {
    /* Une marque arrive pendant qu'une autre pousse : on ne perd pas la
     * demande, on la met à la queue (une seule fois par zone et par genre de
     * travail). */
    const key = keyOf(request.plan);
    const already = pending.some((entry) => keyOf(entry.plan) === key && entry.plant === request.plant);
    if (!already) pending.push(request);
    return { ok: true, queued: true };
  }
  start(request);
  return { ok: true };
}

/** Compatibilité : planter, c'est rafraîchir en plantant. */
export function plant(plan, options) {
  return refresh(plan, Object.assign({}, options, { plant: true }));
}

function start(request) {
  const zone = stateFor(request.plan);
  job = {
    key: keyOf(request.plan),
    playerId: request.playerId,
    trees: zone.trees,
    planted: zone.planted,
    plant: request.plant,
    mowed: request.mowed,
    /* clear → (leaves → trunks si `plant`) → done */
    phase: "clear",
    index: 0,
    cleared: 0,
    added: 0,
    keptClear: 0,
    stalls: 0,
    loader: chunks.createLoader(),
  };
  schedule();
}

function finish() {
  /* Les arbres sont du décor : on ne dit pas au joueur combien ont poussé. Un
   * log (jamais affiché) marque la fin du travail, pour les tests. */
  const current = job;
  job = null;
  if (current && (current.added || current.cleared)) {
    try {
      api.log("[Golf Rush] forest: " + (current.added || 0) + " planted, " + (current.cleared || 0) + " cleared");
    } catch (_) {}
  }
  if (pending.length) start(pending.shift());
}

function giveUp() {
  const current = job;
  job = null;
  if (current && current.playerId) {
    hud.shopError(current.playerId, [
      text("Could not load the chunks here — no trees were planted.", hud.COLOURS.bad),
    ]);
  }
  if (pending.length) start(pending.shift());
}

function step() {
  if (!job) return;
  const budget = Math.max(1, Math.round(Number((GEN.budget || {}).treesPerTick) || 20));
  job.loader.beginTick();

  let handled = 0;
  while (handled < budget) {
    if (job.index >= job.trees.length) {
      if (job.phase === "clear") {
        job.index = 0;
        if (!job.plant) {
          finish();
          return;
        }
        job.phase = "leaves";
        continue;
      }
      if (job.phase === "leaves") {
        job.index = 0;
        job.phase = "trunks";
        continue;
      }
      finish();
      return;
    }

    const tree = job.trees[job.index];
    const index = job.index;

    /* 1. On retire ce qui se retrouve sous une marque. */
    if (job.phase === "clear") {
      if (!job.planted[index]) {
        job.index++;
        continue;
      }
      const room = roomFor(job.loader, tree, job.mowed);
      if (room === "wait") break;
      if (room === "ok") {
        /* Toujours du rough : l'arbre reste où il est. */
        job.index++;
        continue;
      }
      const removed = stripTree(tree);
      if (removed > 0) {
        job.planted[index] = 0;
        job.cleared++;
      }
      job.index++;
      handled++;
      continue;
    }

    /* 2. On replace ce qui manque (feuilles d'abord, troncs ensuite). */
    const trunks = job.phase === "trunks";
    if (job.planted[index]) {
      /* Déjà debout : rien à refaire. */
      job.index++;
      continue;
    }
    const room = roomFor(job.loader, tree, job.mowed);
    if (room === "wait") break;
    if (room === "skip") {
      /* L'herbe du joueur est là : l'arbre passe son tour. (Compté une fois :
       * la passe des troncs écarte les mêmes arbres.) */
      if (!trunks) job.keptClear++;
      job.index++;
      continue;
    }

    const rects = treeRects(tree, { only: trunks ? "trunk" : "leaves" });
    for (let i = 0; i < rects.length; i++) {
      placeRect(rects[i]);
    }
    if (trunks) {
      job.planted[index] = 1;
      job.added++;
    }
    job.index++;
    handled++;
  }

  if (handled === 0) {
    job.stalls++;
    if (job.stalls > MAX_STALL_TICKS) {
      giveUp();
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
  pending = [];
  for (const key in zones) delete zones[key];
}
