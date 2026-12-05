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
 *   3. **relire chaque colonne de la zone** pour être sûr que le sol est
 *      complet : une colonne vide est reposée, avec ses huit voisines. Rien ne
 *      doit manquer, sinon le joueur tombe à travers sa map ;
 *   4. enregistrer la zone comme map et y téléporter le joueur, qui marque
 *      ensuite son départ et son trou (voir `src/game/paint.js`).
 *
 * Une zone n'a NI départ NI trou NI arbre au moment où elle sort de terre :
 * c'est une map nue de collines, et c'est le joueur qui décide où elle commence
 * et où elle finit. La forêt du rough se plante après, quand son herbe est
 * posée (`src/game/forest.js`).
 *
 * Une seule génération à la fois : deux `setBlockRect` concurrents sur la même
 * zone, et c'est le sol qui part en morceaux.
 */

import { GEN } from "../config.js";
import { cellAt, createStream, heightAt, normalizeSeed, planForSeed } from "../core/gen.js";
import { clamp } from "../utils/math.js";
import { afterTicks } from "../utils/scheduler.js";
import { text } from "../utils/text.js";
import * as chunks from "./chunks.js";
import * as course from "./course.js";
import * as hud from "./hud.js";
import * as store from "./store.js";
import * as zones from "./zones.js";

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

export function isRunning() {
  return !!job;
}

/**
 * Démarre une génération.
 *
 * @param {string} playerId le joueur qui la lance (téléporté à la fin)
 * @param {{size?:number, seed?:number, course?:object, teleport?:boolean,
 *   label?:string, onCourse?:Function}} [options] le seed est obligatoire pour
 *   retrouver un terrain : c'est lui, et lui seul, qui décide de tout.
 *   `course` = la map à réutiliser (reconstruction, voir `rebuild.js`) ;
 *   `teleport:false` = ne pas déplacer le joueur (c'est la partie qui le fera) ;
 *   `spot` = l'endroit où poser la zone (l'emplacement retenu par le lobby) ;
 *   `label` = le début du message (« Rebuilding Sunset Links »).
 * @returns {{ok:boolean, reason?:string, plan?:object}}
 */
export function start(playerId, options) {
  if (job) {
    return { ok: false, reason: "Another zone is being built — try again in a moment." };
  }

  const size = clamp(Math.round(Number(options && options.size) || GEN.size), GEN.minSize, GEN.maxSize);
  /* TOUT vient du seed : le seed seul décide de l'endroit et du relief. Deux
   * générations du même seed donnent le même monde, bloc pour bloc — pas de
   * `Math.random` nulle part dans la génération. */
  const seed = normalizeSeed(options && options.seed);
  /* L'emplacement vient du lobby quand il le connaît (voir `store.courseSpot`) :
   * une map retrouvée se reconstruit là où ce lobby l'avait posée, pas
   * ailleurs. Sinon, le seed décide seul. */
  const plan = planForSeed(seed, size, options && options.spot);
  const spot = plan.centre;

  job = {
    playerId,
    /* Appelé quand la map existe : `actions.generateZone` s'en sert pour
     * sélectionner la nouvelle zone dans le brouillon du joueur. */
    onCourse: options && typeof options.onCourse === "function" ? options.onCourse : null,
    /* Une reconstruction réutilise la map existante : surtout pas de nouvelle
     * map « Procedural Zone 7 » pour un terrain qu'on refait. */
    course: (options && options.course) || null,
    teleport: !(options && options.teleport === false),
    label: (options && options.label) || "",
    seed,
    plan,
    stream: createStream(plan),
    queue: [],
    rects: 0,
    blocks: 0,
    /* Un chunk n'est chargé qu'autour d'un joueur : sans ces appels, les
     * `setBlockRect` d'une zone à 60 000 blocs ne feraient RIEN, sans erreur. */
    loader: chunks.createLoader(),
    warm: warmPoints(plan),
    stalls: 0,
    finishWaits: 0,
    /* Contrôle de complétude : une passe sur une colonne sur quatre, puis une
     * passe sur TOUTES les colonnes. */
    verify: { x: plan.minX, z: plan.minZ, stride: 2 },
    verifyDone: false,
    verifyReads: 0,
    verifyRepaired: 0,
    verifyWaits: 0,
  };
  zoneCounter++;

  const rebuilding = !!job.course;
  /* Une seule ligne : ce qui se passe, et le seed pour s'y retrouver. Une
   * reconstruction l'a déjà annoncée au clic (`rebuild.ensure`) : on ne la
   * répète pas. */
  if (!rebuilding) {
    hud.overShop(playerId, text("Generating a " + size + "×" + size + " zone · seed " + seed + "…", hud.COLOURS.info));
  }
  schedule();
  return { ok: true, plan };
}

function schedule() {
  afterTicks(step, 1);
}

/* ------------------------------------------------------------------ *
 * Le sol est-il complet ?
 * ------------------------------------------------------------------ */

/* Les huit voisines d'une colonne : dès qu'un trou est trouvé, on vérifie
 * aussi son entourage dans le même tick. */
const NEIGHBOURS = [
  [-1, -1],
  [0, -1],
  [1, -1],
  [-1, 0],
  [1, 0],
  [-1, 1],
  [0, 1],
  [1, 1],
];

/* Trop de ticks passés à attendre des chunks qui ne viennent pas : on arrête
 * plutôt que de tourner en rond. */
const MAX_VERIFY_WAITS = 4000;

/**
 * Repose une colonne si elle est vide : le sol (`thick` couches de rough)
 * et sa végétation. Renvoie le nombre de blocs écrits (0 si la colonne était
 * déjà bonne, ou si son chunk n'est pas encore chargé).
 */
function repairColumn(current, x, z) {
  const plan = current.plan;
  /* La case dit TOUT : la hauteur du sol, sa matière (de l'herbe, ou le sable
   * d'un lit de lac) et le niveau de l'eau. Une colonne n'est pas réparée
   * « en rough » : elle est réparée dans ce qu'elle doit être. */
  const cell = cellAt(plan, x, z);
  const y = cell.y;
  if (!current.loader.ensure(x, y, z)) return 0;
  let block = null;
  try {
    block = api.getBlock(x, y, z);
  } catch (error) {
    report(error);
    return 0;
  }
  if (block === "Unloaded") return 0;
  const thick = Math.max(1, Math.round(Number(GEN.thick) || 1));
  let placed = 0;
  try {
    if (block !== cell.block) {
      if (typeof api.setBlockRect === "function") {
        api.setBlockRect([x, y - thick + 1, z], [x, y, z], cell.block);
        placed += thick;
      } else {
        for (let level = y - thick + 1; level <= y; level++) {
          api.setBlock(x, level, z, cell.block);
          placed++;
        }
      }
      if (cell.vegetation) {
        api.setBlock(x, y + 1, z, GEN.blocks.vegetation);
        placed++;
      }
    }
    /* L'eau du lac : elle manque aussi quand le sol, lui, est là. */
    if (cell.water > y) {
      const water = GEN.blocks.water || "Water";
      for (let level = y + 1; level <= cell.water; level++) {
        if (api.getBlock(x, level, z) === water) continue;
        api.setBlock(x, level, z, water);
        placed++;
      }
    }
  } catch (error) {
    report(error);
  }
  return placed;
}

/**
 * Une passe de contrôle : on relit la colonne de la case (`cellAt` : le sol,
 * ou le sable d'un lac) et, si elle est vide, on la repose avec ses huit
 * voisines **tout de suite**.
 *
 * `stride` 2 = une colonne sur quatre (le premier passage, rapide) ; `stride`
 * 1 = **toutes** les colonnes (le passage qui garantit la complétude).
 */
function verifyStep() {
  const current = job;
  if (!current) return;
  const plan = current.plan;
  const cursor = current.verify;
  const budget = Math.max(1, Number(GEN.budget && GEN.budget.verifyPerTick) || 900);
  let reads = 0;
  let repaired = 0;

  while (reads < budget) {
    if (cursor.z > plan.maxZ) {
      if (cursor.stride > 1) {
        /* Le premier passage n'a rien vu de mieux à faire que de tout relire :
         * on recommence colonne par colonne, c'est la garantie. */
        cursor.x = plan.minX;
        cursor.z = plan.minZ;
        cursor.stride = 1;
        continue;
      }
      current.verifyDone = true;
      break;
    }

    const x = cursor.x;
    const z = cursor.z;
    cursor.x += cursor.stride;
    if (cursor.x > plan.maxX) {
      cursor.x = plan.minX;
      cursor.z += cursor.stride;
    }

    const cell = cellAt(plan, x, z);
    const y = cell.y;
    /* Le chunk n'est pas là : on le demande et on continue, la passe suivante
     * (ou la passe complète) repassera sur cette colonne. */
    if (!current.loader.ensure(x, y, z)) {
      current.verifyWaits++;
      continue;
    }
    reads++;
    let block = null;
    try {
      block = api.getBlock(x, y, z);
    } catch (error) {
      report(error);
      continue;
    }
    /* Bon sol ET bonne eau : c'est la colonne attendue. */
    if (block === cell.block && (cell.water <= y || api.getBlock(x, cell.water, z) === (GEN.blocks.water || "Water"))) continue;
    if (block === "Unloaded") {
      current.verifyWaits++;
      continue;
    }

    /* Un trou : on le bouche, et on regarde ses voisines dans la foulée. */
    repaired += repairColumn(current, x, z);
    for (let i = 0; i < NEIGHBOURS.length; i++) {
      const nx = x + NEIGHBOURS[i][0];
      const nz = z + NEIGHBOURS[i][1];
      if (nx < plan.minX || nx > plan.maxX || nz < plan.minZ || nz > plan.maxZ) continue;
      repaired += repairColumn(current, nx, nz);
      reads++;
    }
  }

  current.verifyReads += reads;
  current.verifyRepaired += repaired;

  if (current.verifyWaits > MAX_VERIFY_WAITS) {
    abort("The world refused to load the chunks of this zone — the ground could not be checked, nobody was moved.");
  }
}

/**
 * Les points à « toucher » pour charger la zone : un par chunk, plus un au
 * niveau du relief le plus haut (le chunk vertical n'est pas le même si la
 * zone monte de plus de 32 blocs — rare, mais gratuit à couvrir).
 */
function warmPoints(plan) {
  const points = [];
  const low = plan.baseY + 1;
  /* Le point haut couvre le relief ET l'eau des lacs : le chunk vertical n'est
   * pas le même à huit blocs au-dessus du pied des collines. */
  const high = plan.baseY + Math.max(1, Number(plan.amplitude) || Number(GEN.hills.amplitude) || 1) + 2;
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
  hud.shopError(current.playerId, [text(message, hud.COLOURS.bad)]);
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

  /* 4. Le sol est-il complet ? On relit les colonnes de la zone et on repose
   *    ce qui manque avant de téléporter qui que ce soit. */
  if (job.stream.done && job.queue.length === 0) {
    if (!job.verifyDone) {
      verifyStep();
      if (!job.verifyDone) {
        schedule();
        return;
      }
    }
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

  /* La map est enregistrée VIDE : ni départ ni trou. Le joueur les marque.
   * Le seed (et la taille) sont enregistrés avec elle : c'est tout ce qu'il
   * faut pour retrouver ce terrain, et les marques s'en servent comme seed de
   * peinture. */
  const meta = {
    seed: current.seed,
    size: plan.size,
    /* La zone appartient à celui qui la génère. Elle naît SANS NOM : le bouton
     * de Create dit « Name the map » et c'est lui qui l'écrit. Elle se joue,
     * elle, dès son premier trou — par tout le monde (`store.canPlay`). */
    owner: store.ownerKey(current.playerId),
    published: false,
    /* Le parcours d'une zone neuve : une ligne droite de largeur normale. Le
     * joueur choisit ensuite (Create → Path mode), et le parcours entier est
     * retracé. */
    mode: "normal-line",
    /* L'emplacement retenu par le lobby : c'est lui qui se relit au
     * redémarrage (voir `store.courseSpot`). */
    spot: [plan.centre[0], plan.centre[1], plan.centre[2]],
  };
  let courseRef = current.course || null;
  if (!courseRef) {
    courseRef = store.addCourse("gen-" + zoneCounter, "Procedural Zone " + zoneCounter, meta);
    if (!courseRef) courseRef = store.addCourse("gen-" + zoneCounter + "-" + Date.now(), "Procedural Zone " + zoneCounter, meta);
  }
  /* Le sol de cette zone existe maintenant dans ce monde : c'est l'EMPLACEMENT
   * qu'on retient, pas le seed — deux lobbies posent la même map ailleurs, et
   * ce sont deux terrains (voir `src/game/zones.js`). */
  zones.markGround(plan.centre);
  if (courseRef && current.onCourse) {
    try {
      current.onCourse(courseRef);
    } catch (error) {
      report(error);
    }
  }

  /* Le strict nécessaire : pour une map TOUTE NEUVE, la map est prête et il
   * reste à marquer le départ. Une map reconstruite a déjà ses trous (et sa
   * manche va démarrer) : rien à dire. */
  if (!current.course) {
    const readyName = courseRef ? courseRef.name : current.label || "Zone";
    hud.overShop(
      current.playerId,
      text("Zone ready · " + readyName + (courseRef ? " · mark the tee, then the hole." : ""), hud.COLOURS.info),
    );
  }

  /* Le moteur peut refuser des blocs hors de sa hauteur maximale — et la plage
   * de Y demandée monte à 100 000. Mieux vaut un message clair qu'un joueur
   * qui tombe dans le vide. */
  const surfaceName = course.blockName(spawnX, spawnY, spawnZ);
  if (surfaceName === "Air" || surfaceName === null) {
    hud.shopError(current.playerId, [
      text(
        "The zone could not be built at y = " + spawnY + " (world height limit?). Nothing was saved, nobody was moved.",
        hud.COLOURS.bad,
      ),
    ]);
    return;
  }

  /* Téléporter seulement maintenant : pendant la construction, il n'y a pas de
   * sol, et un joueur à y = 60 000 n'a pas de raison de tomber dans le vide. */
  if (!current.teleport) return;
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
