/* Poser une zone procédurale dans le monde.
 *
 * Le plan est calculé à part (`src/core/gen.js`, pur et testé). Ici on ne fait
 * que trois choses, et dans cet ordre :
 *
 *   1. calculer le point de la zone À PARTIR DU SEED (`spotForSeed`) : très
 *      loin des parcours construits à la main (±100 000 en X/Z, Y entre 1 000
 *      et 100 000), et toujours le même pour un seed donné — deux zones ne se
 *      marchent dessus que si on le demande (même seed) ;
 *   2. poser les blocs par paquets (`setBlockRect`), quelques centaines par
 *      tick : une zone de 128 × 128 ne doit pas figer le serveur une seconde,
 *      et seulement dans des chunks CHARGÉS (sinon l'écriture est perdue) ;
 *   3. enregistrer la zone comme map et y téléporter le joueur, qui marque
 *      ensuite son départ et son trou (voir `src/game/paint.js`).
 *
 * Une zone n'a NI départ NI trou au moment où elle sort de terre : c'est une
 * map vide de collines, et c'est le joueur qui décide où elle commence et où
 * elle finit.
 *
 * Une seule génération à la fois : deux `setBlockRect` concurrents sur la même
 * zone, et c'est le sol qui part en morceaux.
 */

import { GEN } from "../config.js";
import { createStream, heightAt, normalizeSeed, planForSeed } from "../core/gen.js";
import { clamp } from "../utils/math.js";
import { afterTicks } from "../utils/scheduler.js";
import { text } from "../utils/text.js";
import * as chunks from "./chunks.js";
import * as course from "./course.js";
import * as hud from "./hud.js";
import * as store from "./store.js";

/* Une génération en cours, ou null. */
let job = null;
let zoneCounter = 0;
let lastError = "";

function report(error) {
  const message = error && error.message ? error.message : String(error);
  if (message === lastError) return;
  lastError = message;
  try {
    api.log("[Golf Rush] generator: " + message);
  } catch (_) {}
}

/** Une map déjà construite avec ce seed (donc le même terrain), ou null. */
function sameSeedCourse(seed) {
  const list = store.allCourses();
  for (let i = 0; i < list.length; i++) {
    if (list[i] && Number(list[i].seed) === Number(seed)) return list[i];
  }
  return null;
}

export function isRunning() {
  return !!job;
}

/**
 * Démarre une génération.
 * @param {string} playerId le joueur qui la lance (téléporté à la fin)
 * @param {{size?:number, seed?:number}} [options] le seed est obligatoire pour
 *   retrouver un terrain : c'est lui, et lui seul, qui décide de tout
 * @returns {{ok:boolean, reason?:string, plan?:object}}
 */
export function start(playerId, options) {
  if (job) {
    return { ok: false, reason: "a zone is already being generated (" + job.plan.size + "×" + job.plan.size + ")" };
  }

  const size = clamp(Math.round(Number(options && options.size) || GEN.size), GEN.minSize, GEN.maxSize);
  /* TOUT vient du seed : le seed seul décide de l'endroit et du relief. Deux
   * générations du même seed donnent le même monde, bloc pour bloc — pas de
   * `Math.random` nulle part dans la génération. */
  const seed = normalizeSeed(options && options.seed);
  const plan = planForSeed(seed, size);
  const spot = plan.centre;

  job = {
    playerId,
    /* Appelé quand la map existe : `actions.generateZone` s'en sert pour
     * sélectionner la nouvelle zone dans le brouillon du joueur. */
    onCourse: options && typeof options.onCourse === "function" ? options.onCourse : null,
    seed,
    plan,
    stream: createStream(plan),
    queue: [],
    rects: 0,
    blocks: 0,
    startedMs: Date.now(),
    /* Un chunk n'est chargé qu'autour d'un joueur : sans ces appels, les
     * `setBlockRect` d'une zone à 60 000 blocs ne feraient RIEN, sans erreur. */
    loader: chunks.createLoader(),
    warm: warmPoints(plan),
    stalls: 0,
    finishWaits: 0,
  };
  zoneCounter++;

  hud.info(playerId, [
    text("Generating a " + size + "×" + size + " zone · seed ", hud.COLOURS.info),
    text(String(seed), hud.COLOURS.stroke),
    text(" at ", hud.COLOURS.info),
    text("[" + spot.join(", ") + "]", hud.COLOURS.stroke),
    text(" — the ground is being laid, you will be teleported when it is done.", hud.COLOURS.info),
  ]);
  /* Le même seed = le même terrain : le dire, plutôt que laisser croire à une
   * nouvelle zone. */
  const twin = sameSeedCourse(seed);
  if (twin) {
    hud.info(playerId, [
      text("Seed " + seed + " is also ", hud.COLOURS.warn),
      text(twin.id, hud.COLOURS.stroke),
      text("'s terrain: same spot, same hills (that is what a seed is for).", hud.COLOURS.warn),
    ]);
  }
  schedule();
  return { ok: true, plan };
}

function schedule() {
  afterTicks(step, 1);
}

/**
 * Les points à « toucher » pour charger la zone : un par chunk, plus un au
 * niveau du relief le plus haut (le chunk vertical n'est pas le même si la
 * zone monte de plus de 32 blocs — rare, mais gratuit à couvrir).
 */
function warmPoints(plan) {
  const points = [];
  const low = plan.baseY + 1;
  const high = plan.baseY + Math.max(1, Number(GEN.hills.amplitude) || 1);
  for (let x = plan.minX; x <= plan.maxX + 32; x += 32) {
    for (let z = plan.minZ; z <= plan.maxZ + 32; z += 32) {
      points.push([x, low, z]);
      if (high !== low) points.push([x, high, z]);
    }
  }
  return points;
}

/** Trop de ticks sans poser un bloc : le moteur refuse de charger la zone. */
function abort(message) {
  const current = job;
  job = null;
  if (!current) return;
  hud.plainError(current.playerId, [text(message, hud.COLOURS.bad)]);
}

/** Pose un rectangle : `setBlockRect` si disponible, sinon case par case. */
function placeRect(rect) {
  try {
    if (typeof api.setBlockRect === "function") {
      api.setBlockRect(rect.p1, rect.p2, rect.block);
      return rect.cost;
    }
  } catch (error) {
    report(error);
  }
  /* Repli : certains mondes n'exposent pas `setBlockRect`. On pose alors les
   * blocs un par un — plus lent, mais le résultat est le même. */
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

const CHUNKS_PER_TICK = 8;
const MAX_STALL_TICKS = 400;

function step() {
  if (!job) return;
  const budget = GEN.budget || {};
  const rectsPerTick = Math.max(1, Number(budget.rectsPerTick) || 60);
  const blocksPerTick = Math.max(1, Number(budget.blocksPerTick) || 900);
  const buffer = Math.max(1, Number(budget.buffer) || 256);

  job.loader.beginTick();

  /* 1. Demander les chunks de la zone, quelques-uns par tick. Rien ne presse :
   *    poser un bloc dans un chunk non chargé le perdrait. */
  let warmed = 0;
  while (job.warm.length > 0 && warmed < CHUNKS_PER_TICK) {
    const point = job.warm[job.warm.length - 1];
    if (job.loader.ensure(point[0], point[1], point[2])) job.warm.pop();
    warmed++;
  }

  /* 2. Remplir la file de rectangles pré-calculés. */
  while (job.queue.length < buffer) {
    const rect = job.stream.next();
    if (!rect) break;
    job.queue.push(rect);
  }

  /* 3. Poser en respectant TROIS limites : les chunks chargés, le nombre
   *    d'appels, le nombre de blocs. On s'arrête au premier rect dont le chunk
   *    n'est pas prêt : l'ordre des lignes est conservé, la zone se remplit
   *    proprement du sud au nord. */
  let calls = 0;
  let placed = 0;
  while (job.queue.length > 0 && calls < rectsPerTick && placed < blocksPerTick) {
    const rect = job.queue[0];
    if (!job.loader.ensure(rect.p1[0], rect.p1[1], rect.p1[2])) break;
    job.queue.shift();
    const cost = placeRect(rect);
    placed += cost;
    job.blocks += cost;
    job.rects++;
    calls++;
  }

  if (placed === 0) {
    job.stalls++;
    if (job.stalls > MAX_STALL_TICKS) {
      abort("The world refused to load the chunks of this zone — nothing was built, nobody was moved.");
      return;
    }
  } else {
    job.stalls = 0;
  }

  if (job.stream.done && job.queue.length === 0) {
    finish();
    return;
  }
  schedule();
}

function finish() {
  const current = job;
  if (!current) return;

  const plan = current.plan;
  /* Le joueur arrive au milieu de sa zone, sur la colline centrale. */
  const spawnX = plan.centre[0];
  const spawnZ = plan.centre[2];
  const spawnY = heightAt(plan, spawnX, spawnZ);
  const spawn = [spawnX + 0.5, spawnY + 1.05, spawnZ + 0.5];

  /* Le chunk du milieu doit être chargé AVANT de vérifier le bloc et de
   * téléporter : sinon on lirait « Unloaded » et le joueur arriverait dans une
   * zone pas encore là. */
  if (!chunks.isLoaded(spawn[0], spawnY, spawn[2])) {
    chunks.touch(spawn[0], spawnY, spawn[2]);
    current.finishWaits++;
    if (current.finishWaits > 100) {
      abort("The world refused to load the zone — nothing was saved, nobody was moved.");
      return;
    }
    afterTicks(function () {
      if (job === current) finish();
    }, 2);
    return;
  }

  job = null;

  const seconds = Math.max(0, (Date.now() - current.startedMs) / 1000);

  /* La map est enregistrée VIDE : ni départ ni trou. Le joueur les marque.
   * Le seed (et la taille) sont enregistrés avec elle : c'est tout ce qu'il
   * faut pour retrouver ce terrain, et les marques s'en servent comme seed de
   * peinture. */
  const meta = { seed: current.seed, size: plan.size };
  let courseRef = store.addCourse("gen-" + zoneCounter, "Procedural Zone " + zoneCounter, meta);
  if (!courseRef) courseRef = store.addCourse("gen-" + zoneCounter + "-" + Date.now(), "Procedural Zone " + zoneCounter, meta);
  if (courseRef && current.onCourse) {
    try {
      current.onCourse(courseRef);
    } catch (error) {
      report(error);
    }
  }

  hud.info(current.playerId, [
    text("Zone ready in " + seconds.toFixed(1) + " s", hud.COLOURS.good),
    text(" · seed " + current.seed, hud.COLOURS.good),
    text(" · " + current.rects + " rects · " + current.blocks + " blocks", hud.COLOURS.info),
    text(" · you are at [" + [spawnX, spawnY + 1, spawnZ].join(", ") + "]", hud.COLOURS.stroke),
  ]);
  if (courseRef) {
    hud.info(current.playerId, [
      text("Map ", hud.COLOURS.info),
      text(courseRef.id, hud.COLOURS.stroke),
      text(" created with no hole yet · walk to the spot you want to start from, then ", hud.COLOURS.info),
      text("Create → Mark the tee", hud.COLOURS.stroke),
      text(" (Block of Gold + grass apron), then ", hud.COLOURS.info),
      text("Mark the hole", hud.COLOURS.stroke),
      text(" (Finish Block + green) and ", hud.COLOURS.info),
      text("Add the hole", hud.COLOURS.stroke),
      text(".", hud.COLOURS.info),
    ]);
  }

  /* Le moteur peut refuser des blocs hors de sa hauteur maximale — et la plage
   * de Y demandée monte à 100 000. Mieux vaut un message clair qu'un joueur
   * qui tombe dans le vide. */
  const surfaceName = course.blockName(spawnX, spawnY, spawnZ);
  if (surfaceName === "Air" || surfaceName === null) {
    hud.plainError(current.playerId, [
      text(
        "The zone could not be built at y = " + spawnY + " (world height limit?). Nothing was saved, nobody was moved.",
        hud.COLOURS.bad,
      ),
    ]);
    return;
  }

  /* Téléporter seulement maintenant : pendant la construction, il n'y a pas de
   * sol, et un joueur à y = 60 000 n'a pas de raison de tomber dans le vide. */
  let stillThere = true;
  try {
    if (typeof api.playerIsInGame === "function") stillThere = api.playerIsInGame(current.playerId);
  } catch (_) {}
  if (!stillThere) return;

  try {
    api.setPosition(current.playerId, spawn[0], spawn[1], spawn[2]);
    hud.sound(current.playerId, "cloth2", 0.6, 1.2);
  } catch (error) {
    report(error);
  }
}

/** Remise à zéro (tests). */
export function reset() {
  job = null;
  zoneCounter = 0;
  lastError = "";
}

/** Où en est la génération en cours (diagnostic) : `null` s'il n'y en a pas. */
export function progress() {
  if (!job) return null;
  return {
    size: job.plan.size,
    rects: job.rects,
    blocks: job.blocks,
    waiting: job.warm.length + job.loader.pending(),
  };
}
