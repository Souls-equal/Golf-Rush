/* Le Monde ouvert — un World Code À PART, à coller dans un monde à part.
 *
 * Ce fichier n'a rien à voir avec le golf : il ne sert qu'à faire un terrain.
 * Un monde vide, ce code collé dedans, et les joueurs peuvent se balader dans
 * un paysage classique — des collines, des lacs, des plages, des forêts, des
 * sommets enneigés — aussi loin qu'ils veulent dans une direction.
 *
 * COMMENT IL EST CONSTRUIT
 *
 *   - Le terrain n'est PAS stocké : il est CALCULÉ (`terrain.js`). Une colonne
 *     ne dépend que de ses coordonnées et du seed (`OPEN.seed`), donc deux
 *     joueurs voient exactement le même monde, aujourd'hui comme demain, et
 *     rien n'est écrit dans la base du lobby.
 *   - Il sort par CHUNKS de 32 × 32 colonnes, autour des joueurs, quelques
 *     centaines de blocs par tick : le monde est « ultra grand » sans jamais
 *     coûter une seconde de calcul d'un coup, et personne ne peut atteindre le
 *     bord (il n'y en a pas : on continue à en construire devant).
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
import * as panel from "./panel.js";

/* La taille d'un chunk, en colonnes (côté). Bloxd charge le monde par paquets
 * de 32 blocs : on s'aligne dessus pour savoir ce qui est chargé. */
const CHUNK = Math.max(8, Math.round(OPEN.chunk));

/* Les chunks déjà construits, et ceux qui attendent leur tour. La clé est
 * « cx,cz » : deux nombres entiers, donc pas de bloc à relire. */
const built = new Map();
const queue = [];
const waiting = new Set();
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
 * Demande tout ce qui manque autour des joueurs : un carré de
 * `2 × radiusChunks + 1` chunks de côté, centré sur le chunk de chacun. Les
 * plus proches passent devant.
 */
function enqueueAround(players) {
  let added = false;
  const radius = Math.max(1, Math.round(OPEN.radiusChunks));
  for (let p = 0; p < players.length; p++) {
    const pos = positionOf(players[p]);
    if (!pos) continue;
    const centreX = Math.floor(pos[0] / CHUNK);
    const centreZ = Math.floor(pos[2] / CHUNK);
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        const cx = centreX + dx;
        const cz = centreZ + dz;
        const key = keyOf(cx, cz);
        if (built.has(key) || waiting.has(key)) continue;
        waiting.add(key);
        queue.push({ key, cx, cz, distance: dx * dx + dz * dz });
        added = true;
      }
    }
  }
  if (added) queue.sort((a, b) => a.distance - b.distance);
}

function takeNext() {
  while (queue.length) {
    const cell = queue.shift();
    waiting.delete(cell.key);
    if (built.has(cell.key)) continue;
    return cell;
  }
  return null;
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
  for (let i = 0; i < cells.length; i++) {
    try {
      api.setBlock(cells[i].x, cells[i].y, cells[i].z, cells[i].block);
    } catch (error) {
      report(error);
    }
  }
  counters.tickBlocks += cells.length;
  counters.sessionBlocks += cells.length;
  return cells.length;
}

/**
 * Avance le chunk en cours. Rend le nombre de blocs écrits, et ce qui reste à
 * faire : `waiting` (un chunk pas encore chargé) ou `finished`.
 */
function advance(current, budget) {
  current.loader.beginTick();
  let blocks = 0;

  /* 1. Les colonnes, dans l'ordre : c'est le sol, donc ce qui doit arriver
   *    en premier sous les pieds des joueurs. */
  while (current.i < current.columns && blocks < budget) {
    const index = current.i;
    const x = current.minX + (index % CHUNK);
    const z = current.minZ + Math.floor(index / CHUNK);
    const column = columnAt(x, z);
    if (!current.loader.ensure(x, column.y, z)) return { blocks, waiting: true };
    blocks += writeColumn(column);
    current.i++;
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
  built.set(current.key, true);
  counters.sessionChunks++;
  const keep = Math.max(64, Math.round(OPEN.keepChunks));
  while (built.size > keep) {
    const oldest = built.keys().next();
    if (oldest.done) break;
    built.delete(oldest.value);
  }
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
    /* Un chunk pas encore chargé : on ne fait rien de ce tick, et le panneau
     * le dit (« Waiting for a chunk »). */
    if (step.waiting) {
      phase = "waiting";
      return;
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
  const column = pos ? columnAt(Math.floor(pos[0]), Math.floor(pos[2])) : null;
  let players = 0;
  try {
    players = (api.getPlayerIds() || []).length;
  } catch (_) {
    players = 0;
  }
  return {
    phase: phase,
    done: area.done,
    wanted: area.wanted,
    chunkPercent: chunkPercentOf(),
    perTick: counters.perTick,
    perSecond: counters.perSecond,
    sessionChunks: counters.sessionChunks,
    sessionBlocks: counters.sessionBlocks,
    queue: queue.length,
    memory: built.size,
    keep: OPEN.keepChunks,
    position: pos,
    ground: column ? column.y : 0,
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
    /* 2. Ce qui manque autour des joueurs. */
    enqueueAround(players);
    /* 3. Le budget du tick. */
    buildStep();
    /* 4. Personne sous le monde, personne qui tombe à l'arrivée. */
    keepAtSpawn(players);
    rescueFalling(players);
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
