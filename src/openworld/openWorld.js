/* Le Monde ouvert — un World Code À PART, à coller dans un monde à part.
 *
 * Un monde vide, ce code collé dedans, et les joueurs arrivent dans un
 * **complexe de golf** : une map de 1 000 × 1 000 blocs, entourée de montagnes,
 * remplie d'une centaine de parcours de toutes tailles — des greens avec un
 * trou, un drapeau et des bunkers, au milieu d'un paysage de collines, de lacs
 * et de forêts. **Plus on s'éloigne du milieu, plus les parcours sont grands.**
 *
 * Il n'y a **pas de départ** : on ne joue pas un parcours du tee au trou. On
 * pose sa balle de practice où on veut, on regarde le drapeau, et on joue.
 *
 * COMMENT IL EST CONSTRUIT
 *
 *   - Le terrain n'est PAS stocké : il est CALCULÉ (`terrain.js`). Une colonne
 *     ne dépend que de ses coordonnées et du seed (`OPEN.seed`), donc deux
 *     joueurs voient exactement le même monde, aujourd'hui comme demain, et
 *     rien n'est écrit dans la base du lobby.
 *   - Le monde est BORNÉ : un carré de 1 000 × 1 000 blocs, entouré d'une
 *     montagne infranchissable (`OPEN.world`). On ne le quitte pas.
 *   - Il est rempli de PARCOURS : une centaine de greens avec un trou, un
 *     drapeau et des bunkers, de toutes tailles — ~30 blocs de diamètre autour
 *     du spawn, ~100 au bord, 144 aux quatre coins. Plus on s'éloigne du
 *     milieu, plus ils sont grands (`courses.js`). Il n'y a **pas de départ** :
 *     on y joue avec la balle de practice, d'où l'on veut.
 *   - Il sort par CHUNKS de 32 × 32 colonnes, autour des joueurs, quelques
 *     centaines de blocs par tick : on voit le monde se construire devant soi
 *     sans jamais coûter une seconde de calcul d'un coup.
 *   - Un chunk n'est écrit QUE s'il est chargé (`api.getBlock` le demande, il
 *     arrive au tick suivant) : ailleurs, `setBlock` ne fait rien, en silence.
 *   - Le sol est une coquille de `OPEN.fill` blocs ; les blocs sont protégés
 *     (`onPlayerAttemptChangeBlock`) pour que personne ne perce le monde et ne
 *     tombe dans le vide.
 *
 * CE QUE LE JOUEUR EN VOIT
 *
 *   Le panneau de droite (`RightInfoText`) dit où en est la construction, en
 *   direct : le pourcentage de chunks construits autour de lui, la phase en
 *   cours, l'avancement du chunk en cours, le débit de blocs, la file, le
 *   total de la session et la mémoire. Il se réécrit cinq fois par seconde
 *   (`OPEN.panelEveryTicks`), et seulement si quelque chose a changé.
 *
 * LE SPAWN
 *
 *   Le joueur arrive en **[20, 10, 20]** — le bloc du sol est en y = 9, la
 *   plaine est parfaitement plate dans un rayon de `OPEN.flat` blocs, puis
 *   rejoint le relief naturel. Un petit plancher est posé tout de suite autour
 *   du spawn : même si la génération n'a pas encore atteint cet endroit, le
 *   joueur ne tombe pas.
 */

import { OPEN } from "./config.js";
import { columnAt, treesNear, treeBlocks } from "./terrain.js";
import { courseAt, courseCount, insideWorld, nearestCourse, worldHalf, worldSize } from "./courses.js";
import * as panel from "./panel.js";

/* La taille d'un chunk, en colonnes (côté). Bloxd charge le monde par paquets
 * de 32 blocs : on s'aligne dessus pour savoir ce qui est chargé. */
const CHUNK = Math.max(8, Math.round(OPEN.chunk));

/* Les chunks déjà construits. La clé est « cx,cz » : deux nombres entiers,
 * donc pas de bloc à relire. */
const built = new Map();
/* TOUS les chunks du monde, du spawn vers le bord : c'est la liste de travail.
 * On la construit une fois (`worldCells`) et `cursor` avance dedans. */
let order = null;
let cursor = 0;
/* Ceux qui restent à faire : clé → cellule. Retirer une cellule de `pending`,
 * c'est la prendre ; il n'y a donc pas de doublon possible. */
const pending = new Map();
/* Ceux autour des joueurs : ils passent devant tous les autres. */
let urgent = [];
/* Ceux que le moteur n'a pas chargés après plusieurs essais : on les met de
 * côté (et on y revient quand un joueur s'en approche), sinon un seul chunk
 * pourrait bloquer toute la carte. */
const retry = [];
const skipped = new Map();
/* Le nombre de ticks qu'on attend un chunk avant de passer au suivant : le
 * moteur répond « Unloaded » le temps de le charger, ce qui prend un tick ou
 * deux. Au-delà, on considère qu'il ne viendra pas. */
const STALL_TICKS = 20;
/* Et le nombre d'essais avant de le laisser de côté. */
const MAX_TRIES = 3;
let job = null;
let lastError = "";
/* Ce que fait la génération à l'instant : « spawn », « ground », « trees »,
 * « waiting » (un chunk demandé au moteur) ou « idle ». C'est la phase
 * affichée en haut du panneau de droite. */
let phase = "idle";
/* Les compteurs du panneau. `session*` ne redescendent jamais : ils disent ce
 * que ce monde a construit depuis son démarrage. */
const counters = {
  sessionChunks: 0,
  sessionBlocks: 0,
  /* Les chunks qu'on a trouvés DÉJÀ construits dans le monde (une version
   * précédente du code, ou le même monde relancé) : on ne les réécrit pas. */
  adopted: 0,
  tickBlocks: 0,
  perTick: 0,
  perSecond: 0,
};
/* Les blocs des quarante derniers ticks : de quoi donner un débit par seconde
 * qui ne saute pas d'un tick à l'autre. */
const RECENT_TICKS = 40;
const recentBlocks = [];
/* Le dernier panneau envoyé à chaque joueur : on ne réécrit pas le même. */
const lastPanel = new Map();
let panelTick = 0;
/* Les joueurs qu'on tient au spawn le temps que le sol arrive. */
const held = new Map();

function report(error) {
  const message = error && error.message ? error.message : String(error);
  if (message === lastError) return;
  lastError = message;
  try {
    api.log("[Open World] " + message);
  } catch (_) {}
}

function playerIds() {
  try {
    return api.getPlayerIds() || [];
  } catch (_) {
    return [];
  }
}

function positionOf(playerId) {
  try {
    return api.getPosition(playerId);
  } catch (_) {
    return null;
  }
}

/* ------------------------------------------------------------------ *
 * Le sol du spawn
 * ------------------------------------------------------------------ */

/* Le plancher de secours : un carré autour du spawn, posé AVANT la génération
 * normale (qui le recouvrira avec exactement les mêmes blocs, la plaine étant
 * plate). */
const PAD = 4;

/**
 * Ce qu'il y a sous le spawn : le nom du bloc, ou `null` quand on ne peut pas
 * le savoir encore (`Unloaded` : le chunk est demandé, il arrive au tick
 * suivant). C'est cette lecture qui décide si le plancher de secours sert.
 */
function spawnProbe() {
  try {
    const name = api.getBlock(OPEN.spawn[0], OPEN.groundY, OPEN.spawn[2]);
    if (!name || name === "Unloaded") return null;
    return name;
  } catch (_) {
    return null;
  }
}

/** `true` quand le sol du spawn est là (donc quand le plancher ne sert plus). */
function spawnIsSolid() {
  const name = spawnProbe();
  return !!name && name !== "Air" && name !== "Water";
}

/**
 * Pose le plancher du spawn si le sol manque. Un chunk non chargé ne reçoit
 * rien (`setBlock` n'écrit pas, sans erreur) : on ne tente donc l'écriture que
 * quand le bloc du dessous est LISIBLE, et on réessaie au tick suivant sinon.
 * C'est la génération normale qui recouvre ce plancher ensuite — la plaine du
 * spawn étant plate, ce sont exactement les mêmes blocs.
 */
function ensureSpawnPad() {
  const probe = spawnProbe();
  /* Chunk pas encore chargé : la lecture l'a demandé, on attend. */
  if (probe === null) return false;
  if (probe !== "Air" && probe !== "Water") return false;
  let placed = 0;
  for (let dx = -PAD; dx <= PAD; dx++) {
    for (let dz = -PAD; dz <= PAD; dz++) {
      const x = OPEN.spawn[0] + dx;
      const z = OPEN.spawn[2] + dz;
      try {
        api.setBlock(x, OPEN.groundY, z, "Grass Block");
        for (let d = 1; d <= OPEN.fill; d++) {
          api.setBlock(x, OPEN.groundY - d, z, d === 1 ? "Dirt" : "Stone");
        }
        placed++;
      } catch (error) {
        report(error);
      }
    }
  }
  return placed > 0;
}

/* ------------------------------------------------------------------ *
 * La file des chunks
 * ------------------------------------------------------------------ */

function keyOf(cx, cz) {
  return cx + "," + cz;
}

/**
 * TOUS les chunks du monde, du plus proche du spawn au plus loin. C'est la
 * liste de travail de la génération : elle ne dépend d'aucun joueur, donc la
 * carte se construit **sans que personne n'ait à marcher**.
 *
 * Un chunk du bord dépasse le carré de 1 000 : il est gardé (on y écrit ses
 * colonnes du monde et rien d'autre, voir `advance`), parce que le moteur ne
 * sait charger que des chunks entiers.
 */
function worldCells() {
  if (order) return order;
  const half = worldHalf();
  const first = Math.floor(-half / CHUNK);
  const last = Math.ceil(half / CHUNK) - 1;
  const cells = [];
  for (let cx = first; cx <= last; cx++) {
    for (let cz = first; cz <= last; cz++) {
      const minX = cx * CHUNK;
      const minZ = cz * CHUNK;
      if (minX >= half || minZ >= half) continue;
      if (minX + CHUNK <= -half || minZ + CHUNK <= -half) continue;
      const distance = Math.hypot(
        minX + CHUNK / 2 - OPEN.spawn[0],
        minZ + CHUNK / 2 - OPEN.spawn[2],
      );
      cells.push({ key: keyOf(cx, cz), cx, cz, distance: distance, tries: 0 });
    }
  }
  cells.sort((a, b) => a.distance - b.distance);
  order = cells;
  for (let i = 0; i < cells.length; i++) pending.set(cells[i].key, cells[i]);
  cursor = 0;
  return order;
}

/** Le nombre de chunks du monde : le total du panneau de droite. */
function worldCellCount() {
  return worldCells().length;
}

/**
 * Les chunks autour des joueurs passent devant (ils marchent dedans tout de
 * suite) : un carré de `2 × radiusChunks + 1` chunks, du plus proche au plus
 * loin. Un chunk laissé de côté parce que le moteur ne l'avait pas chargé
 * revient dans la file dès qu'un joueur s'en approche.
 */
function markUrgent(players) {
  const radius = Math.max(1, Math.round(OPEN.radiusChunks));
  const cells = [];
  for (let p = 0; p < players.length; p++) {
    const pos = positionOf(players[p]);
    if (!pos) continue;
    const centreX = Math.floor(pos[0] / CHUNK);
    const centreZ = Math.floor(pos[2] / CHUNK);
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        const cx = centreX + dx;
        const cz = centreZ + dz;
        /* Le monde est borné : au-delà de la montagne du bord, il n'y a rien à
         * construire. */
        if (cx * CHUNK >= worldHalf() || (cx + 1) * CHUNK <= -worldHalf()) continue;
        if (cz * CHUNK >= worldHalf() || (cz + 1) * CHUNK <= -worldHalf()) continue;
        const key = keyOf(cx, cz);
        if (built.has(key)) continue;
        const put = skipped.get(key);
        if (put) {
          /* Le moteur n'avait pas voulu de ce chunk : on réessaie, un joueur
           * est maintenant à côté. */
          skipped.delete(key);
          put.tries = 0;
          pending.set(key, put);
        }
        cells.push({ key: key, distance: dx * dx + dz * dz });
      }
    }
  }
  cells.sort((a, b) => a.distance - b.distance);
  urgent = cells.map((cell) => cell.key);
}

/** La prochaine cellule à construire : les joueurs d'abord, puis le monde. */
function takeNext() {
  for (let i = 0; i < urgent.length; i++) {
    const cell = pending.get(urgent[i]);
    if (!cell) continue;
    pending.delete(urgent[i]);
    return cell;
  }
  worldCells();
  while (cursor < order.length) {
    const cell = order[cursor++];
    if (pending.delete(cell.key)) return cell;
  }
  while (retry.length) {
    const cell = retry.shift();
    if (cell && pending.delete(cell.key)) return cell;
  }
  return null;
}

/**
 * Ce chunk ne vient pas : on le met de côté pour ne pas bloquer la carte, et
 * on y revient plus tard (deuxième passage), puis on l'abandonne jusqu'à ce
 * qu'un joueur s'en approche.
 */
function deferJob(current) {
  const cell = {
    key: current.key,
    cx: Math.floor(current.minX / CHUNK),
    cz: Math.floor(current.minZ / CHUNK),
    distance: 0,
    tries: (current.tries || 0) + 1,
  };
  job = null;
  if (cell.tries >= MAX_TRIES) {
    skipped.set(cell.key, cell);
    return;
  }
  retry.push(cell);
}

/** Un chunk de plus à construire : ses colonnes d'abord, ses arbres ensuite. */
function createJob(cell) {
  const minX = cell.cx * CHUNK;
  const minZ = cell.cz * CHUNK;
  return {
    key: cell.key,
    minX,
    minZ,
    maxX: minX + CHUNK - 1,
    maxZ: minZ + CHUNK - 1,
    columns: CHUNK * CHUNK,
    i: 0,
    trees: null,
    t: 0,
    tries: cell.tries || 0,
    /* Les ticks passés à attendre ce chunk du moteur, sans rien écrire. */
    stalled: 0,
    /* Les colonnes témoins (voir `probesOf`), et si on a déjà tranché. */
    probes: probesOf(cell),
    checked: false,
    /* Le chargeur de chunks : demande le chunk, attend qu'il soit là, et
     * répond `true` seulement quand on peut écrire dedans. */
    loader: createLoader(),
  };
}

/* ------------------------------------------------------------------ *
 * Le chargeur de chunks (la même règle que dans le jeu)
 * ------------------------------------------------------------------ */

/**
 * Bloxd ne garde en mémoire que les chunks proches d'un joueur :
 *
 *   - `getBlock` sur un chunk absent répond « Unloaded » et le DEMANDE ;
 *   - `setBlock` dans un chunk absent n'écrit RIEN, sans erreur.
 *
 * D'où ce petit chargeur : il demande, il attend le tick suivant, et il ne dit
 * « oui » que quand le bloc est vraiment lisible. `retryTicks` évite de
 * redemander un chunk refusé vingt fois par seconde.
 */
function createLoader() {
  const asked = new Map();
  let tick = 0;
  const key = (x, y, z) => Math.floor(x / CHUNK) + "," + Math.floor(y / CHUNK) + "," + Math.floor(z / CHUNK);

  function loaded(x, y, z) {
    try {
      if (typeof api.isBlockInLoadedChunk === "function") return !!api.isBlockInLoadedChunk(x, y, z);
    } catch (_) {}
    try {
      return api.getBlock(Math.floor(x), Math.floor(y), Math.floor(z)) !== "Unloaded";
    } catch (_) {
      return false;
    }
  }

  return {
    beginTick() {
      tick++;
    },
    ensure(x, y, z) {
      if (loaded(x, y, z)) {
        asked.delete(key(x, y, z));
        return true;
      }
      const id = key(x, y, z);
      const previous = asked.get(id);
      if (previous === undefined || tick - previous >= 2) {
        asked.set(id, tick);
        try {
          api.getBlock(Math.floor(x), Math.floor(y), Math.floor(z));
        } catch (_) {}
      }
      return false;
    },
  };
}

/* ------------------------------------------------------------------ *
 * L'écriture
 * ------------------------------------------------------------------ */

/** Une colonne : le sol (un rectangle), sa surface, son eau, sa plante. */
function writeColumn(column) {
  let blocks = 0;
  try {
    if (typeof api.setBlockRect === "function") {
      api.setBlockRect(
        [column.x, column.y - OPEN.fill, column.z],
        [column.x, column.y, column.z],
        "Dirt",
      );
      blocks += OPEN.fill + 1;
      api.setBlock(column.x, column.y, column.z, column.top);
      blocks++;
    } else {
      for (let d = OPEN.fill; d >= 0; d--) {
        api.setBlock(column.x, column.y - d, column.z, d === 0 ? column.top : "Dirt");
        blocks++;
      }
    }
    for (let y = column.y + 1; y <= column.water; y++) {
      api.setBlock(column.x, y, column.z, "Water");
      blocks++;
    }
    if (column.plant) {
      api.setBlock(column.x, column.y + 1, column.z, column.plant);
      blocks++;
    }
    /* Le drapeau d'un trou : un mât de `OPEN.courses.pole`, puis le fanion.
     * Il n'existe qu'au centre d'un parcours (`columnAt`), pas ailleurs. */
    if (column.flag) {
      for (let i = 0; i < column.flag; i++) {
        api.setBlock(column.x, column.y + 1 + i, column.z, OPEN.courses.pole);
        blocks++;
      }
      api.setBlock(column.x, column.y + 1 + column.flag, column.z, OPEN.courses.flag);
      blocks++;
    }
  } catch (error) {
    report(error);
  }
  counters.tickBlocks += blocks;
  counters.sessionBlocks += blocks;
  return blocks;
}

/**
 * Un arbre, découpé aux bords du chunk : un arbre à cheval sur deux chunks est
 * écrit par les deux, chacun pour sa moitié. Les blocs sont les mêmes des deux
 * côtés, donc l'arbre est entier — et sans doublon.
 */
function writeTree(tree, current) {
  const cells = treeBlocks(tree, current.minX, current.minZ, current.maxX, current.maxZ);
  let written = 0;
  for (let i = 0; i < cells.length; i++) {
    if (!insideWorld(cells[i].x, cells[i].z)) continue;
    try {
      api.setBlock(cells[i].x, cells[i].y, cells[i].z, cells[i].block);
      written++;
    } catch (error) {
      report(error);
    }
  }
  counters.tickBlocks += written;
  counters.sessionBlocks += written;
  return written;
}

/**
 * Avance le chunk en cours. Rend le nombre de blocs écrits, et ce qui reste à
 * faire : `waiting` (un chunk pas encore chargé) ou `finished`.
 */
function advance(current, budget) {
  current.loader.beginTick();
  let blocks = 0;

  /* 0. Avant d'écrire quoi que ce soit : ce chunk est-il déjà construit ?
   *    Il faut d'abord que le moteur nous le donne (la lecture le demande, il
   *    arrive au tick suivant) ; ensuite on regarde les témoins. Déjà là → on
   *    saute le chunk entier, sans écrire un bloc. */
  if (!current.checked && current.probes.length) {
    let ready = true;
    for (let i = 0; i < current.probes.length; i++) {
      const probe = current.probes[i];
      if (!current.loader.ensure(probe.x, probe.y, probe.z)) ready = false;
    }
    if (!ready) return { blocks, waiting: true };
    if (probesMatch(current.probes)) return { blocks, adopted: true };
    current.checked = true;
  }

  /* 1. Les colonnes, dans l'ordre : c'est le sol, donc ce qui doit arriver
   *    en premier sous les pieds des joueurs. */
  while (current.i < current.columns && blocks < budget) {
    const index = current.i;
    const x = current.minX + (index % CHUNK);
    const z = current.minZ + Math.floor(index / CHUNK);
    current.i++;
    /* Le dernier chunk du bord dépasse le carré : on ne construit pas la
     * partie qui est hors du monde, elle n'existe pas. */
    if (!insideWorld(x, z)) continue;
    const column = columnAt(x, z);
    /* On vérifie le HAUT et le BAS de la colonne : une colonne à cheval sur
     * deux chunks (une falaise, un plateau haut) écrirait sinon une partie de
     * ses blocs dans un chunk qui n'est pas là — sans erreur, et sans rien
     * écrire du tout. */
    const extra = Math.max(
      column.water - column.y,
      column.plant ? 1 : 0,
      column.flag ? column.flag + 1 : 0,
      0,
    );
    if (!current.loader.ensure(x, column.y, z)) return { blocks, waiting: true };
    if (!current.loader.ensure(x, column.y - OPEN.fill, z)) return { blocks, waiting: true };
    if (extra > 0 && !current.loader.ensure(x, column.y + extra, z)) return { blocks, waiting: true };
    blocks += writeColumn(column);
  }
  if (current.i < current.columns) return { blocks, waiting: false };

  /* 2. Les arbres : seulement une fois le sol complet, sinon les feuilles
   *    pousseraient avant la terre. */
  if (!current.trees) current.trees = treesNear(current.minX, current.minZ, current.maxX, current.maxZ);
  while (current.t < current.trees.length && blocks < budget) {
    blocks += writeTree(current.trees[current.t], current);
    current.t++;
  }
  if (current.t < current.trees.length) return { blocks, waiting: false };
  return { blocks, finished: true };
}

/** Le chunk est fini : on le retient, et on oublie les plus vieux. */
function finishBuilt(current) {
  rememberBuilt(current.key, true);
}

/**
 * Le chunk est prêt : on le retient. `wrote` dit s'il vient d'être écrit par
 * nous (`false` : il était déjà là, on l'a reconnu et sauté).
 */
function rememberBuilt(key, wrote) {
  built.set(key, true);
  if (wrote) counters.sessionChunks++;
  else counters.adopted++;
  const keep = Math.max(64, Math.round(OPEN.keepChunks));
  while (built.size > keep) {
    const oldest = built.keys().next();
    if (oldest.done) break;
    built.delete(oldest.value);
  }
}

/**
 * Les colonnes témoins d'un chunk : deux, là où le terrain pose forcément un
 * bloc (le bloc de surface). Si ces blocs sont déjà les bons, le chunk a été
 * écrit par une version précédente (ou par un monde relancé) et il n'y a rien
 * à refaire. Deux colonnes, parce que le plancher du spawn ne couvre que
 * 9 × 9 blocs : une seule pourrait le confondre avec un chunk construit.
 *
 * Le chunk du spawn, lui, est toujours reconstruit : c'est là qu'on arrive.
 */
function probesOf(cell) {
  const spawnChunk = keyOf(Math.floor(OPEN.spawn[0] / CHUNK), Math.floor(OPEN.spawn[2] / CHUNK));
  if (cell.key === spawnChunk) return [];
  const probes = [];
  const offsets = [
    [8, 8],
    [24, 24],
  ];
  for (let i = 0; i < offsets.length; i++) {
    const x = cell.cx * CHUNK + offsets[i][0];
    const z = cell.cz * CHUNK + offsets[i][1];
    if (!insideWorld(x, z)) continue;
    const column = columnAt(x, z);
    probes.push({ x, y: column.y, z, top: column.top });
  }
  return probes;
}

/** Les témoins d'un chunk portent-ils déjà le bon bloc ? (chunk chargé) */
function probesMatch(probes) {
  for (let i = 0; i < probes.length; i++) {
    let name = null;
    try {
      name = api.getBlock(probes[i].x, probes[i].y, probes[i].z);
    } catch (_) {
      return false;
    }
    if (!name || name === "Unloaded" || name !== probes[i].top) return false;
  }
  return probes.length > 0;
}

/** Le travail du tick : quelques centaines de blocs, jamais plus. */
function buildStep() {
  let budget = Math.max(120, Math.round(OPEN.blocksPerTick));
  /* Une garde : un chunk qui « attend » sort de la boucle, mais deux ou trois
   * chunks peuvent se terminer dans le même tick si le budget le permet. */
  let guard = 0;
  while (budget > 0 && guard++ < 64) {
    if (!job) {
      const next = takeNext();
      if (!next) {
        phase = "idle";
        return;
      }
      job = createJob(next);
      phase = "ground";
    }
    const step = advance(job, budget);
    budget -= step.blocks;
    if (step.blocks > 0) job.stalled = 0;
    /* Le chunk était déjà là : on le retient sans l'avoir écrit. */
    if (step.adopted) {
      rememberBuilt(job.key, false);
      job = null;
      phase = "ground";
      continue;
    }
    /* Un chunk pas encore chargé : on ne fait rien de ce tick, et le panneau
     * le dit (« Waiting for a chunk »). Au bout de `STALL_TICKS`, on le met de
     * côté et on continue : un chunk que le moteur ne donne pas ne doit pas
     * arrêter la carte entière. */
    if (step.waiting) {
      job.stalled = (job.stalled || 0) + 1;
      if (job.stalled <= STALL_TICKS) {
        phase = "waiting";
        return;
      }
      deferJob(job);
      continue;
    }
    if (step.finished) {
      finishBuilt(job);
      job = null;
      phase = "ground";
      continue;
    }
    /* Les colonnes sont finies : c'est au tour des arbres. */
    phase = job.i >= job.columns ? "trees" : "ground";
    if (budget <= 0) return;
  }
  /* Budget épuisé : le chunk continue au tick suivant. */
  phase = job && job.i >= job.columns ? "trees" : "ground";
}

/* ------------------------------------------------------------------ *
 * Le panneau de droite : la construction, en direct
 * ------------------------------------------------------------------ */

/** Écrit (ou efface) le panneau de droite d'un joueur. */
function setPanel(playerId, parts) {
  try {
    if (typeof api.setClientOption === "function") {
      api.setClientOption(playerId, "RightInfoText", parts);
      return true;
    }
    if (typeof api.setClientOptions === "function") {
      api.setClientOptions(playerId, { RightInfoText: parts });
      return true;
    }
  } catch (error) {
    report(error);
  }
  return false;
}

/** Rend le panneau au moteur (le joueur s'en va, ou plus rien à dire). */
function clearPanel(playerId) {
  lastPanel.delete(playerId);
  try {
    if (typeof api.setClientOptionToDefault === "function") {
      api.setClientOptionToDefault(playerId, "RightInfoText");
      return true;
    }
  } catch (_) {}
  return setPanel(playerId, "");
}

/** Le biome sous les pieds : c'est le terrain qui le dit, pas une table. */
function biomeAt(x, z) {
  const hit = courseAt(Math.floor(x), Math.floor(z));
  if (hit && hit.distance <= hit.course.radius) {
    if (Math.hypot(hit.course.x - x, hit.course.z - z) < 0.6) return "on the hole";
    return hit.distance <= hit.course.green ? "on a green" : "on a fairway";
  }
  const column = columnAt(Math.floor(x), Math.floor(z));
  if (column.water > column.y) return "lake";
  if (column.top === "Sand") return "beach";
  if (column.top === "Snowy Messy Stone") return "snow";
  if (column.top === "Stone") return "rock";
  /* Un arbre à moins de quatre blocs : on est dans un bosquet. */
  try {
    if (treesNear(Math.floor(x) - 4, Math.floor(z) - 4, Math.floor(x) + 4, Math.floor(z) + 4).length) return "forest";
  } catch (_) {}
  return "plain";
}

/**
 * Ce qui est construit AUTOUR d'un joueur : les chunks de son carré de
 * `radiusChunks`, et combien le sont déjà. C'est le pourcentage du panneau —
 * celui qui compte pour lui, pas le total du monde.
 */
function areaOf(pos) {
  const radius = Math.max(1, Math.round(OPEN.radiusChunks));
  const centreX = Math.floor(pos[0] / CHUNK);
  const centreZ = Math.floor(pos[2] / CHUNK);
  let done = 0;
  let wanted = 0;
  for (let dx = -radius; dx <= radius; dx++) {
    for (let dz = -radius; dz <= radius; dz++) {
      wanted++;
      if (built.has(keyOf(centreX + dx, centreZ + dz))) done++;
    }
  }
  return { done, wanted };
}

/** L'avancement du chunk en cours : les colonnes d'abord, les arbres ensuite. */
function chunkPercentOf() {
  if (!job || !job.columns) return 0;
  const columns = Math.min(1, job.i / job.columns);
  const treeCount = Array.isArray(job.trees) ? job.trees.length : 0;
  const trees = treeCount ? Math.min(1, job.t / treeCount) : job.i >= job.columns ? 1 : 0;
  return Math.round(columns * 80 + trees * 20);
}

/** L'état complet, tel que `panel.render` l'attend. */
function panelState(playerId, pos) {
  const area = pos ? areaOf(pos) : { done: 0, wanted: 0 };
  let players = 0;
  try {
    players = (api.getPlayerIds() || []).length;
  } catch (_) {
    players = 0;
  }
  /* Où est le trou le plus proche, et quelle taille il fait : c'est la seule
   * information qui compte pour un joueur qui veut jouer. */
  const near = pos ? nearestCourse(pos[0], pos[2]) : null;
  const hit = pos ? courseAt(Math.floor(pos[0]), Math.floor(pos[2])) : null;
  const here = hit && hit.distance <= hit.course.radius ? hit.course : null;
  let world = null;
  try {
    world = { size: worldSize(), courses: courseCount() };
  } catch (_) {
    world = null;
  }

  return {
    phase: phase,
    /* La barre du panneau, c'est la CARTE ENTIÈRE : elle se construit toute
     * seule, sans que personne n'ait à marcher, donc c'est elle qui a un
     * total. `around` dit ce qui est prêt là où le joueur se tient. */
    done: built.size,
    wanted: worldCellCount(),
    around: area.done,
    aroundWanted: area.wanted,
    world: world,
    here: here ? { diameter: here.diameter, green: here.green } : null,
    nearest: near ? { diameter: near.course.diameter, distance: near.distance } : null,
    chunkPercent: chunkPercentOf(),
    perTick: counters.perTick,
    perSecond: counters.perSecond,
    sessionChunks: counters.sessionChunks,
    sessionBlocks: counters.sessionBlocks,
    adopted: counters.adopted,
    /* Ce qui reste à construire dans le monde : la file, plus ceux qu'on
     * réessaiera, plus ceux qu'on a laissés de côté. */
    queue: pending.size + retry.length + skipped.size,
    memory: built.size,
    keep: OPEN.keepChunks,
    position: pos,
    biome: pos ? biomeAt(pos[0], pos[2]) : "plain",
    players: players,
    error: lastError,
  };
}

/** Réécrit le panneau d'un joueur, seulement si le texte a changé. */
function refreshPanel(playerId, force) {
  const pos = positionOf(playerId);
  if (!pos) return false;
  const rendered = panel.render(panelState(playerId, pos));
  const joined = rendered.lines.join("\n");
  if (!force && lastPanel.get(playerId) === joined) return false;
  lastPanel.set(playerId, joined);
  return setPanel(playerId, rendered.parts);
}

/**
 * Le rythme du panneau : cinq fois par seconde (`OPEN.panelEveryTicks`), plus
 * un tour complet quand un joueur arrive ou quand le monde vient de démarrer.
 * Le panneau d'un monde à l'arrêt n'est pas réécrit : Bloxd garde le dernier
 * affiché, donc le texte reste juste.
 */
function refreshPanels(players) {
  panelTick++;
  const every = Math.max(1, Math.round(OPEN.panelEveryTicks || 4));
  if (panelTick % every !== 0) return;
  for (let i = 0; i < players.length; i++) refreshPanel(players[i], false);
}

/* ------------------------------------------------------------------ *
 * Les joueurs
 * ------------------------------------------------------------------ */

/**
 * Tient un joueur au spawn tant que le sol n'est pas là, puis n'y touche plus.
 * `held` = nombre de ticks restants ; au-delà, on le laisse tranquille (il a
 * sûrement sauté dans un lac, ce n'est pas une chute).
 */
function keepAtSpawn(players) {
  const spawn = OPEN.spawn;
  for (let i = 0; i < players.length; i++) {
    const id = players[i];
    const left = held.get(id);
    if (left === undefined) continue;
    const pos = positionOf(id);
    const ok = spawnIsSolid();
    if (ok || left <= 0) {
      held.delete(id);
      /* On le pose une dernière fois sur le sol, pile au spawn. */
      try {
        api.setPosition(id, spawn[0], spawn[1], spawn[2]);
      } catch (_) {}
      continue;
    }
    held.set(id, left - 1);
    /* Il tombe : on le remet en place (le chunk est en train d'arriver). */
    if (pos && pos[1] < spawn[1] - 1.5) {
      try {
        api.setPosition(id, spawn[0], spawn[1], spawn[2]);
      } catch (_) {}
    }
  }
}

/**
 * Un joueur hors du monde (téléportation ratée, mur contourné) revient : on le
 * ramène de quelques blocs à l'intérieur, au sol, sans le renvoyer au spawn.
 */
function keepInside(players) {
  const half = worldHalf() - 2;
  for (let i = 0; i < players.length; i++) {
    const pos = positionOf(players[i]);
    if (!pos) continue;
    const x = Math.max(-half, Math.min(half, pos[0]));
    const z = Math.max(-half, Math.min(half, pos[2]));
    if (x === pos[0] && z === pos[2]) continue;
    try {
      api.setPosition(players[i], x, Math.max(pos[1], OPEN.spawn[1]), z);
    } catch (error) {
      report(error);
    }
  }
}

/** Un joueur passé sous le monde (trou percé, téléportation ratée) revient. */
function rescueFalling(players) {
  const spawn = OPEN.spawn;
  for (let i = 0; i < players.length; i++) {
    const pos = positionOf(players[i]);
    if (!pos || pos[1] > -8) continue;
    try {
      api.setPosition(players[i], spawn[0], spawn[1], spawn[2]);
      api.sendMessage(players[i], "Back to the spawn: you were falling out of the world.");
    } catch (error) {
      report(error);
    }
  }
}

/* ------------------------------------------------------------------ *
 * Les callbacks de Bloxd
 * ------------------------------------------------------------------ */

tick = () => {
  try {
    const players = playerIds();
    counters.tickBlocks = 0;
    /* 1. Le sol du spawn, avant tout : personne ne tombe à l'arrivée. */
    if (players.length && !spawnIsSolid()) {
      if (ensureSpawnPad()) phase = "spawn";
    }
    /* 2. Les chunks autour des joueurs passent devant — mais la carte se
     *    construit toute seule, que quelqu'un bouge ou non. Sans personne dans
     *    le monde, on s'arrête là : il n'y a personne à qui montrer la carte,
     *    et le moteur ne charge pas de chunk sans joueur. */
    if (!players.length) {
      if (!built.size) phase = "idle";
      return;
    }
    worldCells();
    markUrgent(players);
    /* 3. Le budget du tick. */
    buildStep();
    /* 4. Personne sous le monde, personne qui tombe à l'arrivée, personne
     *    hors du monde. */
    keepAtSpawn(players);
    rescueFalling(players);
    keepInside(players);
    /* 5. Les compteurs du panneau, puis le panneau lui-même. */
    counters.perTick = counters.tickBlocks;
    recentBlocks.push(counters.tickBlocks);
    if (recentBlocks.length > RECENT_TICKS) recentBlocks.shift();
    let total = 0;
    for (let i = 0; i < recentBlocks.length; i++) total += recentBlocks[i];
    counters.perSecond = Math.round((total / recentBlocks.length) * 20);
    refreshPanels(players);
  } catch (error) {
    report(error);
  }
};

/**
 * À l'arrivée : le joueur est posé **pile sur le spawn** ([20, 10, 20]), et on
 * le tient là le temps que le sol soit écrit sous ses pieds.
 */
onPlayerJoin = (playerId) => {
  try {
    const spawn = OPEN.spawn;
    try {
      api.getBlock(spawn[0], OPEN.groundY, spawn[2]);
    } catch (_) {}
    api.setPosition(playerId, spawn[0], spawn[1], spawn[2]);
    held.set(playerId, 400);
    if (!spawnIsSolid()) ensureSpawnPad();
    /* Le panneau tout de suite, sans attendre le prochain rafraîchissement :
     * un joueur qui arrive doit voir où en est le monde. */
    refreshPanel(playerId, true);
  } catch (error) {
    report(error);
  }
};

onPlayerLeave = (playerId) => {
  held.delete(playerId);
  clearPanel(playerId);
};

/**
 * Personne ne perce le décor : le sol est une coquille de quelques blocs, et
 * un trou dedans serait une chute dans le vide.
 */
onPlayerAttemptChangeBlock = () => "preventChange";
