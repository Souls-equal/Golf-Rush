/* Reconstruire une map qui n'existe pas encore dans ce monde.
 *
 * Une map n'est pas ses blocs : c'est un **seed**, une **taille** et des
 * **trous**. Le terrain se refait donc à partir du seed (`src/core/gen.js`),
 * l'herbe des trous à partir du seed et des positions marquées
 * (`src/game/marks.js`), la forêt par-dessus (`src/game/forest.js`). C'est ce
 * qui permet de jouer la map d'un joueur arrivé d'un autre serveur, ou de
 * rejouer sa propre map après un redémarrage du monde.
 *
 * Trois étapes, dans cet ordre, et jamais deux à la fois :
 *
 *   1. le SOL     — `generator.start(...)` sans téléportation (la partie
 *                   emmènera le joueur à son départ, pas au milieu de la zone) ;
 *   2. l'HERBE    — les opérations de chaque trou, telles que le joueur les
 *                   avait posées (tablier, chemin, anneau, green, marques) ;
 *   3. la FORÊT   — `forest.refresh`, qui contourne l'herbe fraîche.
 *
 * Le tout est mis en attente : `ensure(map, { onDone })` rappelle `onDone` quand
 * la map est prête à être jouée, quel que soit le nombre de ticks que ça prend.
 * Une reconstruction n'a lieu qu'une fois par monde : `zones` retient ce qui
 * existe déjà (voir `src/game/zones.js`).
 *
 * Les arbres ne sont pas forcément identiques à ceux de la session d'origine —
 * c'est sans importance : ils poussent autour de l'herbe, comme la première
 * fois, mais le nombre de places prises par le parcours peut varier de quelques
 * arbres. Le terrain, lui, est au bloc près.
 */

import { GEN } from "../config.js";
import { planForSeed } from "../core/gen.js";
import { afterTicks } from "../utils/scheduler.js";
import { text } from "../utils/text.js";
import * as forest from "./forest.js";
import * as generator from "./generator.js";
import * as hud from "./hud.js";
import * as marks from "./marks.js";
import * as paint from "./paint.js";
import * as store from "./store.js";
import * as zones from "./zones.js";

const MAX_STALLS = 400;

/* Les demandes en attente, dans l'ordre : on ne reconstruit qu'une map à la
 * fois (deux générations concurrentes casseraient le sol). */
let waiters = [];

/**
 * Ce qui manque pour jouer cette map, ou `null` si tout est là.
 *
 * Le sol se cherche à l'EMPLACEMENT que le lobby a retenu (voir
 * `store.courseSpot`), pas au seed : la même map posée dans deux lobbies est
 * deux terrains. Et quand la mémoire du monde ne sait rien — elle est vide au
 * démarrage — on va voir les blocs sur place : les collines d'un lobby d'hier
 * sont toujours là, inutile de les refaire.
 *
 * @returns {"ground"|"grass"|"wait"|null} « ground » = le terrain n'existe pas
 *   ici ; « grass » = le terrain est là mais les tabliers sont à repeindre ;
 *   « wait » = le chunk du sol est en cours de chargement, il faut repasser.
 */
export function missing(course) {
  if (!course) return null;
  const seed = Number(course.seed);
  const size = Number(course.size);
  /* Pas une zone (map écrite à la main dans `config.js`) : rien à refaire, son
   * terrain est celui du monde. */
  if (!(seed >= 1) || !(size >= 1)) return null;
  const spot = store.courseSpot(course);
  if (!spot) return "ground";
  if (!zones.hasGround(spot)) {
    const found = zones.groundAt(seed, spot, size);
    if (found === "unknown") return "wait";
    if (found !== "yes") return "ground";
    zones.markGround(spot);
  }
  /* Le sol est là, mais le parcours se calcule encore (le bouton Play étale ses
   * tracés sur plusieurs ticks) : l'herbe attend. Peindre maintenant, ce serait
   * peindre une map sans trous — et la marquer habillée pour de bon. */
  if (zones.hasPendingLayout(course)) return "wait";
  if (!zones.isDressed(course)) return "grass";
  return null;
}

export function isRunning() {
  return waiters.length > 0;
}

/**
 * Abandonner tout ce qui attend cette map : elle s'en va (le tracé du bouton
 * Play n'a rien donné), inutile de laisser une demande la construire.
 *
 * @param {object} course
 * @returns {boolean} vrai si une attente a été retirée
 */
export function cancel(course) {
  const before = waiters.length;
  waiters = waiters.filter(function (entry) {
    return entry.course !== course;
  });
  return waiters.length !== before;
}

/**
 * S'assurer que la map est jouable, puis appeler `onDone`.
 *
 * @param {object} course
 * @param {{playerId?:string, onDone?:Function}} [options]
 * @returns {{ok:boolean, rebuilt:boolean}}
 */
export function ensure(course, options) {
  const done = (options && typeof options.onDone === "function" ? options.onDone : null) || function () {};
  const playerId = (options && options.playerId) || null;
  /* Une map d'avant les emplacements : on note le sien dès la première partie,
   * pour que le lobby s'en souvienne au redémarrage. */
  if (course && !Array.isArray(course.spot)) {
    const spot = store.courseSpot(course);
    if (spot) store.rememberSpot(course, spot);
  }
  const what = missing(course);
  if (!what) {
    done();
    return { ok: true, rebuilt: false };
  }

  waiters.push({ course, playerId, done, stalls: 0 });
  /* Une seule ligne, tout de suite au clic : c'est long (une map de 256 × 256
   * se taille en une dizaine de secondes), et le joueur doit voir que ça
   * travaille. `generator.start` ne la répète pas pour une reconstruction. */
  hud.overShop(playerId, text(labelFor(course) + "…", hud.COLOURS.info));
  afterTicks(step, 1);
  return { ok: true, rebuilt: true };
}

/**
 * Ce que le joueur lit pendant qu'on refait sa map. Le strict nécessaire : sur
 * une map du bouton Play, ce qui se passe (un terrain de 256 × 256 se taille),
 * pas le nom d'un brouillon.
 */
function labelFor(course) {
  const size = Math.round(Number(course && course.size) || Number(GEN.size) || 128);
  if (course && course.kind === "generated") return "Generating a " + size + "×" + size + " map";
  return "Rebuilding " + (course ? course.name : "the map");
}

function next() {
  waiters.shift();
  afterTicks(step, 1);
}

function step() {
  if (!waiters.length) return;
  const current = waiters[0];
  const course = current.course;

  const what = missing(course);
  if (!what) {
    waiters.shift();
    try {
      current.done();
    } catch (_) {}
    if (waiters.length) afterTicks(step, 1);
    return;
  }

  /* Le sol est là mais son chunk n'est pas encore chargé : on a demandé, on
   * repasse. Ce n'est pas un échec, ça ne compte pas comme un blocage. */
  if (what === "wait") {
    afterTicks(step, 2);
    return;
  }

  /* Un autre travail écrit déjà dans le monde : on repasse. */
  if (generator.isRunning() || paint.isRunning()) {
    afterTicks(step, 2);
    return;
  }

  if (what === "ground") {
    current.dress = null;
    const started = generator.start(current.playerId, {
      seed: course.seed,
      size: course.size,
      course: course,
      /* L'emplacement du lobby : c'est là que la zone se reconstruit, et c'est
       * ce que ses trous attendent. */
      spot: store.courseSpot(course),
      teleport: false,
      label: labelFor(course),
      onCourse: function () {
        afterTicks(step, 1);
      },
    });
    if (started.ok) return;
  } else {
    /* L'herbe se prépare **un trou par tick** : les opérations d'un trou d'une
     * map de 256 (son tracé, son green, ses bunkers) coûtent plusieurs
     * millisecondes, et trois trous d'un coup dans le même tick, c'est le
     * « World code tick: internalError: Interrupted » qui guette. */
    const progress = dress(course, current.playerId, current);
    if (progress === "queued" || paint.isRunning()) return;
    afterTicks(step, 1);
    return;
  }

  /* Rien n'a pu démarrer : on laisse passer quelques ticks, et on abandonne si
   * le monde refuse obstinément. */
  current.stalls++;
  if (current.stalls > MAX_STALLS) {
    hud.shopError(current.playerId, [
      text("\"" + course.name + "\" could not be rebuilt in this world — the ground never loaded.", hud.COLOURS.bad),
    ]);
    next();
    return;
  }
  afterTicks(step, 4);
}

/**
 * Peindre l'herbe de tous les trous de la map, puis laisser la forêt se
 * replanter. Les marques reviennent en dernier, comme quand le joueur les a
 * posées.
 */
function dress(course, playerId, current) {
  const seed = Number(course.seed);
  const size = Number(course.size) || Number(GEN.size) || 128;
  const generated = course.kind === "generated";
  const holes = Array.isArray(course.holes) ? course.holes : [];
  const plan = generated ? planForSeed(seed, size, store.courseSpot(course)) : null;

  let state = current && current.dress;
  if (!state) {
    state = { index: 0, ops: [], markers: [], holes: holes, plan: plan };
    if (current) current.dress = state;
  }

  /* Un trou par appel : l'appelant repasse au tick suivant. */
  if (state.index < state.holes.length) {
    const hole = state.holes[state.index];
    state.index++;
    if (!hole || !hole.tee || !hole.hole) return "hole";
    const list = marks.holeOperations(seed, hole.tee, hole.hole, course.mode, {
      size: size,
      generated: generated,
      plan: plan,
      /* Tous les trous : le tracé d'une route dépend de ceux d'avant, et c'est
       * ce qui empêche deux routes de se croiser (voir `core/gen.js`). */
      holes: holes,
    });
    for (let j = 0; j < list.length; j++) {
      /* Les marques (le bloc de départ, le trou) passent à la TOUTE fin : le
       * tablier d'un trou peut mordre sur le green du précédent, et il ne doit
       * pas repeindre sa marque. */
      if (list[j].kind === "marker") state.markers.push(list[j]);
      else state.ops.push(list[j]);
    }
    return "hole";
  }

  if (current) current.dress = null;
  if (!state.ops.length) {
    /* Aucun trou à peindre : la map est prête telle quelle. */
    zones.markDressed(course);
    return "empty";
  }

  const ops = state.ops.concat(state.markers);
  /* Les colonnes tondues de la map : celles qu'on vient de peindre. Les
   * recalculer (`marks.mowedColumns`) coûterait le même prix que de les
   * peindre — autant les prendre au passage. */
  const mowed = mowedFromOps(ops);
  paint.enqueue(ops, {
    playerId: playerId,
    label: "Rebuild",
    /* Des trous déjà connus : pas de compte de blocs dans le message. */
    quiet: true,
    then: function () {
      zones.markDressed(course);
      forest.refresh(plan || planForSeed(seed, size, store.courseSpot(course)), {
        playerId: playerId,
        plant: true,
        mowed: mowed,
      });
      afterTicks(step, 1);
    },
  });
  return "queued";
}

/** Les colonnes tondues d'une liste d'opérations : celles peintes en fairway. */
function mowedFromOps(ops) {
  const cells = new Set();
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (!op || op.kind !== "cells" || op.block !== GEN.blocks.fairway) continue;
    for (let j = 0; j < op.cells.length; j++) cells.add(op.cells[j][0] + ":" + op.cells[j][1]);
  }
  return cells;
}

/** Remise à zéro (tests). */
export function reset() {
  waiters = [];
}
