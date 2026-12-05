/* Peindre la surface : les marques du parcours.
 *
 * Un joueur marque son départ et son trou sur une zone déjà construite. Ces
 * marques ne touchent JAMAIS au relief : on lit le bloc de surface de chaque
 * colonne et on l'échange. Rien n'est ajouté, rien n'est creusé, rien n'est
 * rehaussé — c'est la règle, et elle vaut pour toutes les maps.
 *
 *   Mark the tee   → un `Block of Gold` sous le joueur, puis un tablier
 *                    d'herbe normale de forme organique autour ;
 *   Mark the hole  → un `Finish Block`, un grand tablier d'herbe normale, et
 *                    dedans un green plus petit en herbe de jungle ;
 *   les deux      → une bande qui relie le départ au green (ligne, slalom ou
 *                    tourbillon, selon le mode de la map) : c'est le parcours.
 *
 * Une opération `plants` fait le contraire d'une peinture de surface : elle
 * remet la végétation AU-DESSUS du sol. C'est ce qu'il faut pour effacer un
 * ancien parcours — la colonne redevient du rough, puis l'herbe repousse
 * dessus.
 *
 * Comme pour la génération, tout est découpé en paquets : `paintPerTick`
 * COLONNES par tick (`GEN.budget`), et une colonne n'est peinte que si son
 * chunk est chargé — sinon l'écriture serait perdue sans erreur.
 */

import { GEN } from "../config.js";
import { discCells } from "../core/gen.js";
import { afterTicks } from "../utils/scheduler.js";
import { text } from "../utils/text.js";
import * as chunks from "./chunks.js";
import * as hud from "./hud.js";

/* La végétation du rough n'est pas du terrain : elle est retirée au-dessus
 * d'une marque, sinon le bloc d'or ou le trou serait enterré. */
const PLANTS = [GEN.blocks.vegetation];

/* Tout ce qui pousse au-dessus du sol — végétation, troncs, feuilles — est
 * ignoré quand on cherche la surface : une colonne se peint sur la TERRE,
 * jamais sur le haut d'un arbre (la forêt du rough arrive après les marques,
 * mais on peut re-marquer un trou une fois qu'elle a poussé). */
const GROWTH = PLANTS.slice();
for (let i = 0; i < GEN.trees.species.length; i++) {
  GROWTH.push(GEN.trees.species[i].log, GEN.trees.species[i].leaves);
}
const UNPAINTABLE = ["Air", "Unloaded", "Water", "Flowing Water", "Lava", "Flowing Lava"];
const MAX_STALL_TICKS = 300;

let job = null;

function report(error) {
  try {
    api.log("[Golf Rush] paint: " + (error && error.message ? error.message : error));
  } catch (_) {}
}

export function isRunning() {
  return !!job;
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

/**
 * Le bloc de surface d'une colonne : le premier bloc solide sous le ciel,
 * en ignorant la végétation (elle sera retirée).
 *
 * @returns {{ready:boolean, y?:number|null}}
 */
function surfaceAt(x, z, centreY, span) {
  /* La portée vient de l'opération (voir `marks.js:spanFor`) : sur un terrain
   * de 256 blocs, les collines montent de huit blocs, pas de quatre. */
  const reach = Math.max(1, Number(span) || Number(GEN.hills.amplitude) || 1) + 3;
  const top = Math.round(centreY) + reach;
  const bottom = Math.round(centreY) - 8;
  for (let y = top; y >= bottom; y--) {
    const name = blockAt(x, y, z);
    if (name === "Unloaded" || name === null) return { ready: false };
    if (name === "Air") continue;
    if (GROWTH.indexOf(name) >= 0) continue;
    if (UNPAINTABLE.indexOf(name) >= 0) return { ready: true, y: null };
    return { ready: true, y };
  }
  return { ready: true, y: null };
}

/** Peint une colonne (surface lue, végétation au-dessus retirée). */
function paintCell(x, z, centreY, block, span) {
  const found = surfaceAt(x, z, centreY, span);
  if (!found.ready) return "retry";
  if (found.y === undefined || found.y === null) return "skip";
  /* La plante au-dessus de la surface est retirée : le bloc doit se voir. */
  for (let y = found.y + 1; y <= found.y + 3; y++) {
    const name = blockAt(x, y, z);
    if (name === "Unloaded") return "retry";
    if (PLANTS.indexOf(name) < 0) break;
    setBlock(x, y, z, "Air");
  }
  setBlock(x, found.y, z, block);
  return "painted";
}

/** Remet la végétation au-dessus du sol d'une colonne (effacement d'un chemin). */
function plantCell(x, z, centreY, block, span) {
  const found = surfaceAt(x, z, centreY, span);
  if (!found.ready) return "retry";
  if (found.y === undefined || found.y === null) return "skip";
  const above = blockAt(x, found.y + 1, z);
  if (above === "Unloaded" || above === null) return "retry";
  /* Quelque chose occupe déjà la place (un tronc, une marque) : on n'y touche
   * pas. */
  if (above !== "Air") return "skip";
  setBlock(x, found.y + 1, z, block);
  return "painted";
}

/**
 * Un bunker : du sable au ras du sol, sans un bloc de vide entre le sable et
 * l'herbe (ni trou, ni poche d'air). La case du dessus est vidée pour que le
 * sable affleure.
 *
 * Une colonne déjà en sable est laissée telle quelle (deuxième passe) : un
 * bunker ne se creuse pas deux fois.
 */
function digCell(x, z, centreY, block, span, level) {
  /* La hauteur du sable vient du plan (`cell[2]`), pas de la surface du moment :
   * si on la relisait à chaque case, la case creusée juste avant abaisserait la
   * surface de sa voisine, qui se creuserait à son tour — deux crans au lieu
   * d'un, et un trou d'air entre le sable et l'herbe. */
  const height = Number(level);
  if (Number.isFinite(height)) {
    /* Case déjà en sable (seconde passe) : on la laisse telle quelle. */
    if (blockAt(x, height, z) === block) return "skip";
    if (!setBlock(x, height, z, block)) return "retry";
    setBlock(x, height + 1, z, "Air");
    return "painted";
  }
  const found = surfaceAt(x, z, centreY, span);
  if (!found.ready) return "retry";
  if (found.y === undefined || found.y === null) return "skip";
  const current = blockAt(x, found.y, z);
  if (current === "Unloaded" || current === null) return "retry";
  if (current === block) return "skip";
  setBlock(x, found.y, z, "Air");
  if (!setBlock(x, found.y - 1, z, block)) return "retry";
  setBlock(x, found.y + 1, z, "Air");
  return "painted";
}

function normalize(operations) {
  const list = [];
  for (let i = 0; i < operations.length; i++) {
    const op = operations[i];
    if (op.kind === "disc") {
      list.push({
        kind: "disc",
        cells: discCells(op.x, op.z, op.radius, op.wobble, op.seed),
        retry: [],
        index: 0,
        block: op.block,
        centreY: op.centreY,
        span: op.span,
      });
    } else if (op.kind === "cells") {
      /* Une bande déjà calculée (le chemin du départ au green). */
      list.push({
        kind: "disc",
        cells: Array.isArray(op.cells) ? op.cells : [],
        retry: [],
        index: 0,
        block: op.block,
        centreY: op.centreY,
        span: op.span,
      });
    } else if (op.kind === "bunker") {
      /* Du sable au ras du sol, à la hauteur portée par la case (voir
       * `digCell`) : la case du dessus est vidée, jamais celle du voisin. */
      list.push({
        kind: "dig",
        cells: Array.isArray(op.cells) ? op.cells : [],
        retry: [],
        index: 0,
        block: op.block,
        centreY: op.centreY,
        span: op.span,
      });
    } else if (op.kind === "plants") {
      /* La végétation au-dessus d'une bande : effacer un ancien parcours. */
      list.push({
        kind: "disc",
        plants: true,
        cells: Array.isArray(op.cells) ? op.cells : [],
        retry: [],
        index: 0,
        block: op.block,
        centreY: op.centreY,
        span: op.span,
      });
    } else if (op.kind === "marker") {
      list.push({ kind: "marker", x: Math.floor(op.x), y: Math.floor(op.y), z: Math.floor(op.z), block: op.block });
    }
  }
  return list;
}

/**
 * Ajoute une marque à peindre. Les opérations d'une même marque sont jouées
 * DANS L'ORDRE (un tablier d'abord, la marque ensuite, sinon elle serait
 * recouverte) et deux marques qui se suivent sont mises à la queue leu leu :
 * on peut marquer le départ puis le trou sans attendre.
 *
 * `options.then` est appelé **une fois, quand le dernier bloc de cette marque
 * est posé** : c'est ainsi que la forêt sait que l'herbe du parcours est
 * terminée (`src/game/forest.js`).
 *
 * Rien n'est annoncé à la fin : la marque était déjà confirmée au clic, et
 * compter les blocs peints n'apprend rien au joueur.
 *
 * @param {Array<object>} operations
 * @param {{playerId?:string, then?:Function}} [options]
 */
export function enqueue(operations, options) {
  if (!Array.isArray(operations) || !operations.length) return { ok: false, reason: "nothing to paint" };

  const playerId = (options && options.playerId) || null;
  /* Les marques (l'or du départ, le Finish Block) passent EN DERNIER : elles
   * signalent le trou, rien ne doit les recouvrir — ni le tablier d'un autre
   * trou, ni un bunker. C'est l'ordre de peinture qui le garantit. */
  const normalised = normalize(operations);
  const ops = [];
  for (let i = 0; i < normalised.length; i++) {
    if (normalised[i].kind !== "marker") ops.push(normalised[i]);
  }
  for (let i = 0; i < normalised.length; i++) {
    if (normalised[i].kind === "marker") ops.push(normalised[i]);
  }
  for (let i = 0; i < ops.length; i++) ops[i].playerId = playerId;
  const then = options && typeof options.then === "function" ? options.then : null;
  if (then) ops[ops.length - 1].then = then;

  if (!job) {
    job = {
      ops: [],
      index: 0,
      loader: chunks.createLoader(),
      stalls: 0,
    };
  }
  for (let i = 0; i < ops.length; i++) job.ops.push(ops[i]);
  schedule();
  return { ok: true };
}

function schedule() {
  afterTicks(step, 1);
}

function finish() {
  /* La marque était annoncée quand le joueur a cliqué : compter les blocs
   * peints ne lui apprend rien. */
  job = null;
}

/* Le dernier bloc d'une marque est posé : la marque existe. */
function done(op) {
  if (!op || typeof op.then !== "function") return;
  const then = op.then;
  op.then = null;
  try {
    then();
  } catch (error) {
    report(error);
  }
}

function step() {
  if (!job) return;
  const perTick = Math.max(1, Math.round(Number(GEN.budget && GEN.budget.paintPerTick) || 150));
  job.loader.beginTick();

  let painted = 0;
  while (job.index < job.ops.length && painted < perTick) {
    const op = job.ops[job.index];

    if (op.kind === "marker") {
      if (!job.loader.ensure(op.x, op.y, op.z)) break;
      for (let y = op.y + 1; y <= op.y + 3; y++) {
        const name = blockAt(op.x, y, op.z);
        if (PLANTS.indexOf(name) < 0) break;
        setBlock(op.x, y, op.z, "Air");
      }
      setBlock(op.x, op.y, op.z, op.block);
      painted++;
      job.index++;
      done(op);
      continue;
    }

    while (op.index < op.cells.length && painted < perTick) {
      const cell = op.cells[op.index];
      op.index++;
      if (!job.loader.ensure(cell[0], op.centreY, cell[1])) {
        /* Chunk pas encore chargé : la colonne repasse au tour suivant. */
        op.retry.push(cell);
        continue;
      }
      const result = op.plants
        ? plantCell(cell[0], cell[1], op.centreY, op.block, op.span)
        : op.kind === "dig"
          ? digCell(cell[0], cell[1], op.centreY, op.block, op.span, cell[2])
          : paintCell(cell[0], cell[1], op.centreY, op.block, op.span);
      if (result === "retry") op.retry.push(cell);
      else if (result === "painted") {
        painted++;
      }
    }

    if (op.index < op.cells.length) break;

    if (op.retry.length) {
      /* Une deuxième passe, au tick suivant. */
      op.cells = op.retry;
      op.retry = [];
      op.index = 0;
      break;
    }

    job.index++;
    done(op);
  }

  if (painted === 0) {
    job.stalls++;
    if (job.stalls > MAX_STALL_TICKS) {
      const who = {};
      for (let i = 0; i < job.ops.length; i++) {
        if (job.ops[i].playerId) who[job.ops[i].playerId] = true;
      }
      job = null;
      for (const id in who) {
        hud.shopError(id, [text("Could not load the chunks here — nothing was painted.", hud.COLOURS.bad)]);
      }
      return;
    }
  } else {
    job.stalls = 0;
  }

  if (job.index >= job.ops.length) {
    finish();
    return;
  }
  schedule();
}

/** Remise à zéro (tests). */
export function reset() {
  job = null;
}
