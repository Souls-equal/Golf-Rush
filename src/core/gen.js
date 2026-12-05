/* Génération d'une zone de golf : le plan, sans monde Bloxd.
 *
 * Une zone, c'est **des collines, et rien d'autre** : un sol de rough
 * (`Grass Block`) avec sa végétation (`Grass`) sur toutes les cases +1, posé sur
 * `thick` couches. Pas de couloir, pas de falaise, pas de fairway : la forme du
 * parcours vient APRÈS, quand le joueur marque son départ et son trou (voir
 * `src/game/paint.js`), et ces marques ne changent pas le relief — elles
 * échangent des blocs de surface (le fairway est la même herbe, tondue : sans
 * les touffes).
 *
 * Module pur : aucun `api`, donc tout est testable. Le bruit est un value
 * noise sur un hash entier (pas de `Math.sin` bricolé) : le même seed donne
 * exactement la même zone, sur n'importe quel moteur JS.
 */

import { GEN } from "../config.js";
import { clamp } from "../utils/math.js";

/* ------------------------------------------------------------------ *
 * Bruit
 * ------------------------------------------------------------------ */

/** Hash 32 bits de deux coordonnées entières + le seed → [0, 1). */
export function hash2D(ix, iz, seed) {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iz | 0, 668265263) ^ Math.imul(seed | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Bruit lissé (smoothstep) entre quatre coins. */
export function smoothNoise(x, z, seed) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2D(ix, iz, seed);
  const b = hash2D(ix + 1, iz, seed);
  const c = hash2D(ix, iz + 1, seed);
  const d = hash2D(ix + 1, iz + 1, seed);
  return a * (1 - ux) * (1 - uz) + b * ux * (1 - uz) + c * (1 - ux) * uz + d * ux * uz;
}

/**
 * Plusieurs octaves de bruit. Deux octaves très larges suffisent pour des
 * collines : la première donne la pente, la seconde un peu de relief.
 */
export function fractalNoise(x, z, seed, scale, octaves) {
  const first = Number(scale) || 0.02;
  const count = Math.max(1, Math.round(Number(octaves) || GEN.hills.octaves));
  let value = 0;
  let step = first;
  let amplitude = 1;
  let total = 0;
  for (let i = 0; i < count; i++) {
    value += smoothNoise(x * step, z * step, seed + i * 7919) * amplitude;
    total += amplitude;
    step *= 2;
    amplitude *= 0.5;
  }
  return value / total;
}

/* ------------------------------------------------------------------ *
 * Seeds : tout le terrain vient d'un nombre
 * ------------------------------------------------------------------ */

/** Le plus grand seed accepté (31 bits) : on reste dans un entier sûr. */
export const SEED_MAX = 2147483647;

/** Un seed propre : entier, positif, jamais 0 ni NaN. */
export function normalizeSeed(value) {
  const number = Math.round(Math.abs(Number(value)));
  if (!Number.isFinite(number) || number < 1) return 1;
  const wrapped = number % SEED_MAX;
  return wrapped < 1 ? 1 : wrapped;
}

/**
 * Un seed à partir de ce que tape le joueur : « 42 » vaut 42, « golf » vaut un
 * nombre stable. FNV-1a sur les codes de caractères — aucune horloge, aucun
 * `Math.random` : le même texte donne toujours le même seed, partout.
 */
export function seedFromText(value) {
  const raw = String(value === undefined || value === null ? "" : value).trim();
  if (!raw) return 1;
  if (/^-?\d+$/.test(raw)) return normalizeSeed(raw);
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i) | 0;
    hash = Math.imul(hash, 16777619);
    hash ^= hash >>> 13;
  }
  return normalizeSeed(hash >>> 0);
}

/**
 * Un seed dérivé de plusieurs nombres : `(map, départ, trou)` donne un seed de
 * peinture stable. Même entrées, même sortie — l'ordre des arguments fait
 * partie de la formule, donc on les passe toujours dans le même ordre.
 */
export function mixSeeds(a, b, c, d, e) {
  const values = [a, b, c, d, e];
  let hash = 2166136261;
  for (let i = 0; i < values.length; i++) {
    const value = Math.round(Number(values[i]) || 0);
    hash ^= value;
    hash = Math.imul(hash, 16777619);
    hash ^= hash >>> 15;
    hash = Math.imul(hash, 1274126177);
  }
  return normalizeSeed(hash >>> 0);
}

/**
 * L'endroit d'une zone, déduit de son seed seul : deux générations du même seed
 * retombent exactement au même endroit, donc sur le même relief. Un seed
 * différent donne un endroit différent (à 1/200 000 près).
 *
 * @returns {number[]} `[x, y, z]` dans `GEN.range`
 */
export function spotForSeed(seed) {
  const value = normalizeSeed(seed);
  const range = GEN.range || {};
  const pick = function (axis, salt) {
    const span = Array.isArray(range[axis]) ? range[axis] : [0, 0];
    const min = Number(span[0]) || 0;
    const max = Number(span[1]) || 0;
    return Math.round(min + hash2D(value, salt, 7919) * (max - min));
  };
  return [pick("x", 1), pick("y", 2), pick("z", 3)];
}

/**
 * L'endroit d'une map qui arrive dans un lobby où elle n'a jamais été
 * construite : un point tiré de ses propres données (son seed et son id), et
 * assez loin des zones que ce lobby connaît déjà pour ne pas leur marcher
 * dessus. Deux lobbies différents, ayant donc des zones différentes, posent la
 * même map à deux endroits différents — c'est le « faux virus » : chaque lobby
 * attrape les maps des joueurs qui passent, chacune à sa place.
 *
 * Le calcul est **déterministe** : même map, même liste de zones prises, même
 * point. Pas de `Math.random`, sinon deux reconstructions du même monde
 * donneraient deux endroits.
 *
 * @param {number|string} seed
 * @param {string} [id] l'identifiant de la map (deux maps du même seed ne
 *   doivent pas atterrir au même endroit)
 * @param {Array<{spot:number[], size?:number}>} [taken] les zones déjà placées
 * @param {{gap?:number}} [options] marge entre deux zones, en blocs
 * @returns {number[]} `[x, y, z]`
 */
export function spotForMap(seed, id, taken, options) {
  const gap = Math.max(0, Number(options && options.gap) || 0);
  const takenList = Array.isArray(taken) ? taken : [];
  const value = normalizeSeed(typeof seed === "string" ? seedFromText(seed) : seed);
  const base = mixSeeds(value, seedFromText(String(id || "map")), takenList.length, 7, 613);
  for (let attempt = 0; attempt < 48; attempt++) {
    const spot = spotForSeed(mixSeeds(base, attempt + 1, 1031, 0, 0));
    if (!spotTooClose(spot, takenList, gap)) return spot;
  }
  /* 48 essais et toujours pas de place : le monde est saturé. Le dernier point
   * fera l'affaire — deux zones qui se touchent valent mieux qu'une map
   * impossible à poser. */
  return spotForSeed(base);
}

/**
 * Deux zones se marchent-elles dessus ? On compare les carrés de leur centre,
 * dans le plan horizontal : deux zones à la même colonne mais à des hauteurs
 * différentes se chevaucheraient quand même en vue aérienne, et le joueur ne
 * saurait plus laquelle il foule.
 */
export function spotTooClose(spot, taken, gap) {
  if (!Array.isArray(spot) || spot.length < 3) return true;
  const list = Array.isArray(taken) ? taken : [];
  for (let i = 0; i < list.length; i++) {
    const other = list[i] && Array.isArray(list[i].spot) ? list[i].spot : null;
    if (!other) continue;
    const reach = gap + (Math.max(0, Number(list[i].size) || 0)) / 2;
    if (Math.abs(Number(other[0]) - spot[0]) < reach && Math.abs(Number(other[2]) - spot[2]) < reach) return true;
  }
  return false;
}

/**
 * Le plan complet d'une zone, à partir du seul seed (et de sa taille) :
 * l'endroit, le relief, tout. C'est LA fonction qui définit une map — deux
 * appels avec les mêmes arguments donnent le même monde, bloc pour bloc.
 *
 * @param {number|string} seed
 * @param {number} [size]
 * @param {number[]} [centre] l'endroit choisi par le lobby (voir
 *   `spotForMap`) ; sans lui, l'endroit vient du seed seul
 * @returns {object} plan (voir `createPlan`)
 */
export function planForSeed(seed, size, centre) {
  const value = typeof seed === "string" ? seedFromText(seed) : normalizeSeed(seed);
  const spot = Array.isArray(centre) && centre.length >= 3 ? centre : spotForSeed(value);
  return createPlan({ seed: value, centre: spot, size: size });
}

/* ------------------------------------------------------------------ *
 * Plan
 * ------------------------------------------------------------------ */

/**
 * La grandeur des collines d'une zone : `amplitude` blocs de haut, `waves`
 * collines en travers.
 *
 * `GEN.hills` est réglé pour une zone de 128 blocs ; on met les deux à
 * l'échelle de la zone demandée. Les deux EN MÊME TEMPS, c'est ce qui garde la
 * pente identique (un bloc de dénivelé par bloc de distance, jamais plus) tout
 * en donnant au terrain de 256 des collines deux fois plus hautes et deux fois
 * plus nombreuses : de vraies collines, pas un plateau.
 *
 * @param {number} size
 * @returns {{amplitude:number, waves:number}}
 */
export function reliefShape(size) {
  const factor = clamp((Number(size) || Number(GEN.size) || 128) / 128, 0.5, 4);
  return {
    /* L'amplitude suit la taille, donc la pente reste la même partout ; le
     * nombre de collines, lui, ne change pas : deux grandes collines sur un
     * terrain de 256, deux petites sur une zone de test. Une zone de test garde
     * tout de même deux blocs de relief : plate, elle n'aurait plus rien à
     * voir. */
    amplitude: clamp(Math.round((Number(GEN.hills.amplitude) || 4) * factor), 2, 12),
    waves: Math.max(1, Number(GEN.hills.waves) || 2),
  };
}

/**
 * Décrit une zone : un carré de `size` blocs centré sur `centre`, dont la
 * surface ondule de 0 à `plan.amplitude` blocs, et qui porte parfois un ou deux
 * lacs (`plan.lakes`).
 *
 * @param {{seed:number, centre:number[], size?:number}} options
 * @returns {object} plan (coordonnées monde, en blocs)
 */
export function createPlan(options) {
  const seed = Math.round(Number(options && options.seed) || 1);
  const centre = options && Array.isArray(options.centre) ? options.centre : [0, 0, 0];
  const size = clamp(Math.round(Number(options && options.size) || GEN.size), GEN.minSize, GEN.maxSize);
  const half = Math.floor(size / 2);
  const centreX = Math.round(centre[0]);
  const centreY = Math.round(centre[1]);
  const centreZ = Math.round(centre[2]);
  const shape = reliefShape(size);

  const plan = {
    seed,
    size,
    centre: [centreX, centreY, centreZ],
    minX: centreX - half,
    maxX: centreX + half,
    minZ: centreZ - half,
    maxZ: centreZ + half,
    half,
    /* Le Y choisi au hasard est le pied des collines : la surface est entre
     * `baseY` et `baseY + amplitude`. */
    baseY: centreY,
    /* Le relief de CETTE zone (voir `reliefShape`). */
    amplitude: shape.amplitude,
    waves: shape.waves,
    /* Fréquence du bruit : `waves` collines en travers de la zone. */
    scale: Math.max(0.001, shape.waves / Math.max(8, size)),
    /* Rempli juste après : les lacs ont besoin du relief pour connaître leur
     * niveau d'eau. */
    lakes: [],
  };
  plan.lakes = lakesInPlan(plan);
  return plan;
}

/** L'amplitude d'un plan (celle du plan, sinon celle de la config). */
function amplitudeOf(plan) {
  const own = Number(plan && plan.amplitude);
  if (Number.isFinite(own) && own >= 0) return own;
  return Math.max(0, Number(GEN.hills.amplitude) || 0);
}

/** Hauteur (relative au Y du plan) d'une colonne : 0 → `plan.amplitude`. */
export function reliefAt(plan, x, z) {
  const value = fractalNoise(x, z, plan.seed, plan.scale, GEN.hills.octaves);
  return Math.round(value * amplitudeOf(plan));
}

/** Y de la surface (le bloc sur lequel on marche) d'une colonne. */
export function heightAt(plan, x, z) {
  return plan.baseY + reliefAt(plan, x, z);
}

/* ------------------------------------------------------------------ *
 * Les lacs
 * ------------------------------------------------------------------ */

/**
 * Les lacs d'une zone : aucun, un, ou deux. Un tirage sur le seed décide S'IL Y
 * EN A (`GEN.lakes.chance`) ; le reste — place, rayon, niveau — est tiré du
 * même seed, donc le même seed donne toujours les mêmes lacs.
 *
 * Le niveau de l'eau est posé **un bloc sous le point le plus bas du rivage** :
 * l'eau ne peut donc pas déborder, quel que soit le relief. Le lit descend
 * `GEN.lakes.depth` blocs plus bas, et tout ce qui est sous l'eau est du sable
 * (`GEN.blocks.sand`) : le sable remonte jusqu'à la surface, pas seulement sur
 * la dernière couche.
 *
 * @param {object} plan
 * @returns {Array<object>}
 */
export function lakesInPlan(plan) {
  const settings = GEN.lakes || {};
  const chance = clamp(settings.chance === undefined ? 0 : Number(settings.chance), 0, 1);
  if (!(chance > 0)) return [];
  /* Une zone de test (48, 64, 96) est trop petite pour un lac : on y garde un
   * terrain sec, où le joueur arrive toujours au sec. */
  if (plan.size < 128) return [];
  if (hash2D(plan.seed, 3, 991) > chance) return [];
  const count = 1 + Math.floor(hash2D(plan.seed, 5, 997) * Math.max(1, Math.round(Number(settings.max) || 1)));
  const radiusRange = Array.isArray(settings.radius) ? settings.radius : [14, 30];
  const minRadius = Math.max(4, Math.round(Number(radiusRange[0]) || 14));
  const maxRadius = Math.max(minRadius, Math.round(Number(radiusRange[1]) || minRadius));
  const depth = Math.max(1, Math.round(Number(settings.depth) || 2));
  const shore = Math.max(1, Math.round(Number(settings.shore) || 2));
  const lakes = [];

  for (let i = 0; i < count; i++) {
    const angle = hash2D(plan.seed, 11 + i, 431) * Math.PI * 2;
    const radius = clamp(
      Math.round(minRadius + hash2D(plan.seed, 19 + i, 437) * (maxRadius - minRadius)),
      4,
      Math.max(4, plan.half - 16),
    );
    /* Le lac reste loin du centre — c'est là que le joueur arrive — et ne sort
     * jamais de la zone. */
    const nearest = radius + 16;
    const farthest = Math.max(nearest, Math.min(0.42 * plan.size, plan.half - radius - 8));
    const drawn = (0.2 + 0.22 * hash2D(plan.seed, 17 + i, 433)) * plan.size;
    const reach = clamp(drawn, nearest, farthest);
    const cx = Math.round(plan.centre[0] + Math.cos(angle) * reach);
    const cz = Math.round(plan.centre[2] + Math.sin(angle) * reach);
    /* Le rivage : le point le plus bas de ce qui entoure le lac. L'eau se pose
     * un bloc en dessous, elle ne peut pas passer par-dessus. */
    let lowest = Infinity;
    for (let step = 0; step < 24; step++) {
      const theta = (step / 24) * Math.PI * 2;
      const rx = Math.round(cx + Math.cos(theta) * (radius + shore + 1));
      const rz = Math.round(cz + Math.sin(theta) * (radius + shore + 1));
      if (rx < plan.minX || rx > plan.maxX || rz < plan.minZ || rz > plan.maxZ) continue;
      lowest = Math.min(lowest, heightAt(plan, rx, rz));
    }
    if (!Number.isFinite(lowest)) continue;
    const level = lowest - 1;
    /* Deux lacs qui se touchent se ressembleraient à une seule flaque : on
     * garde le premier. */
    let clashes = false;
    for (let j = 0; j < lakes.length; j++) {
      if (Math.hypot(lakes[j].x - cx, lakes[j].z - cz) < lakes[j].radius + radius + shore * 2 + 2) clashes = true;
    }
    if (clashes) continue;
    lakes.push({
      x: cx,
      z: cz,
      radius,
      wobble: clamp(Number(settings.wobble === undefined ? 0.18 : settings.wobble), 0, 1),
      shore,
      depth,
      seed: mixSeeds(plan.seed, cx, cz, i + 1, 613),
      /* Le bloc de surface de l'eau (le dernier bloc d'eau, pas le premier). */
      level,
      /* Le bloc de surface du lit. */
      bed: level - depth,
    });
  }
  return lakes;
}

/**
 * Le lac qui couvre une colonne, et à quelle distance de son centre.
 * `null` quand la colonne est du terrain sec.
 *
 * @returns {{lake:object, distance:number, shore:boolean}|null}
 */
export function lakeAt(plan, x, z) {
  const lakes = plan && plan.lakes;
  if (!Array.isArray(lakes) || !lakes.length) return null;
  for (let i = 0; i < lakes.length; i++) {
    const lake = lakes[i];
    const dx = x - lake.x;
    const dz = z - lake.z;
    const distance = Math.sqrt(dx * dx + dz * dz);
    if (distance > lake.radius * (1 + lake.wobble) + lake.shore + 1) continue;
    const allowed = organicRadius(lake.radius, Math.atan2(dz, dx), lake.wobble, lake.seed);
    if (distance <= allowed) return { lake: lake, distance: distance, shore: false };
    if (distance <= allowed + lake.shore) return { lake: lake, distance: distance, shore: true };
  }
  return null;
}

/**
 * La case (x, z) de la zone : du rough avec sa végétation, une plage à la
 * hauteur de l'eau autour d'un lac, ou le lit d'un lac (du sable, sous
 * `depth` blocs d'eau).
 *
 * @returns {{kind:string, y:number, block:string, vegetation:boolean, water:number}}
 *   `y` = le bloc de surface (le sable du lit dans l'eau), `water` = le bloc
 *   de surface de l'eau (0 quand la colonne est sèche).
 */
export function cellAt(plan, x, z) {
  const near = lakeAt(plan, x, z);
  if (near && !near.shore) {
    const lake = near.lake;
    return {
      kind: "water",
      y: lake.bed,
      block: GEN.blocks.sand,
      vegetation: false,
      water: lake.level,
    };
  }
  if (near && near.shore) {
    /* La plage : à la hauteur de l'eau, donc une marche d'un bloc au bord au
     * lieu d'une falaise. Une case de plage plus basse que l'eau est noyée —
     * et sous l'eau, c'est du sable, comme le lit. */
    const y = Math.min(heightAt(plan, x, z), near.lake.level);
    const drowned = y < near.lake.level;
    return {
      kind: drowned ? "water" : "shore",
      y: y,
      block: drowned ? GEN.blocks.sand : GEN.blocks.rough,
      vegetation: !drowned,
      water: drowned ? near.lake.level : 0,
    };
  }
  return {
    kind: "rough",
    y: heightAt(plan, x, z),
    block: GEN.blocks.rough,
    vegetation: true,
    water: 0,
  };
}

/* ------------------------------------------------------------------ *
 * Les arbres
 * ------------------------------------------------------------------ */

/**
 * Les arbres d'une zone : **des bosquets, pas une forêt**. Rien n'est tiré au
 * sort au moment de planter — tout vient du seed.
 *
 * Une grille de `groveGap` blocs (50) ; une case sur vingt reste vide
 * (`groveChance`, 0.95). Dans chaque case retenue : un centre tiré par le hash, puis
 * `groveCount` arbres semés dans un disque de `groveRadius` autour de ce
 * centre, à `minGap` blocs les uns des autres. C'est ce qui fait un bosquet —
 * serré — au milieu d'une zone vide, comme sur un vrai parcours.
 *
 * `clearing` garde un rond vide au centre : c'est là que le joueur arrive. Ni
 * l'eau ni la plage ne portent d'arbre.
 *
 * Même seed = même forêt, au bloc près : les arbres font partie du terrain.
 *
 * @param {object} plan
 * @returns {Array<{x:number, z:number, y:number, height:number, log:string, leaves:string}>}
 */
export function treesInPlan(plan) {
  const settings = GEN.trees || {};
  const species = Array.isArray(settings.species) ? settings.species : [];
  if (!species.length) return [];
  const gap = Math.max(10, Math.round(Number(settings.groveGap) || 50));
  const chance = clamp(settings.groveChance === undefined ? 0.95 : Number(settings.groveChance), 0, 1);
  const radius = Math.max(1, Math.round(Number(settings.groveRadius) || 6));
  const minGap = Math.max(1, Math.round(Number(settings.minGap) || 3));
  const minGap2 = minGap * minGap;
  const count = Array.isArray(settings.groveCount) ? settings.groveCount : [4, 5];
  const minCount = Math.max(1, Math.round(Number(count[0]) || 4));
  const maxCount = Math.max(minCount, Math.round(Number(count[1]) || minCount));
  const minTrunk = Math.max(1, Math.round(Number(settings.minTrunk) || 1));
  const maxTrunk = Math.max(minTrunk, Math.round(Number(settings.maxTrunk) || minTrunk));
  const clearing = Math.max(0, Math.round(Number(settings.clearing) || 0));
  const centre = Array.isArray(plan.centre) ? plan.centre : [0, 0, 0];
  const trees = [];

  /* Une case de la grille à bosquets : son centre, et ses arbres. */
  const grove = function (gx, gz, slackX, slackZ) {
    if (hash2D(gx, gz, plan.seed + 101) > chance) return;
    /* Le centre reste à `radius` blocs du bord de sa case (et une case de plus
     * ne peut pas le déplacer) : deux bosquets voisins ne se marchent pas
     * dessus. */
    const cx = gx + Math.round((hash2D(gx, gz, plan.seed + 202) * 2 - 1) * slackX);
    const cz = gz + Math.round((hash2D(gx, gz, plan.seed + 303) * 2 - 1) * slackZ);
    const wanted = minCount + Math.floor(hash2D(gx, gz, plan.seed + 404) * (maxCount - minCount + 1));
    const drawn = [];
    /* `wanted` arbres, mais une place peut être prise par l'eau, le rond
     * d'arrivée ou un voisin : on tire quelques positions de plus avant de
     * renoncer. */
    for (let attempt = 0; attempt < wanted * 8 && drawn.length < wanted; attempt++) {
      const spin = hash2D(gx + attempt, gz, plan.seed + 505) * Math.PI * 2;
      /* Racine du rayon : les arbres se serrent au centre du bosquet. */
      const reach = Math.sqrt(hash2D(gx, gz + attempt, plan.seed + 606)) * radius;
      const x = Math.round(cx + Math.cos(spin) * reach);
      const z = Math.round(cz + Math.sin(spin) * reach);
      if (x < plan.minX || x > plan.maxX || z < plan.minZ || z > plan.maxZ) continue;
      if (drawn.some((tree) => (tree.x - x) * (tree.x - x) + (tree.z - z) * (tree.z - z) < minGap2)) continue;
      if (clearing > 0 && Math.max(Math.abs(x - centre[0]), Math.abs(z - centre[2])) <= clearing) continue;
      /* Ni dans l'eau ni sur la plage : un arbre au fond d'un lac, non. */
      const cell = cellAt(plan, x, z);
      if (cell.water > 0 || cell.kind === "shore") continue;
      const kind = species[Math.min(species.length - 1, Math.floor(hash2D(x, z, plan.seed + 707) * species.length))];
      const height = minTrunk + Math.floor(hash2D(x, z, plan.seed + 808) * (maxTrunk - minTrunk + 1));
      drawn.push({
        x: x,
        z: z,
        y: cell.y,
        height: Math.min(maxTrunk, Math.max(minTrunk, height)),
        log: kind.log,
        leaves: kind.leaves,
      });
    }
    for (let i = 0; i < drawn.length; i++) trees.push(drawn[i]);
  };

  /* Les cases sont réparties sur toute la zone (pas de grille qui déborde du
   * bord) : 256 sur `groveGap` = 50 donne 5 × 5 cases de 51 blocs. */
  const width = plan.maxX - plan.minX + 1;
  const depth = plan.maxZ - plan.minZ + 1;
  const across = Math.max(1, Math.round(width / gap));
  const down = Math.max(1, Math.round(depth / gap));
  const stepX = width / across;
  const stepZ = depth / down;
  const slackX = Math.max(0, stepX / 2 - radius - 1);
  const slackZ = Math.max(0, stepZ / 2 - radius - 1);
  for (let i = 0; i < across; i++) {
    const gx = plan.minX + Math.round((i + 0.5) * stepX);
    for (let j = 0; j < down; j++) {
      grove(gx, plan.minZ + Math.round((j + 0.5) * stepZ), slackX, slackZ);
    }
  }
  return trees;
}

/**
 * Les rectangles d'un arbre, dans l'ordre où ils se posent :
 *
 *   le tronc            1 → 3 blocs au-dessus du sol ;
 *   deux couches 5×2×5  centrées sur le tronc ;
 *   une couche 3×1×3    centrée ;
 *   la croix            `010 / 111 / 010` au sommet.
 *
 * `options.only` = `"leaves"` ou `"trunk"` : on plante toutes les feuilles
 * avant tous les troncs, sinon le feuillage d'un voisin avale le tronc du
 * suivant (les arbres sont serrés, leurs houppiers se recouvrent).
 *
 * @param {object} tree
 * @param {{only?:string}} [options]
 * @returns {{p1:number[], p2:number[], block:string, cost:number}[]}
 */
export function treeRects(tree, options) {
  const only = (options && options.only) || "all";
  const x = Math.round(Number(tree && tree.x) || 0);
  const z = Math.round(Number(tree && tree.z) || 0);
  const y = Math.round(Number(tree && tree.y) || 0);
  const height = Math.max(1, Math.round(Number(tree && tree.height) || 1));
  const top = y + height;
  const out = [];

  const rect = function (x1, y1, z1, x2, y2, z2, block) {
    out.push({
      p1: [x1, y1, z1],
      p2: [x2, y2, z2],
      block: block,
      cost: (Math.abs(x2 - x1) + 1) * (Math.abs(y2 - y1) + 1) * (Math.abs(z2 - z1) + 1),
    });
  };

  if (only !== "leaves") rect(x, y + 1, z, x, top, z, tree.log);
  if (only === "trunk") return out;

  rect(x - 2, top + 1, z - 2, x + 2, top + 1, z + 2, tree.leaves);
  rect(x - 2, top + 2, z - 2, x + 2, top + 2, z + 2, tree.leaves);
  rect(x - 1, top + 3, z - 1, x + 1, top + 3, z + 1, tree.leaves);
  rect(x - 1, top + 4, z, x + 1, top + 4, z, tree.leaves);
  rect(x, top + 4, z - 1, x, top + 4, z - 1, tree.leaves);
  rect(x, top + 4, z + 1, x, top + 4, z + 1, tree.leaves);
  return out;
}

/** Le bloc le plus haut d'un arbre (pour réserver le bon chunk). */
export function treeTop(tree) {
  const y = Math.round(Number(tree && tree.y) || 0);
  const height = Math.max(1, Math.round(Number(tree && tree.height) || 1));
  return y + height + 4;
}

/* ------------------------------------------------------------------ *
 * Disques organiques (les tabliers du départ et du trou)
 * ------------------------------------------------------------------ */

/**
 * Rayon d'un disque organique dans une direction : le rayon demandé, modulé
 * par deux cosinus déphasés — un cercle « un peu modifié aléatoirement », pas
 * une patate.
 */
export function organicRadius(radius, angle, wobble, seed) {
  const amount = clamp(Number(wobble) || 0, 0, 1);
  const wave = Math.cos(angle * 3 + seed * 0.7) * 0.5 + Math.cos(angle * 5 - seed * 0.3) * 0.5;
  return Math.max(1, radius * (1 + wave * amount));
}

/**
 * Les colonnes d'un disque organique, au sol (x, z). Utilisé pour peindre un
 * tablier d'herbe ou le green : on remplace la surface, on ne la déplace pas.
 *
 * @returns {number[][]} liste de `[x, z]`
 */
export function discCells(x0, z0, radius, wobble, seed) {
  const output = [];
  const r = Math.max(1, Number(radius) || 1);
  const cx = Math.round(Number(x0) || 0);
  const cz = Math.round(Number(z0) || 0);
  const limit = Math.ceil(r * (1 + clamp(Number(wobble) || 0, 0, 1))) + 1;
  for (let x = cx - limit; x <= cx + limit; x++) {
    for (let z = cz - limit; z <= cz + limit; z++) {
      const dx = x - cx;
      const dz = z - cz;
      const distance = Math.sqrt(dx * dx + dz * dz);
      if (distance === 0) {
        output.push([x, z]);
        continue;
      }
      const allowed = organicRadius(r, Math.atan2(dz, dx), wobble, seed);
      if (distance <= allowed) output.push([x, z]);
    }
  }
  return output;
}

/* ------------------------------------------------------------------ *
 * Le chemin qui relie le départ au green
 * ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ *
 * Les modes du parcours
 * ------------------------------------------------------------------ */

/**
 * Les six modes que le joueur peut appliquer à une map : trois formes
 * (ligne, slalom, tourbillon) × deux largeurs (normale, large).
 *
 * La forme est le tracé de la bande qui relie le départ au green, la largeur
 * son épaisseur (`GEN.pads.pathHalfWidth` ou `pathHalfWidthLarge`). Un mode
 * remplace TOUT le parcours : chaque trou est retracé, l'ancien effacé.
 */
export const PATH_MODES = [
  { id: "narrow-line", label: "Narrow Line", shape: "line", width: "narrow" },
  { id: "normal-line", label: "Normal Line", shape: "line", width: "normal" },
  { id: "large-line", label: "Large Line", shape: "line", width: "large" },
  { id: "normal-curve", label: "Normal Curve", shape: "curve", width: "normal" },
  { id: "large-curve", label: "Large Curve", shape: "curve", width: "large" },
  { id: "normal-s", label: "Normal S", shape: "s", width: "normal" },
  { id: "large-s", label: "Large S", shape: "s", width: "large" },
  { id: "normal-slalom", label: "Normal Slalom", shape: "slalom", width: "normal" },
  { id: "large-slalom", label: "Large Slalom", shape: "slalom", width: "large" },
  { id: "normal-zigzag", label: "Normal Zigzag", shape: "zigzag", width: "normal" },
  { id: "large-zigzag", label: "Large Zigzag", shape: "zigzag", width: "large" },
  { id: "normal-whirl", label: "Normal Whirl", shape: "whirl", width: "normal" },
  { id: "large-whirl", label: "Large Whirl", shape: "whirl", width: "large" },
];

/** Le mode par défaut d'une map neuve. */
export const DEFAULT_PATH_MODE = "normal-line";

/** Le mode qui porte cet identifiant, ou null. */
export function pathMode(id) {
  const key = String(id || "");
  for (let i = 0; i < PATH_MODES.length; i++) {
    if (PATH_MODES[i].id === key) return PATH_MODES[i];
  }
  return null;
}

/**
 * Une largeur en blocs : « narrow » est un sentier, « large » une autoroute.
 * Toute autre valeur (ou aucune) donne la largeur normale.
 */
export function pathHalfWidthOf(width) {
  const normal = Math.max(1, Math.round(Number(GEN.pads.pathHalfWidth) || 4));
  if (width === "narrow") {
    return Math.max(1, Math.round(Number(GEN.pads.pathHalfWidthNarrow) || Math.max(1, normal - 2)));
  }
  if (width === "large") {
    return Math.max(normal + 1, Math.round(Number(GEN.pads.pathHalfWidthLarge) || normal * 2));
  }
  return normal;
}

/** Le libellé d'un mode (ou d'une ancienne allure, pour les messages). */
export function pathLabel(id) {
  const mode = pathMode(id);
  if (mode) return mode.label;
  if (id === "curve") return "curved";
  if (id === "s") return "S-shaped";
  if (id === "straight") return "straight";
  return "auto";
}

/** Les trois allures possibles du chemin. */
export const PATH_STYLES = ["straight", "curve", "s"];

/** L'allure tirée pour un seed donné (une par trou, mais reproductible). */
export function pathStyle(seed) {
  const value = hash2D(Math.round(Number(seed) || 1), 7, 1337);
  return PATH_STYLES[Math.min(PATH_STYLES.length - 1, Math.floor(value * PATH_STYLES.length))];
}

/**
 * Les colonnes du chemin qui relie deux points — le départ et le green.
 *
 * C'est ce qui fait un vrai parcours : la forme du chemin change à chaque
 * trou, et elle dépend uniquement des deux positions choisies par le joueur.
 * Trois allures, tirées au sort :
 *
 * Trois allures historiques, tirées du seed quand aucun mode n'est choisi :
 *
 *   straight  la ligne droite ;
 *   curve     un arc qui bombe d'un côté (côté et amplitude tirés au sort) ;
 *   s         une sinusoïde : le chemin serpente deux fois.
 *
 * Et trois formes de mode (`PATH_MODES`), choisies par le joueur :
 *
 *   line      la ligne droite, large ou non ;
 *   slalom    trois virages alternés, comme un slalom ;
 *   whirl     un tourbillon : le chemin décrit une boucle complète autour de
 *             l'axe départ → green (rayon tiré du seed, nombre de tours déduit
 *             de la largeur), et non une vague de plus en plus large — sans
 *             quoi la bande balayée ne serait qu'une tache.
 *
 * Le chemin est une bande de `2 × halfWidth + 1` blocs de large, avec des
 * extrémités arrondies, qui s'arrête `trimEnd` blocs avant l'arrivée pour
 * rejoindre l'anneau d'herbe autour du green sans le recouvrir.
 *
 * @param {number[]} from `[x, z]`
 * @param {number[]} to `[x, z]`
 * @param {{seed?:number, halfWidth?:number, trimEnd?:number, mode?:string}} [options]
 *   `mode` = l'identifiant d'un `PATH_MODES` ; sans mode, l'allure vient du seed
 * @returns {number[][]} liste de `[x, z]`
 */
export function pathCells(from, to, options) {
  const start = Array.isArray(from) ? from : [0, 0];
  const end = Array.isArray(to) ? to : [0, 0];
  const seed = Math.round(Number(options && options.seed) || 1);
  const mode = pathMode(options && options.mode);
  const halfWidth = Math.max(
    1,
    Math.round(
      Number(options && options.halfWidth) || (mode ? pathHalfWidthOf(mode.width) : GEN.pads.pathHalfWidth) || 3,
    ),
  );
  const trimEnd = Math.max(0, Number(options && options.trimEnd) || 0);

  const dx = end[0] - start[0];
  const dz = end[1] - start[1];
  const length = Math.sqrt(dx * dx + dz * dz);
  const usable = length - trimEnd;
  if (!(usable > halfWidth * 2)) return [];

  const ux = dx / length;
  const uz = dz / length;
  /* La normale au chemin : c'est dans cette direction que le trait bombe. */
  const nx = -uz;
  const nz = ux;

  const style = mode ? mode.shape : pathStyle(seed);
  const spread = hash2D(seed, 11, 99);
  const sign = hash2D(seed, 13, 77) < 0.5 ? -1 : 1;
  /* L'amplitude de chaque forme : une ligne ne bouge pas, l'arc et le S
   * s'écartent franchement, le slalom un peu, le zigzag reste serré (ses
   * virages sont nombreux et courts). */
  let amp = 0;
  if (style === "curve") amp = 0.2 * usable;
  else if (style === "s") amp = 0.16 * usable;
  else if (style === "slalom") amp = (0.14 + spread * 0.16) * usable;
  else if (style === "zigzag") amp = 0.14 * usable;
  /* Le tourbillon : un tour complet sur lui-même, comme une boucle de
   * montagnes russes. La boucle est un cercle de rayon `whirlRadius` tangent à
   * l'axe au milieu du trou ; son intérieur (rayon `r - halfWidth`) doit rester
   * vide, sinon la boucle n'est qu'une tache. */
  const whirlRadius = Math.max(halfWidth + 4, Math.min(0.46 * usable, halfWidth * 2.9));
  /* Part du trajet passée dans la boucle : le reste est de la ligne droite. */
  const whirlSpan = 0.44;

  const cells = [];
  const seen = new Set();
  const steps = Math.max(2, Math.ceil(usable));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const along = t * usable;
    let lateral = 0;
    let axial = 0;
    if (style === "curve") lateral = sign * amp * Math.sin(Math.PI * t);
    else if (style === "s") lateral = sign * amp * Math.sin(2 * Math.PI * t);
    /* Le slalom : trois virages alternés (droite, gauche, droite). */
    else if (style === "slalom") lateral = sign * amp * Math.sin(3 * Math.PI * t);
    /* Le zigzag : cinq diagonales et des angles francs (une onde triangulaire,
     * pas une sinusoïde). Décalé d'un quart de période pour partir et arriver
     * SUR l'axe du trou. */
    else if (style === "zigzag") {
      const phase = (t * 5 + 0.25) % 1;
      lateral = sign * amp * (phase < 0.5 ? phase * 4 - 1 : 3 - phase * 4);
    }
    else if (style === "whirl") {
      /* Départ et arrivée en ligne droite, boucle d'un tour au milieu : le
       * chemin entre dans la boucle par la tangente, en fait le tour, et en
       * ressort au même point. */
      const mid = usable / 2;
      const edge = (1 - whirlSpan) / 2;
      if (t < edge) {
        axial = (t / edge) * mid - along;
      } else if (t > 1 - edge) {
        axial = mid + ((t - (1 - edge)) / edge) * (usable - mid) - along;
      } else {
        const spin = ((t - edge) / whirlSpan) * 2 * Math.PI * sign;
        axial = mid + whirlRadius * Math.sin(spin) - along;
        lateral = whirlRadius * (1 - Math.cos(spin));
      }
    }

    const reach = along + axial;
    const cx = start[0] + ux * reach + nx * lateral;
    const cz = start[1] + uz * reach + nz * lateral;

    /* Un disque de rayon `halfWidth` à chaque pas : les disques se recouvrent
     * et donnent une bande continue, avec des bouts arrondis. */
    for (let ox = -halfWidth; ox <= halfWidth; ox++) {
      for (let oz = -halfWidth; oz <= halfWidth; oz++) {
        if (ox * ox + oz * oz > halfWidth * halfWidth) continue;
        const x = Math.round(cx + ox);
        const z = Math.round(cz + oz);
        const key = x + "," + z;
        if (seen.has(key)) continue;
        seen.add(key);
        cells.push([x, z]);
      }
    }
  }
  return cells;
}

/* ------------------------------------------------------------------ *
 * Rectangles
 * ------------------------------------------------------------------ */

/**
 * Les rectangles d'une ligne `z`, groupés par hauteur ET par matière.
 *
 * Un rect de sol fait `thick` blocs d'épaisseur (de `y - thick + 1` à `y`) :
 * la zone flotte, deux couches suffisent et coûtent deux fois moins qu'un
 * remplissage massif. La végétation est un rect de plus, à `y + 1`, et l'eau
 * d'un lac un autre, de `y + 1` au niveau de l'eau.
 *
 * Une ligne « à plat » (une plage, un lit de lac, une colline douce) donne donc
 * UN rectangle par matière au lieu d'un par colonne.
 *
 * @returns {{p1:number[], p2:number[], block:string, cost:number}[]}
 */
export function rowRects(plan, z) {
  const thick = Math.max(1, Math.round(Number(GEN.thick) || 1));
  const maxRect = Math.max(1, Math.round(Number(GEN.budget.maxRectBlocks) || 360));
  const water = GEN.blocks.water || "Water";
  const rects = [];
  let run = null;

  const flush = function () {
    if (!run) return;
    let start = run.start;
    while (start <= run.end) {
      const end = Math.min(run.end, start + Math.max(1, Math.floor(maxRect / thick)) - 1);
      const length = end - start + 1;
      rects.push({
        p1: [start, run.y - thick + 1, z],
        p2: [end, run.y, z],
        block: run.block,
        cost: length * thick,
      });
      if (run.vegetation) {
        rects.push({
          p1: [start, run.y + 1, z],
          p2: [end, run.y + 1, z],
          block: GEN.blocks.vegetation,
          cost: length,
        });
      }
      if (run.water > run.y) {
        rects.push({
          p1: [start, run.y + 1, z],
          p2: [end, run.water, z],
          block: water,
          cost: length * (run.water - run.y),
        });
      }
      start = end + 1;
    }
    run = null;
  };

  for (let x = plan.minX; x <= plan.maxX; x++) {
    const cell = cellAt(plan, x, z);
    const same = run && run.y === cell.y && run.block === cell.block && run.vegetation === cell.vegetation && run.water === cell.water;
    if (same) {
      run.end = x;
    } else {
      flush();
      run = { start: x, end: x, y: cell.y, block: cell.block, vegetation: cell.vegetation, water: cell.water };
    }
  }
  flush();
  return rects;
}

/** Nombre de cases de la zone (hors épaisseur). */
export function cellCount(plan) {
  return (plan.maxX - plan.minX + 1) * (plan.maxZ - plan.minZ + 1);
}

/**
 * Flux de rectangles, ligne par ligne, sans tout matérialiser : une zone de
 * 192 × 192 ferait des dizaines de milliers d'objets, inutile de les garder.
 */
export function createStream(plan) {
  let z = plan.minZ;
  let pending = [];
  return {
    get done() {
      return z > plan.maxZ && pending.length === 0;
    },
    next() {
      while (pending.length === 0) {
        if (z > plan.maxZ) return null;
        pending = rowRects(plan, z);
        z++;
      }
      return pending.shift();
    },
  };
}

/* ------------------------------------------------------------------ *
 * Le parcours généré : les trous, et la route de chacun
 * ------------------------------------------------------------------ *
 * Plus de trous écrits à la main : `layoutForPlan` pose `GEN.course.holes`
 * départs et autant de greens sur un anneau, dans la zone, et donne à chacun sa
 * route. Trois choses en sortent, et rien d'autre :
 *
 *   la position du départ   [x, y, z] sur un sol sec, avec son Y réel ;
 *   la position du trou     idem ;
 *   le par                  estimé sur la LONGUEUR DE LA ROUTE (une route qui
 *                           serpente est plus longue que la ligne droite).
 *
 * La route, elle, n'est pas enregistrée : elle se recalcule à partir du seed et
 * des deux positions (`routePoints`), exactement comme l'herbe d'un trou
 * (`src/game/marks.js`). Une map transportée dans un autre lobby voit ses trous
 * se décaler, et sa route suit — rien à retenir, rien à exporter.
 */

/** Un point de l'anneau, en colonnes (x, z). */
function ringPoint(centre, radius, angle) {
  return [Math.round(centre[0] + Math.cos(angle) * radius), Math.round(centre[2] + Math.sin(angle) * radius)];
}

/**
 * Le premier sol SEC près d'un point : un départ ou un trou ne se pose jamais
 * dans l'eau ni sur une plage. On rentre dans les terres, quart de la distance
 * par quart, jusqu'à trouver de l'herbe.
 *
 * @returns {number[]|null} `[x, y, z]`, ou null si tout est noyé
 */
export function drySpot(plan, point) {
  let x = clamp(Math.round(point[0]), plan.minX + 3, plan.maxX - 3);
  let z = clamp(Math.round(point[1]), plan.minZ + 3, plan.maxZ - 3);
  for (let tries = 0; tries < 16; tries++) {
    const cell = cellAt(plan, x, z);
    if (!cell.water && cell.kind !== "shore") return [x, cell.y, z];
    if (Math.abs(x - plan.centre[0]) < 2 && Math.abs(z - plan.centre[2]) < 2) break;
    x = Math.round(x + (plan.centre[0] - x) * 0.25);
    z = Math.round(z + (plan.centre[2] - z) * 0.25);
  }
  return null;
}

/** Longueur d'une ligne brisée, en blocs. */
export function polylineLength(points) {
  const list = Array.isArray(points) ? points : [];
  let total = 0;
  for (let i = 1; i < list.length; i++) {
    total += Math.hypot(list[i][0] - list[i - 1][0], list[i][1] - list[i - 1][1]);
  }
  return total;
}

/**
 * Les points d'une route entre deux colonnes : un vrai tracé, celui d'un
 * parcours, et pas « un virage ou deux ».
 *
 * Autour de l'axe départ → trou, on pose `turns` points de passage alternés
 * (droite, gauche, droite…), dont l'écart varie fortement d'un virage à
 * l'autre : la route serpente franchement, revient sur l'axe, repart de l'autre
 * côté. Les extrémités restent SUR l'axe (`sin(π t)` s'annule en 0 et en 1),
 * donc la route sort du départ et entre dans le green bien droit.
 *
 * Les points sont ensuite reliés par une **spline de Catmull-Rom** (elle passe
 * par les points, contrairement à un lissage qui rabote les sommets) : ce sont
 * de grandes courbes, pas des angles, et l'ampleur des virages est conservée.
 *
 * @param {number[]} from `[x, z]`
 * @param {number[]} to `[x, z]`
 * @param {number} seed
 * @param {{turns?:number, sway?:number, plan?:object}} [options]
 *   `turns` = nombre de virages, `sway` = écart maximal (× la longueur du trou)
 * @returns {number[][]} au moins deux points, `[x, z]`
 */
export function routePoints(from, to, seed, options) {
  const start = [Number(from && from[0]) || 0, Number(from && from[1]) || 0];
  const end = [Number(to && to[0]) || 0, Number(to && to[1]) || 0];
  const value = Math.round(Number(seed) || 1);
  const settings = GEN.course || {};
  const positive = function (candidate, fallback) {
    const number = Number(candidate);
    return Number.isFinite(number) && number > 0 ? number : fallback;
  };

  const dx = end[0] - start[0];
  const dz = end[1] - start[1];
  const length = Math.hypot(dx, dz);
  if (!(length > 4)) return [start, end];

  const turnRange = Array.isArray(settings.turns) ? settings.turns : [5, 8];
  const swayRange = Array.isArray(settings.sway) ? settings.sway : [0.2, 0.34];
  const lowTurns = Math.max(2, Math.round(positive(turnRange[0], 5)));
  const highTurns = Math.max(lowTurns, Math.round(positive(turnRange[1], lowTurns)));
  const turns = clamp(
    Math.round(Number(options && options.turns) || lowTurns + hash2D(value, 3, 83) * (highTurns - lowTurns + 1)),
    lowTurns,
    highTurns,
  );
  const lowSway = positive(swayRange[0], 0.2);
  const highSway = Math.max(lowSway, positive(swayRange[1], lowSway));
  const sway = clamp(Number(options && options.sway) || lowSway + hash2D(value, 5, 89) * (highSway - lowSway), lowSway, highSway);

  const ux = dx / length;
  const uz = dz / length;
  const nx = -uz;
  const nz = ux;
  const amplitude = sway * length;
  const firstSide = hash2D(value, 1, 187) < 0.5 ? -1 : 1;

  /* Les points de passage : un côté par virage, un écart qui va de 45 % à
   * 100 % de l'amplitude, et un léger décalage le long de l'axe pour que deux
   * virages ne tombent jamais face à face. */
  const controls = [start];
  for (let i = 1; i < turns; i++) {
    const t = i / turns;
    const side = i % 2 === 0 ? firstSide : -firstSide;
    const reach = amplitude * (0.45 + 0.55 * hash2D(value, i, 193)) * Math.sin(Math.PI * t) * side;
    const along = t * length + (hash2D(value, i, 197) - 0.5) * 0.05 * length;
    controls.push([start[0] + ux * along + nx * reach, start[1] + uz * along + nz * reach]);
  }
  controls.push(end);

  /* Spline de Catmull-Rom : huit pas par segment. Les extrémités sont
   * dupliquées pour que la courbe démarre et finisse exactement dessus. */
  const point = function (index) {
    return controls[clamp(index, 0, controls.length - 1)];
  };
  const steps = 8;
  const points = [start];
  for (let i = 0; i < controls.length - 1; i++) {
    const p0 = point(i - 1);
    const p1 = point(i);
    const p2 = point(i + 1);
    const p3 = point(i + 2);
    for (let step = 1; step <= steps; step++) {
      const t = step / steps;
      const t2 = t * t;
      const t3 = t2 * t;
      const x = 0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
      const z = 0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
      points.push([x, z]);
    }
  }
  points[points.length - 1] = end;

  /* Le tracé ne sort jamais de la zone. */
  const plan = options && options.plan;
  if (plan && Number.isFinite(Number(plan.minX))) {
    const margin = 1;
    for (let i = 0; i < points.length; i++) {
      points[i][0] = clamp(points[i][0], plan.minX + margin, plan.maxX - margin);
      points[i][1] = clamp(points[i][1], plan.minZ + margin, plan.maxZ - margin);
    }
  }
  return points;
}

/**
 * Les colonnes d'une route : un disque de rayon `halfWidth` tous les demi-blocs
 * le long du tracé. Les disques se recouvrent, la bande est continue et ses
 * bords sont arrondis — un chemin, pas un escalier.
 *
 * @param {number[][]} points le tracé (voir `routePoints`)
 * @param {number} halfWidth demi-largeur du chemin, en blocs
 * @returns {number[][]} liste de `[x, z]`, sans doublon
 */
export function routeCells(points, halfWidth) {
  const list = Array.isArray(points) ? points : [];
  const width = Math.max(1, Math.round(Number(halfWidth) || 4));
  const cells = [];
  const seen = new Set();

  const stamp = function (cx, cz) {
    for (let ox = -width; ox <= width; ox++) {
      for (let oz = -width; oz <= width; oz++) {
        if (ox * ox + oz * oz > width * width) continue;
        const x = Math.round(cx + ox);
        const z = Math.round(cz + oz);
        const key = x + "," + z;
        if (seen.has(key)) continue;
        seen.add(key);
        cells.push([x, z]);
      }
    }
  };

  if (!list.length) return cells;
  stamp(list[0][0], list[0][1]);
  for (let i = 1; i < list.length; i++) {
    const a = list[i - 1];
    const b = list[i];
    const distance = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.ceil(distance / 0.5));
    for (let step = 1; step <= steps; step++) {
      const t = step / steps;
      stamp(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
    }
  }
  return cells;
}

/** Le par estimé d'un trou : `2 + longueur / coup de référence`, borné 3 → 7. */
export function parForLength(length, estimate) {
  const reach = Math.max(1, Number(estimate) || 55);
  return clamp(2 + Math.round((Number(length) || 0) / reach), 3, 7);
}

/**
 * Le parcours d'une zone : des trous posés sur un anneau, à la manière d'un
 * vrai golf — le départ d'un trou est à côté du green du précédent, ce qui fait
 * le tour de la map, et chaque trou a SA route, longue, qui serpente.
 *
 * Rien n'est tiré au moment de jouer : tout vient du seed du plan, donc une map
 * regénérée dans un autre monde a exactement les mêmes trous.
 *
 * @param {object} plan
 * @param {{count?:number, ring?:number}} [options]
 * @returns {Array<{tee:number[], hole:number[], par:number, route:number[][]}>}
 */
export function layoutForPlan(plan, options) {
  const settings = GEN.course || {};
  const count = clamp(Math.round(Number(options && options.count) || Number(settings.holes) || 3), 1, 6);
  const ring = clamp(Number(options && options.ring) || Number(settings.ring) || 0.68, 0.3, 0.95);
  const radius = Math.max(20, Math.round(plan.half * ring));
  const inset = Math.max(4, Math.round(Number(settings.inset) || 0));
  const greenRadius = Math.max(10, radius - inset);
  const estimate = Math.max(1, Number(settings.shotEstimate) || 55);
  const halfWidth = Math.max(1, Math.round(Number(settings.halfWidth) || 4));
  const start = -Math.PI / 2 + (hash2D(plan.seed, 1, 71) - 0.5) * 0.5;
  const layout = [];

  for (let i = 0; i < count; i++) {
    const teeAngle = start + (i * Math.PI * 2) / count;
    const holeAngle = start + ((i + 1) * Math.PI * 2) / count;
    const tee = drySpot(plan, ringPoint(plan.centre, radius, teeAngle));
    const green = drySpot(plan, ringPoint(plan.centre, greenRadius, holeAngle));
    if (!tee || !green) continue;
    if (Math.hypot(tee[0] - green[0], tee[2] - green[2]) < 40) continue;

    const seed = mixSeeds(plan.seed, tee[0], tee[2], green[0], green[2]);
    const route = routePoints([tee[0], tee[2]], [green[0], green[2]], seed, { plan: plan });
    layout.push({
      tee: tee,
      hole: green,
      par: parForLength(polylineLength(route), estimate),
      route: route,
      halfWidth: halfWidth,
    });
  }
  return layout;
}
