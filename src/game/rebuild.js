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
  if (!zones.isDressed(course)) return "grass";
  return null;
}

export function isRunning() {
  return waiters.length > 0;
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
    const painted = dress(course, current.playerId);
    if (painted || paint.isRunning()) return;
    /* Rien à peindre : on repasse, la map est prête. */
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
function dress(course, playerId) {
  const seed = Number(course.seed);
  const size = Number(course.size) || Number(GEN.size) || 128;
  const generated = course.kind === "generated";
  const ops = [];
  /* Les marques (le bloc de départ, le trou) passent à la TOUTE fin : le
   * tablier d'un trou peut mordre sur le green du précédent, et il ne doit pas
   * repeindre sa marque. */
  const markers = [];
  const holes = Array.isArray(course.holes) ? course.holes : [];
  const plan = generated ? planForSeed(seed, size, store.courseSpot(course)) : null;
  for (let i = 0; i < holes.length; i++) {
    const hole = holes[i];
    if (!hole || !hole.tee || !hole.hole) continue;
    const list = marks.holeOperations(seed, hole.tee, hole.hole, course.mode, {
      size: size,
      generated: generated,
      plan: plan,
      /* Tous les trous : le tracé d'une route dépend de ceux d'avant, et c'est
       * ce qui empêche deux routes de se croiser (voir `core/gen.js`). */
      holes: holes,
    });
    for (let j = 0; j < list.length; j++) {
      if (list[j].kind === "marker") markers.push(list[j]);
      else ops.push(list[j]);
    }
  }
  for (let i = 0; i < markers.length; i++) ops.push(markers[i]);

  if (!ops.length) {
    /* Aucun trou à peindre : la map est prête telle quelle. */
    zones.markDressed(course);
    return false;
  }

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
        mowed: marks.mowedColumns(course, seed, plan),
      });
      afterTicks(step, 1);
    },
  });
  return true;
}

/** Remise à zéro (tests). */
export function reset() {
  waiters = [];
}
