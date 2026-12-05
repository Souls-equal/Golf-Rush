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
/** La plus petite zone qui porte un lac : en dessous, les passages n'ont pas la
 * place de contourner l'eau sans sortir de leur secteur. */
const LAKE_SIZE = 256;

export function lakesInPlan(plan) {
  const settings = GEN.lakes || {};
  const chance = clamp(settings.chance === undefined ? 0 : Number(settings.chance), 0, 1);
  if (!(chance > 0)) return [];
  /* Les lacs sont pour les **grands** terrains : sous 256 blocs, l'anneau des
   * départs est trop mince pour qu'un tracé puisse faire le tour d'un lac sans
   * sortir de son secteur (et donc risquer de croiser un autre passage). Une
   * zone de test (48, 64, 96) — comme une zone de création de 128 ou 192 —
   * reste donc sèche, et le joueur y arrive toujours au sec. */
  if (plan.size < LAKE_SIZE) return [];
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
    /* Le lac reste loin du centre — c'est là que le joueur arrive — et laisse
     * TOUJOURS un couloir de terre entre lui et le bord de la zone : c'est par
     * là que passent les routes qui doivent le contourner (`dryRoute`). */
    const nearest = radius + 16;
    const corridor = Math.round(Math.max(14, radius * 0.5));
    const farthest = Math.max(nearest, Math.min(0.42 * plan.size, plan.half - radius - corridor));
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
      const depth = run.y - run.bottom + 1;
      rects.push({
        p1: [start, run.bottom, z],
        p2: [end, run.y, z],
        block: run.block,
        cost: length * depth,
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
    /* Le bas de la colonne : `thick` blocs sous la surface — et, au bord d'un
     * lac, jusqu'au lit. La plage est au niveau de l'eau, la pente qui monte
     * derrière elle dix blocs plus haut : sans ce remplissage, la falaise du lac
     * avait un vide de plusieurs blocs sous elle. */
    const floor = lakeFloorNear(plan, x, z);
    const bottom = floor < cell.y ? Math.min(cell.y, floor) - thick + 1 : cell.y - thick + 1;
    const same =
      run &&
      run.y === cell.y &&
      run.bottom === bottom &&
      run.block === cell.block &&
      run.vegetation === cell.vegetation &&
      run.water === cell.water;
    if (same) {
      run.end = x;
    } else {
      flush();
      run = { start: x, end: x, y: cell.y, bottom: bottom, block: cell.block, vegetation: cell.vegetation, water: cell.water };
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
 * Le sol SEC le plus proche d'un point : un départ ou un trou ne se pose jamais
 * dans l'eau ni sur une plage. On cherche autour du point voulu, par cercles de
 * plus en plus larges — un trou au bord d'un lac se décale de quelques blocs, il
 * ne saute pas au milieu de la zone (ce qui déformerait tout le parcours).
 *
 * @returns {number[]|null} `[x, y, z]`, ou null si tout est noyé
 */
export function drySpot(plan, point, clearance) {
  const x0 = clamp(Math.round(point[0]), plan.minX + 3, plan.maxX - 3);
  const z0 = clamp(Math.round(point[1]), plan.minZ + 3, plan.maxZ - 3);
  const need = Math.max(0, Number(clearance) || 0);
  const dry = function (x, z, away) {
    const cell = cellAt(plan, x, z);
    if (cell.water || cell.kind === "shore") return null;
    /* Le tablier, le green et les bunkers doivent tenir : on garde `away` blocs
     * entre le point et l'eau tant qu'il y a de la place. */
    if (away > 0 && shoreDistance(plan, x, z) < away) return null;
    return [x, cell.y, z];
  };

  /* D'abord un point qui laisse la place au tablier, puis — si la zone est trop
   * serrée — de moins en moins de marge, et en dernier le premier point sec. */
  const margins = need > 0 ? [need, Math.round(need / 2), 6, 0] : [0];
  for (let pass = 0; pass < margins.length; pass++) {
    const away = margins[pass];
    if (pass > 0 && away >= margins[pass - 1]) continue;
    const here = dry(x0, z0, away);
    if (here) return here;
    /* La marque ne s'éloigne pas de plus de 18 blocs : au-delà, le départ ne
     * serait plus sur son anneau et les secteurs des trous se recouvriraient. */
    for (let reach = 2; reach <= 18; reach += 2) {
      /* Seize points par cercle : la couronne est assez fine pour tomber sur de
       * l'herbe dès qu'il y en a. */
      for (let step = 0; step < 16; step++) {
        const angle = (step / 16) * Math.PI * 2 + reach * 0.37;
        const x = clamp(Math.round(x0 + Math.cos(angle) * reach), plan.minX + 2, plan.maxX - 2);
        const z = clamp(Math.round(z0 + Math.sin(angle) * reach), plan.minZ + 2, plan.maxZ - 2);
        const found = dry(x, z, away);
        if (found) return found;
      }
    }
  }
  /* Aucune place sèche à moins de 18 blocs : on garde la place juste (le lac
   * barrera peut-être le trou, et le parcours tournera pour l'éviter). */
  const cell = cellAt(plan, x0, z0);
  return cell.water ? null : [x0, cell.y, z0];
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
  const asked = options && options.turns !== undefined ? Math.round(Number(options.turns)) : null;
  const turns = asked !== null
    ? clamp(asked, 2, highTurns)
    : clamp(Math.round(lowTurns + hash2D(value, 3, 83) * (highTurns - lowTurns + 1)), lowTurns, highTurns);
  const lowSway = positive(swayRange[0], 0.2);
  const highSway = Math.max(lowSway, positive(swayRange[1], lowSway));
  /* Un `sway` demandé est RESPECTÉ, même plus petit que le minimum de la
   * config : c'est ce qui permet d'aplatir une route quand celles de la même
   * map se croiseraient (voir `routesForPlan`). */
  const sway = options && options.sway !== undefined && Number.isFinite(Number(options.sway))
    ? clamp(Number(options.sway), 0.01, highSway)
    : clamp(lowSway + hash2D(value, 5, 89) * (highSway - lowSway), lowSway, highSway);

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

/**
 * Le par d'un trou : `2 + longueur / coup de référence`, **doublé**, borné
 * 6 → 14.
 *
 * Doublé, parce qu'un trou de ces maps ne se joue pas en deux coups de
 * référence : il faut contourner, viser entre deux collines, sortir d'un
 * bunker — un « par 4 » se terminait en huit coups. Le par affiché suit donc le
 * jeu réel, et un écart au par veut dire quelque chose.
 */
export function parForLength(length, estimate) {
  const reach = Math.max(1, Number(estimate) || 55);
  const single = clamp(2 + Math.round((Number(length) || 0) / reach), 3, 7);
  return single * 2;
}

/* ------------------------------------------------------------------ *
 * Les routes : elles ne se croisent JAMAIS
 * ------------------------------------------------------------------ */

/** La distance d'un point à un segment, dans le plan (x, z). */
export function pointSegmentDistance(px, pz, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const square = dx * dx + dz * dz;
  const t = square > 1e-9 ? clamp(((px - ax) * dx + (pz - az) * dz) / square, 0, 1) : 0;
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

/** Deux segments se croisent-ils vraiment (pas seulement « se touchent ») ? */
function segmentsCross(ax, az, bx, bz, cx, cz, dx, dz) {
  const side = function (x1, z1, x2, z2, x3, z3) {
    return (x2 - x1) * (z3 - z1) - (z2 - z1) * (x3 - x1);
  };
  const first = side(ax, az, bx, bz, cx, cz);
  const second = side(ax, az, bx, bz, dx, dz);
  const third = side(cx, cz, dx, dz, ax, az);
  const fourth = side(cx, cz, dx, dz, bx, bz);
  return ((first > 0 && second < 0) || (first < 0 && second > 0)) && ((third > 0 && fourth < 0) || (third < 0 && fourth > 0));
}

/**
 * La distance minimale entre deux lignes brisées — 0 quand elles se croisent.
 * C'est la mesure qui interdit à deux routes de se toucher.
 *
 * @param {number[][]} a
 * @param {number[][]} b
 */
export function polylineDistance(a, b) {
  const first = Array.isArray(a) ? a : [];
  const second = Array.isArray(b) ? b : [];
  if (!first.length || !second.length) return Infinity;
  let best = Infinity;
  for (let i = 1; i < first.length; i++) {
    for (let j = 1; j < second.length; j++) {
      const ax = first[i - 1][0];
      const az = first[i - 1][1];
      const bx = first[i][0];
      const bz = first[i][1];
      const cx = second[j - 1][0];
      const cz = second[j - 1][1];
      const dx = second[j][0];
      const dz = second[j][1];
      if (segmentsCross(ax, az, bx, bz, cx, cz, dx, dz)) return 0;
      const distance = Math.min(
        pointSegmentDistance(ax, az, cx, cz, dx, dz),
        pointSegmentDistance(bx, bz, cx, cz, dx, dz),
        pointSegmentDistance(cx, cz, ax, az, bx, bz),
        pointSegmentDistance(dx, dz, ax, az, bx, bz),
      );
      if (distance < best) best = distance;
    }
  }
  return best;
}

/** La distance minimale entre une ligne brisée et un point. */
export function polylinePointDistance(points, x, z) {
  const list = Array.isArray(points) ? points : [];
  if (!list.length) return Infinity;
  let best = Infinity;
  for (let i = 1; i < list.length; i++) {
    const distance = pointSegmentDistance(x, z, list[i - 1][0], list[i - 1][1], list[i][0], list[i][1]);
    if (distance < best) best = distance;
  }
  return best;
}

/* Les routes calculées, par zone ET par liste de trous : le tracé d'un trou ne
 * dépend que de lui et de ceux d'avant, donc une map qui ajoute un trou ne
 * redessine pas les siens. */
const courseRoutesCache = new Map();
const ROUTE_CACHE_LIMIT = 16;
/* Assez de tentatives pour trouver un tracé libre même dans un coin serré ; les
 * dernières sont de plus en plus plates. */
const ROUTE_ATTEMPTS = 64;
/* Combien d'essais de tracé par tick : c'est ce qui garde un calcul de parcours
 * sous le budget du moteur (voir `routeProgress`, `layoutSteps`) : quatre essais
 * font ~1 ms ici, ~3 ms sur le moteur — le tick en dure 50, et ce calcul se fait
 * pendant que le sol se construit. */
const ROUTE_ATTEMPTS_PER_TICK = 4;
/* Un détour ne fait pas enfler une route sans fin : au-delà, on garde le tracé
 * tel quel et c'est le filet de sécurité (les points poussés hors de l'eau) qui
 * finit le travail. */
const DRY_MAX_POINTS = 600;

function planKeyOf(plan) {
  return [plan.seed, plan.minX, plan.minZ, plan.maxX - plan.minX].join(":");
}

/**
 * Ce qu'une route doit laisser libre autour des autres trous : leur tablier, et
 * leur anneau — green et bunkers compris. Ce n'est pas ce qui empêche les
 * croisements (c'est le secteur, voir `sectorRoute`), mais une route qui
 * traverserait le green d'un autre trou serait laide.
 */
/** La distance à garder au bord de l'eau pour une bande de `halfWidth` blocs. */
export function routeWaterMargin(halfWidth) {
  const width = Math.max(
    1,
    Math.round(Number(halfWidth) || Math.round(Number(GEN.course && GEN.course.halfWidth) || 4)),
  );
  return Math.ceil(width * 1.5) + 3;
}

function routeLimits() {
  const settings = GEN.course || {};
  const pads = GEN.pads || {};
  const bunkers = GEN.bunkers || {};
  const width = Math.max(1, Math.round(Number(settings.halfWidth) || 4));
  const ranges = Array.isArray(bunkers.radius) ? bunkers.radius : [4, 4];
  const bunkerRadius = Math.max(Number(ranges[0]) || 4, Number(ranges[1]) || 4);
  const bunkerReach = Math.round(Number(bunkers.ring) || 10) + Math.round(bunkerRadius * 1.4);
  return {
    /* Deux bandes ne se touchent pas : deux demi-largeurs, plus deux blocs
     * d'herbe entre elles. */
    gap: width * 2 + 2,
    /* Ni le tablier d'un autre départ… */
    tee: Math.round(Number(pads.teeRadius) || 6) + width + 4,
    /* …ni l'anneau, le green ou les bunkers d'un autre trou. */
    green: Math.max(Math.round(Number(pads.finishRadius) || 13), Math.round(Number(pads.greenRadius) || 6) + bunkerReach) + width + 4,
    /* …ni l'eau : la bande peinte fait `width` blocs de rayon, et la plage d'un
     * lac peut être noyée jusqu'à 2 blocs au-delà du bord de l'eau. */
    water: routeWaterMargin(width),
  };
}

/** Un nombre strictement positif, ou son repli. */
function positiveNumber(candidate, fallback) {
  const number = Number(candidate);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

/**
 * Combien de points d'une route tombent dans la marge de l'eau ? Zéro, c'est une
 * route sèche. On échantillonne les SEGMENTS aussi : un lac qui bombe entre deux
 * points secs passe plus près que ses deux bouts.
 */
function waterCount(plan, points, margin) {
  if (!plan || !(plan.lakes && plan.lakes.length)) return 0;
  let wet = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const span = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.ceil(span / 2));
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      if (shoreDistance(plan, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t) < margin) wet++;
    }
  }
  return wet;
}

/** Une route laisse-t-elle libres les autres trous, les routes déjà posées — et l'eau ? */
/**
 * Une version espacée d'une ligne : un point sur `step`. Sert à écarter vite
 * deux tracés qui sont loin l'un de l'autre — la distance exacte entre deux
 * lignes coûte le produit de leurs longueurs, et on la demande des centaines de
 * fois par map.
 */
function coarseLine(points, step) {
  const list = [];
  const stride = Math.max(1, Math.round(step) || 1);
  for (let i = 0; i < points.length; i += stride) list.push(points[i]);
  const last = points[points.length - 1];
  if (list[list.length - 1] !== last) list.push(last);
  return list;
}

/** Deux lignes passent-elles à `limit` blocs l'une de l'autre ? */
function linesCloserThan(a, b, limit) {
  /* Les boîtes d'abord : deux tracés de secteurs voisins se touchent souvent,
   * mais deux tracés éloignés se règlent en quatre comparaisons. */
  let aMinX = Infinity, aMaxX = -Infinity, aMinZ = Infinity, aMaxZ = -Infinity;
  for (let i = 0; i < a.length; i++) {
    if (a[i][0] < aMinX) aMinX = a[i][0];
    if (a[i][0] > aMaxX) aMaxX = a[i][0];
    if (a[i][1] < aMinZ) aMinZ = a[i][1];
    if (a[i][1] > aMaxZ) aMaxZ = a[i][1];
  }
  let bMinX = Infinity, bMaxX = -Infinity, bMinZ = Infinity, bMaxZ = -Infinity;
  for (let i = 0; i < b.length; i++) {
    if (b[i][0] < bMinX) bMinX = b[i][0];
    if (b[i][0] > bMaxX) bMaxX = b[i][0];
    if (b[i][1] < bMinZ) bMinZ = b[i][1];
    if (b[i][1] > bMaxZ) bMaxZ = b[i][1];
  }
  const gapX = Math.max(0, Math.max(aMinX - bMaxX, bMinX - aMaxX));
  const gapZ = Math.max(0, Math.max(aMinZ - bMaxZ, bMinZ - aMaxZ));
  if (Math.hypot(gapX, gapZ) > limit) return false;
  /* Puis un passage espacé : l'écart entre l'échantillon et la vraie distance
   * reste sous un pas de ligne (les tracés sont échantillonnés tous les 1,5
   * blocs), donc 4 blocs de marge suffisent à trancher. */
  const step = 4;
  if (polylineDistance(coarseLine(a, step), coarseLine(b, step)) > limit + 4) return false;
  return polylineDistance(a, b) <= limit;
}

function routeFits(points, spots, taken, index, limits, wet) {
  /* Le tee et le trou sont marqués, donc fixes : ce sont les seuls points qu'on
   * ne juge pas. Le reste ne touche jamais l'eau. */
  if (wet > 0) return false;
  /* Les marques d'abord — un point contre une ligne coûte une ligne —, puis les
   * autres tracés, qui coûtent le produit des deux longueurs. */
  for (let k = 0; k < spots.length; k++) {
    if (k === index) continue;
    if (polylinePointDistance(points, spots[k].tee[0], spots[k].tee[2]) < limits.tee) return false;
    if (polylinePointDistance(points, spots[k].hole[0], spots[k].hole[2]) < limits.green) return false;
  }
  for (let k = 0; k < taken.length; k++) {
    if (linesCloserThan(points, taken[k], limits.gap)) return false;
  }
  return true;
}

/**
 * La route d'un trou, **dans son secteur** : le tracé fait le tour du green en
 * spirale, de l'anneau des départs vers l'anneau des greens.
 *
 * C'est ce qui garantit qu'aucune route n'en croise une autre, et pas un
 * tirage au sort : chaque trou occupe un secteur angulaire (de l'angle de son
 * départ à l'angle de son green), les secteurs de deux trous ne se recouvrent
 * pas, et l'angle d'un tracé ne fait qu'y **avancer** — jamais revenir en
 * arrière. Deux routes ne peuvent donc se rencontrer que sur la frontière de
 * deux secteurs, où l'une est à l'anneau des greens et l'autre à celui des
 * départs.
 *
 * Par-dessus cette spirale, deux ondulations (l'angle et le rayon) tirées du
 * seed : le tracé serpente, mais reste chez lui.
 *
 * @param {object} plan
 * @param {number[]} from `[x, z]`
 * @param {number[]} to `[x, z]`
 * @param {number} seed
 * @param {{turns?:number, sway?:number, flatten?:number}} [options] `flatten`
 *   (0 → 1) aplatit les ondulations : 1 = la spirale nue.
 * @returns {number[][]}
 */
/**
 * La route d'un trou, **dans son secteur** : le tracé fait le tour du green en
 * spirale, de l'anneau des départs vers l'anneau des greens.
 *
 * C'est ce qui garantit qu'aucune route n'en croise une autre, et pas un
 * tirage au sort : chaque trou occupe un secteur angulaire (de l'angle de son
 * départ à l'angle de son green), les secteurs de deux trous ne se recouvrent
 * pas, et l'angle d'un tracé ne fait qu'y **avancer** — jamais revenir en
 * arrière. Deux routes ne peuvent donc se rencontrer que sur la frontière de
 * deux secteurs, où l'une est à l'anneau des greens et l'autre à celui des
 * départs.
 *
 * Par-dessus cette spirale, deux ondulations (l'angle et le rayon) tirées du
 * seed : le tracé serpente, mais reste chez lui.
 *
 * @param {object} plan
 * @param {number[]} from `[x, z]`
 * @param {number[]} to `[x, z]`
 * @param {number} seed
 * @param {{turns?:number, sway?:number, flatten?:number}} [options] `flatten`
 *   (0 → 1) aplatit les ondulations : 1 = la spirale nue.
 * @returns {number[][]}
 */
export function sectorRoute(plan, from, to, seed, options) {
  const centre = plan && Array.isArray(plan.centre) ? plan.centre : [0, 0, 0];
  const cx = Number(centre[0]) || 0;
  const cz = Number(centre[2]) || 0;
  const start = [Number(from && from[0]) || 0, Number(from && from[1]) || 0];
  const end = [Number(to && to[0]) || 0, Number(to && to[1]) || 0];
  const value = Math.round(Number(seed) || 1);
  const settings = GEN.course || {};
  const flatten = clamp(options && options.flatten !== undefined ? Number(options.flatten) : 0, 0, 1);

  /* Le secteur est celui des marques **idéales** (les anneaux), pas celui des
   * marques déplacées pour rester au sec : un green poussé de trente blocs ne
   * doit pas empiéter sur le secteur du trou suivant. */
  const angle0 = Number.isFinite(Number(options && options.angle0))
    ? Number(options.angle0)
    : Math.atan2(start[1] - cz, start[0] - cx);
  const angle1 = Number.isFinite(Number(options && options.angle1))
    ? Number(options.angle1)
    : Math.atan2(end[1] - cz, end[0] - cx);
  let sweep = angle1 - angle0;
  while (sweep > Math.PI) sweep -= Math.PI * 2;
  while (sweep < -Math.PI) sweep += Math.PI * 2;
  const radius0 = Math.hypot(start[0] - cx, start[1] - cz);
  const radius1 = Math.hypot(end[0] - cx, end[1] - cz);
  const meanRadius = (radius0 + radius1) / 2;
  const length = Math.abs(sweep) * Math.max(1, meanRadius);
  if (!(length > 4) || !Number.isFinite(length)) return [start, end];

  /* Les ondulations : `turns` bosses, `sway` × la longueur du trou en écart
   * radial (borné par la largeur de l'anneau, pour rester dans son secteur). */
  const turnRange = Array.isArray(settings.turns) ? settings.turns : [3, 4];
  const lowTurns = Math.max(1, Math.round(Number(turnRange[0]) || 3));
  const highTurns = Math.max(lowTurns, Math.round(Number(turnRange[1]) || lowTurns));
  const turns = clamp(
    Math.round(Number(options && options.turns) || lowTurns + hash2D(value, 3, 83) * (highTurns - lowTurns + 1)),
    lowTurns,
    highTurns,
  );
  const swayRange = Array.isArray(settings.sway) ? settings.sway : [0.2, 0.3];
  const lowSway = positiveNumber(swayRange[0], 0.2);
  const highSway = Math.max(lowSway, positiveNumber(swayRange[1], lowSway));
  const sway = clamp(Number(options && options.sway) || lowSway + hash2D(value, 5, 89) * (highSway - lowSway), lowSway, highSway);
  const band = Math.max(4, (radius0 - radius1) * 0.5 + 6);
  const radial = Math.min(sway * length * 0.5, band) * (1 - flatten);
  const phase = hash2D(value, 7, 97) * Math.PI * 2;
  const wobbles = 2 + Math.floor(hash2D(value, 11, 101) * 2);
  /* L'angle ondule aussi, mais très peu : le tracé reste dans son secteur (il
   * ne fait que ralentir ou avancer dans sa course), et c'est ce qui lui donne
   * ses S. */
  const swing = (0.035 + 0.03 * hash2D(value, 13, 103)) * (1 - flatten);
  /* `scale` < 1 : le tracé rentre vers le centre. C'est le dernier recours quand
   * un voisin est posé de travers (un lac a décalé son green) : la spirale passe
   * plus à l'intérieur, et les deux routes ne se rencontrent plus. */
  const scale = clamp(options && options.scale !== undefined ? Number(options.scale) : 1, 0.3, 1);

  const steps = clamp(Math.round(length / 1.5), 16, 400);
  const points = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const envelope = Math.sin(Math.PI * t);
    const angle = angle0 + sweep * (t + swing * Math.sin(phase + wobbles * Math.PI * t) * envelope);
    const spiral = radius0 + (radius1 - radius0) * t + radial * Math.sin(phase + wobbles * Math.PI * 2 * t) * envelope;
    const radius = spiral * (1 - (1 - scale) * envelope);
    points.push([cx + Math.cos(angle) * radius, cz + Math.sin(angle) * radius]);
  }
  points[0] = [start[0], start[1]];
  points[points.length - 1] = [end[0], end[1]];

  /* L'EAU : un passage ne va **jamais** sur l'eau. On corrige le RAYON de chaque
   * point — l'angle ne bouge pas, donc le tracé reste dans son secteur, et deux
   * routes ne peuvent toujours pas se croiser. Les écarts sont lissés : le
   * tracé s'écarte du lac en une courbe, pas en dents de scie. */
  const lakes = (plan && plan.lakes) || [];
  const drying = !(options && options.dry === false);
  if (drying && lakes.length && points.length > 4) {
    const margin = routeWaterMargin(Math.round(Number(settings.halfWidth) || 4));
    const angles = [];
    const radiuses = [];
    const offsets = [];
    for (let i = 0; i < points.length; i++) {
      const dx = points[i][0] - cx;
      const dz = points[i][1] - cz;
      radiuses.push(Math.sqrt(dx * dx + dz * dz));
      angles.push(Math.atan2(dz, dx));
      offsets.push(0);
    }
    /* Le tracé s'écarte du lac en corrigeant son RAYON : il rentre vers le
     * centre (le milieu du disque est vide), ou sort un peu vers la bordure. Il
     * ne change jamais de cap, donc il reste dans son secteur ; l'écart s'éteint
     * près du tee et du green (ces deux marques ne bougent pas), si bien que
     * deux routes ne peuvent pas se rejoindre sur la frontière de leurs
     * secteurs. */
    const inner = Math.max(16, radius1 - 26);
    const outer = radius0 + 10;
    const limitAt = function (i, outward) {
      const t = i / (points.length - 1);
      const envelope = Math.min(1, 6 * t, 6 * (1 - t));
      if (envelope <= 0) return 0;
      if (outward) return Math.max(0, outer - radiuses[i]) * envelope;
      return Math.max(0, radiuses[i] - inner) * envelope;
    };
    const dryAt = function (i, offset) {
      if (offset > limitAt(i, true) || offset < -limitAt(i, false)) return false;
      const radius = radiuses[i] + offset;
      const x = cx + Math.cos(angles[i]) * radius;
      const z = cz + Math.sin(angles[i]) * radius;
      return shoreDistance(plan, x, z) >= margin;
    };
    /* Le point le plus proche du lac, en restant dans son couloir. */
    const reachDry = function (i) {
      if (dryAt(i, offsets[i])) return false;
      const span = Math.max(limitAt(i, false), limitAt(i, true));
      for (let step = 2; step <= span; step += 2) {
        if (dryAt(i, offsets[i] - step)) {
          offsets[i] -= step;
          return true;
        }
        if (dryAt(i, offsets[i] + step)) {
          offsets[i] += step;
          return true;
        }
      }
      return false;
    };
    for (let round = 0; round < 4; round++) {
      let moved = 0;
      for (let i = 1; i < points.length - 1; i++) if (reachDry(i)) moved++;
      if (!moved) break;
      /* Lissage de l'écart : deux passes, extrémités fixes. */
      for (let pass = 0; pass < 2; pass++) {
        const next = offsets.slice();
        for (let i = 1; i < offsets.length - 1; i++) {
          next[i] = (offsets[i - 1] + offsets[i] * 2 + offsets[i + 1]) / 4;
        }
        for (let i = 0; i < offsets.length; i++) offsets[i] = next[i];
      }
    }
    /* Le dernier mot est au lac : plus de lissage, on pousse jusqu'à ce que
     * plus rien ne bouge (le lissage ramène toujours un peu dans l'eau). */
    for (let round = 0; round < 8; round++) {
      let moved = 0;
      for (let i = 1; i < points.length - 1; i++) if (reachDry(i)) moved++;
      if (!moved) break;
    }
    for (let i = 1; i < points.length - 1; i++) {
      if (!offsets[i]) continue;
      const radius = radiuses[i] + offsets[i];
      points[i] = [cx + Math.cos(angles[i]) * radius, cz + Math.sin(angles[i]) * radius];
    }
  }

  /* Le tracé ne sort jamais de la zone. */
  if (plan && Number.isFinite(Number(plan.minX))) {
    for (let i = 0; i < points.length; i++) {
      points[i][0] = clamp(points[i][0], plan.minX + 1, plan.maxX - 1);
      points[i][1] = clamp(points[i][1], plan.minZ + 1, plan.maxZ - 1);
    }
  }

  /* DERNIER MOT : un point ne reste jamais dans l'eau — ni dans sa marge. Le
   * séchage ci-dessus s'arrête aux limites de son couloir (l'écart s'éteint près
   * des marques, pour ne pas rejoindre la route voisine) ; quand un lac tombe
   * pile sur ces limites, il en restait un bout dans l'eau. Ici, plus de
   * couloir : le point s'écarte du lac en s'éloignant ou en se rapprochant du
   * centre, autant qu'il faut — c'est le **contournement**, et tant pis si le
   * tracé s'écarte de son secteur. C'est `routeFits` qui vérifie ensuite qu'il
   * ne frôle pas la route d'un autre trou. */
  if (drying && lakes.length) {
    const margin = routeWaterMargin(Math.round(Number(settings.halfWidth) || 4));
    const inside = function (x, z) {
      return (
        !plan ||
        !Number.isFinite(Number(plan.minX)) ||
        (x >= plan.minX + 1 && x <= plan.maxX - 1 && z >= plan.minZ + 1 && z <= plan.maxZ - 1)
      );
    };
    for (let i = 0; i < points.length; i++) {
      const x = points[i][0];
      const z = points[i][1];
      if (shoreDistance(plan, x, z) >= margin) continue;
      const radius = Math.hypot(x - cx, z - cz) || 1;
      const angle = Math.atan2(z - cz, x - cx);
      let found = null;
      for (let step = 1; step <= 160 && !found; step++) {
        for (let side = 0; side < 2 && !found; side++) {
          const reach = side ? radius + step : radius - step;
          if (reach < 12) continue;
          const px = cx + Math.cos(angle) * reach;
          const pz = cz + Math.sin(angle) * reach;
          if (!inside(px, pz)) continue;
          if (shoreDistance(plan, px, pz) >= margin) found = [px, pz];
        }
      }
      if (found) points[i] = found;
    }
  }
  return points;
}

/**
 * La distance au bord de l'eau, en blocs : négative dans l'eau, nulle pile sur
 * la rive, `Infinity` quand la zone n'a pas de lac. La forme du lac est celle du
 * terrain (`organicRadius`), pas un cercle.
 */
export function shoreDistance(plan, x, z) {
  const lakes = (plan && plan.lakes) || [];
  let best = Infinity;
  for (let i = 0; i < lakes.length; i++) {
    const gap = lakeGap(lakes[i], x, z);
    if (gap < best) best = gap;
  }
  return best;
}

/** L'écart entre un point et le bord de l'eau d'un lac (voir `shoreDistance`). */
function lakeGap(lake, x, z) {
  const dx = x - lake.x;
  const dz = z - lake.z;
  const distance = Math.sqrt(dx * dx + dz * dz);
  return distance - organicRadius(lake.radius, Math.atan2(dz, dx), lake.wobble, lake.seed);
}

/**
 * Le lit du lac le plus proche d'une colonne, ou `Infinity`.
 *
 * Sert à remplir la terre **jusqu'au lit** au bord d'un lac : la plage est à la
 * hauteur de l'eau, la pente qui monte derrière elle à dix ou quinze blocs plus
 * haut, et comme une colonne n'est posée que sur `thick` blocs, il restait entre
 * les deux une poignée de blocs d'air — un trou dans la falaise du lac.
 */
function lakeFloorNear(plan, x, z) {
  const lakes = (plan && plan.lakes) || [];
  if (!lakes.length) return Infinity;
  const shore = Math.max(1, Math.round(Number((GEN.lakes || {}).shore) || 2));
  let floor = Infinity;
  for (let i = 0; i < lakes.length; i++) {
    const lake = lakes[i];
    if (lakeGap(lake, x, z) > shore + 4) continue;
    if (lake.bed < floor) floor = lake.bed;
  }
  return floor;
}

/** Le rayon de la rive d'un lac à cet angle, plus `margin`. */
function lakeReach(lake, angle, margin) {
  return organicRadius(lake.radius, angle, lake.wobble, lake.seed) + margin;
}

/** Le lac dont l'eau (ou la rive, à `margin` près) est sous ce point, ou null. */
function lakeUnder(lakes, x, z, margin) {
  for (let i = 0; i < lakes.length; i++) {
    if (lakeGap(lakes[i], x, z) < margin) return lakes[i];
  }
  return null;
}

/** Moyenne glissante (le point compte double), extrémités fixes. */
function smoothPoints(points, passes) {
  let list = points;
  for (let pass = 0; pass < passes; pass++) {
    const next = list.map((point) => [point[0], point[1]]);
    for (let i = 1; i < list.length - 1; i++) {
      next[i][0] = (list[i - 1][0] + list[i][0] * 2 + list[i + 1][0]) / 4;
      next[i][1] = (list[i - 1][1] + list[i][1] * 2 + list[i + 1][1]) / 4;
    }
    list = next;
  }
  return list;
}

/** Ramène une ligne dans les murs de la zone (un bloc de marge). */
function clampPoints(plan, points) {
  if (!plan || !Number.isFinite(Number(plan.minX))) return points;
  for (let i = 0; i < points.length; i++) {
    points[i][0] = clamp(points[i][0], plan.minX + 1, plan.maxX - 1);
    points[i][1] = clamp(points[i][1], plan.minZ + 1, plan.maxZ - 1);
  }
  return points;
}

/**
 * Écarte un point de l'eau : il cherche le coin sec le plus proche, en couronnes
 * (comme `drySpot`). Un simple recul radial ne suffit pas entre deux lacs — le
 * point sortirait de l'un pour tomber dans l'autre.
 */
function nudgeOffWater(plan, point, margin) {
  const lakes = (plan && plan.lakes) || [];
  if (!lakes.length || lakeUnder(lakes, point[0], point[1], margin) === null) return false;
  let best = null;
  for (let ring = 1; ring <= 4 && !best; ring++) {
    const distance = ring * Math.max(2, margin * 0.6);
    for (let step = 0; step < 32; step++) {
      const angle = (step / 32) * Math.PI * 2;
      const x = point[0] + Math.cos(angle) * distance;
      const z = point[1] + Math.sin(angle) * distance;
      if (lakeUnder(lakes, x, z, margin) !== null) continue;
      best = { x: x, z: z, cost: distance };
      break;
    }
  }
  if (!best) return false;
  point[0] = best.x;
  point[1] = best.z;
  return true;
}

/**
 * L'arc qui fait le tour d'un groupe de lacs, de `from` à `to`. Le groupe est
 * pris dans un seul disque (le plus petit qui contient les lacs concernés), et
 * l'arc passe à `margin` blocs de ce disque : il est donc **toujours** au sec,
 * sans chercher, et il épouse la forme du lac — c'est le détour.
 */
function clusterArc(lakes, from, to, margin) {
  if (!lakes.length) return [];
  let cx = 0;
  let cz = 0;
  let weight = 0;
  for (let i = 0; i < lakes.length; i++) {
    const lake = lakes[i];
    cx += lake.x * lake.radius;
    cz += lake.z * lake.radius;
    weight += lake.radius;
  }
  if (!(weight > 0)) return [];
  cx /= weight;
  cz /= weight;
  let reach = 0;
  for (let i = 0; i < lakes.length; i++) {
    const lake = lakes[i];
    const distance = Math.hypot(lake.x - cx, lake.z - cz);
    reach = Math.max(reach, distance + lake.radius * (1 + lake.wobble) + margin);
  }
  const a0 = Math.atan2(from[1] - cz, from[0] - cx);
  const a1 = Math.atan2(to[1] - cz, to[0] - cx);
  let sweep = a1 - a0;
  while (sweep > Math.PI) sweep -= Math.PI * 2;
  while (sweep < -Math.PI) sweep += Math.PI * 2;
  /* Les deux bouts du même côté : il faut faire le tour, pas couper. */
  if (Math.abs(sweep) < 0.5) sweep = sweep >= 0 ? Math.PI * 2 - 0.5 : -Math.PI * 2 + 0.5;
  const steps = clamp(Math.round((Math.abs(sweep) * reach) / 4), 4, 60);
  const arc = [];
  for (let i = 1; i <= steps; i++) {
    const angle = a0 + sweep * (i / (steps + 1));
    arc.push([cx + Math.cos(angle) * reach, cz + Math.sin(angle) * reach]);
  }
  return arc;
}

/**
 * Une passe de réparation : chaque portion de la ligne qui touche l'eau est
 * remplacée par un arc autour du ou des lacs concernés (voir `clusterArc`).
 * `null` quand tout est sec.
 */
function dryOnce(plan, points, margin) {
  const lakes = (plan && plan.lakes) || [];
  if (!lakes.length || points.length < 3) return null;
  const under = points.map((point) => lakeUnder(lakes, point[0], point[1], margin));
  if (under.indexOf(null) === under.length) return null;
  const out = [points[0]];
  let i = 1;
  while (i < points.length) {
    if (!under[i]) {
      out.push(points[i]);
      i++;
      continue;
    }
    /* La série de points à secourir, sans jamais avaler le dernier (le trou). */
    let end = i;
    while (end + 1 < points.length - 1 && under[end + 1]) end++;
    const last = end + 1 >= points.length - 1;
    const before = out[out.length - 1];
    const after = last ? points[points.length - 1] : points[end + 1];
    /* Tous les lacs qui gênent le raccourci, pas seulement celui où l'on est
     * tombé : deux lacs voisins se contournent ensemble, sinon l'arc de l'un
     * passe dans l'autre. */
    const used = [];
    for (let k = 0; k < lakes.length; k++) {
      const lake = lakes[k];
      const reach = lake.radius * (1 + lake.wobble) + margin + 4;
      if (pointSegmentDistance(lake.x, lake.z, before[0], before[1], after[0], after[1]) <= reach) used.push(lake);
    }
    const arc = clusterArc(used, before, after, margin);
    if (arc.length) {
      for (let k = 0; k < arc.length; k++) out.push(arc[k]);
    } else {
      for (let k = i; k <= end; k++) out.push(points[k]);
    }
    if (last) {
      out.push(points[points.length - 1]);
      break;
    }
    i = end + 1;
  }
  return out;
}

/** Ré-échantillonne une ligne : un point tous les `step` blocs. */
function resamplePoints(points, step) {
  if (points.length < 2) return points.map((point) => [point[0], point[1]]);
  const out = [[points[0][0], points[0][1]]];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const span = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.ceil(span / step));
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

/** Simplifie une ligne : les points alignés (ou collés) ne servent à rien. */
function simplifyPoints(points) {
  if (points.length <= 2) return points;
  const out = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const last = out[out.length - 1];
    const next = points[i + 1];
    const distance = Math.hypot(points[i][0] - last[0], points[i][1] - last[1]);
    if (distance < 2) continue;
    if (distance < 12 && pointSegmentDistance(points[i][0], points[i][1], last[0], last[1], next[0], next[1]) < 1.2) continue;
    out.push(points[i]);
  }
  out.push(points[points.length - 1]);
  return out;
}

/**
 * Un passage ne va **jamais** sur l'eau : si la ligne droite traverse un lac, la
 * route le contourne, en suivant la rive. C'est la règle, pas un tirage — le
 * joueur qui « force » un passage vers l'eau obtient un détour, pas un pont.
 *
 * Le départ et le trou ne bougent pas (ce sont des positions marquées) ; tout le
 * reste s'écarte jusqu'à `margin` blocs du bord de l'eau.
 *
 * @param {object} plan la zone (ses `lakes`)
 * @param {Array<number[]>} points la ligne brisée `[[x, z], …]`
 * @param {number} [margin] distance à garder au bord de l'eau, en blocs
 * @returns {Array<number[]>} la même ligne, sèche
 */
export function dryRoute(plan, points, margin) {
  const lakes = (plan && plan.lakes) || [];
  const input = Array.isArray(points) ? points : [];
  const list = input.map((point) => [Number(point[0]) || 0, Number(point[1]) || 0]);
  if (!lakes.length || list.length < 2) return clampPoints(plan, list);
  const need = Math.max(1, Number(margin) || Math.round(Number(GEN.course && GEN.course.halfWidth) || 4) + 1);
  /* Déjà sèche : on n'y touche pas (le tracé du plan reste au bloc près). */
  if (waterCount(plan, list, need) === 0) return clampPoints(plan, list);
  /* Un lac peut bomber ENTRE deux points : on resserre la ligne à un point tous
   * les deux blocs avant de la réparer, sinon le creux passe inaperçu. */
  let out = resamplePoints(list, 2);
  /* Un détour par rond peut ajouter de la ligne : on plafonne, sinon une série de
   * réparations se met à enfler. */
  for (let round = 0; round < 4; round++) {
    const next = dryOnce(plan, out, need);
    if (!next || next.length > DRY_MAX_POINTS) break;
    out = smoothPoints(next, 2);
  }
  /* Filet de sécurité : chaque point qui touche encore l'eau cherche le coin sec
   * le plus proche, et on lisse derrière (jusqu'à ce que plus rien ne bouge). */
  for (let round = 0; round < 8; round++) {
    let moved = false;
    for (let i = 1; i < out.length - 1; i++) {
      if (nudgeOffWater(plan, out[i], need)) moved = true;
    }
    if (!moved) break;
    out = smoothPoints(out, 1);
  }
  /* Un dernier passage SANS lisser : le lissage ramène les points vers l'eau, et
   * c'est cette passe-là qui tient la promesse. On resserre d'abord la ligne, car
   * un lac bombe parfois ENTRE deux points d'un raccord. */
  if (out.length <= DRY_MAX_POINTS / 2) out = resamplePoints(out, 2);
  for (let i = 1; i < out.length - 1; i++) nudgeOffWater(plan, out[i], need);
  out = clampPoints(plan, out);
  /* Un détour peut ajouter une centaine de points : on les aligne, à condition
   * que la ligne — les SEGMENTS compris — reste sèche. */
  const thin = simplifyPoints(out);
  if (thin.length >= 2 && waterCount(plan, thin, need) === 0) return thin;
  return out;
}

/**
 * Les routes de plusieurs trous, calculées **ensemble** : aucune ne traverse une
 * autre, ni le tablier d'un autre départ, ni l'anneau ou les bunkers d'un autre
 * green — même pas d'un bloc.
 *
 * Chaque route est une spirale de son secteur (voir `sectorRoute`), donc deux
 * routes ne peuvent pas se croiser : leurs secteurs angulaires ne se recouvrent
 * pas. Un tirage peut quand même poser une ondulation trop près d'un voisin :
 * on essaie alors la même spirale, de plus en plus plate.
 *
 * **Le tracé d'un trou ne dépend que de lui et des précédents** : ajouter un
 * trou ne redessine pas les routes déjà peintes.
 *
 * @param {object} plan
 * @param {Array<{tee:number[], hole:number[]}>} holes dans l'ordre du parcours
 * @returns {Array<{tee:number[], hole:number[], route:number[][], attempt:number}>}
 */
export function routesForCourse(plan, holes) {
  const list = normalizeHoles(holes);
  if (!plan || !list.length) return [];
  const key = routeKeyOf(plan, list);
  const cached = courseRoutesCache.get(key);
  if (cached) return cached;
  const routes = routeProgress(plan, list).run();
  /* Une route est un tableau de points : on ne garde que les dernières zones
   * calculées, sinon un serveur qui tourne une semaine les accumulerait. */
  if (courseRoutesCache.size >= ROUTE_CACHE_LIMIT) {
    courseRoutesCache.delete(courseRoutesCache.keys().next().value);
  }
  courseRoutesCache.set(key, routes);
  return routes;
}

/** La liste de trous d'un calcul de routes : tee, hole, et le secteur s'il est
 * connu (les angles des anneaux, voir `layoutSpots`). */
function normalizeHoles(holes) {
  const list = [];
  const source = Array.isArray(holes) ? holes : [];
  for (let i = 0; i < source.length; i++) {
    const hole = source[i];
    if (!hole || !Array.isArray(hole.tee) || !Array.isArray(hole.hole)) continue;
    list.push({ tee: hole.tee, hole: hole.hole, angle0: hole.angle0, angle1: hole.angle1 });
  }
  return list;
}

/** La clé du cache : la zone, puis chaque trou et son secteur. */
function routeKeyOf(plan, list) {
  return (
    planKeyOf(plan) +
    "|" +
    list
      .map((entry) =>
        [entry.tee[0], entry.tee[2], entry.hole[0], entry.hole[2], entry.angle0, entry.angle1]
          .map((value) => Math.round((Number(value) || 0) * 1000))
          .join(","),
      )
      .join(";")
  );
}

/**
 * Les routes, calculées **en morceaux** : `tick()` essaie quelques tracés et
 * rend la main.
 *
 * Un parcours de 256 × 256 coûte jusqu'à 150 ms — trois fois le tick du moteur,
 * qui coupe alors le code du monde (« World code tick: internalError:
 * Interrupted »). D'où ce découpage : le résultat est exactement le même que
 * celui de `routesForCourse`, mais étalé sur plusieurs ticks (quelques essais
 * par tick, `ROUTE_ATTEMPTS_PER_TICK`).
 *
 * @param {object} plan
 * @param {Array<object>} list des `{tee, hole, angle0?, angle1?}`
 * @returns {{tick:Function, run:Function}}
 */
export function routeProgress(plan, list) {
  const limits = routeLimits();
  const taken = [];
  const routes = [];
  let index = 0;
  let attempt = 0;
  let chosen = null;
  let keepOuts = null;
  let base = 0;
  let started = false;
  let done = false;

  const beginHole = function () {
    const entry = list[index];
    base = mixSeeds(plan.seed, entry.tee[0], entry.tee[2], entry.hole[0], entry.hole[2]);
    attempt = 0;
    chosen = null;
    keepOuts = null;
    started = true;
  };

  const closeHole = function () {
    taken.push(chosen);
    routes.push({ tee: list[index].tee, hole: list[index].hole, route: chosen, attempt: attempt });
    index++;
    started = false;
  };

  return {
    routes: routes,
    tick: function () {
      let work = 0;
      if (index >= list.length) {
        done = true;
        return { done: true, routes: routes, work: 0 };
      }
      if (!started) beginHole();
      while (index < list.length && work < ROUTE_ATTEMPTS_PER_TICK) {
        if (!chosen && attempt < ROUTE_ATTEMPTS) {
          const from = [list[index].tee[0], list[index].tee[2]];
          const to = [list[index].hole[0], list[index].hole[2]];
          /* 0 : la spirale ondulée ; 1 : la spirale NUE du seed de base —
           * celle que `layoutSpots` a validée à sec (même seed, même secteur) ;
           * ensuite, de plus en plus plate, et de plus en plus rentrée vers le
           * centre. */
          const flatten = attempt === 0 ? 0 : attempt === 1 ? 1 : Math.min(1, attempt / 4);
          const step = attempt < 5 ? 0 : attempt - 4;
          const scale = step === 0 ? 1 : clamp(1 - step * 0.1, 0.45, 1);
          const seed = attempt <= 1 ? base : mixSeeds(base, attempt, 211);
          const sector = { flatten: flatten, scale: scale, angle0: list[index].angle0, angle1: list[index].angle1 };
          const points = sectorRoute(plan, from, to, seed, sector);
          const wet = waterCount(plan, points, limits.water);
          /* Le repli « garde-fous sans l'eau » ne sert qu'au début : au-delà, la
           * spirale s'aplatit et rentre vers le centre, et une comparaison de
           * plus par tentative coûte cher pour rien. */
          if (routeFits(points, list, taken, index, limits, wet)) chosen = points;
          else if (!keepOuts && attempt < 6 && routeFits(points, list, taken, index, limits, 0)) keepOuts = points;
          attempt++;
          work++;
          continue;
        }
        if (!chosen) {
          /* Repli : la spirale nue. Elle reste dans son secteur (le séchage ne
           * touche qu'au rayon), donc elle ne peut pas croiser sa voisine. */
          const from = [list[index].tee[0], list[index].tee[2]];
          const to = [list[index].hole[0], list[index].hole[2]];
          chosen =
            keepOuts ||
            sectorRoute(plan, from, to, base, { flatten: 1, angle0: list[index].angle0, angle1: list[index].angle1 });
          attempt = ROUTE_ATTEMPTS;
        }
        closeHole();
        if (index < list.length) beginHole();
      }
      if (index >= list.length) {
        done = true;
        return { done: true, routes: routes, work: work };
      }
      return { done: done, routes: routes, work: work };
    },
    /** Tout d'un coup (tests, code qui n'est pas dans un tick de jeu). */
    run: function () {
      while (!done) this.tick();
      return routes;
    },
  };
}

/**
 * La route d'un trou précis, parmi celles d'une liste de trous — c'est ce qui
 * permet à la peinture de retrouver exactement le tracé que le plan a choisi.
 *
 * @param {object} plan
 * @param {Array<object>} holes les trous de la map, dans l'ordre
 * @param {number[]} from départ `[x, y, z]`
 * @param {number[]} to trou `[x, y, z]`
 * @returns {number[][]|null}
 */
export function routeForHole(plan, holes, from, to) {
  if (!plan || !from || !to) return null;
  const routes = routesForCourse(plan, holes);
  const key = [Math.round(from[0]), Math.round(from[2]), Math.round(to[0]), Math.round(to[2])].join(",");
  for (let i = 0; i < routes.length; i++) {
    const entry = routes[i];
    const entryKey = [Math.round(entry.tee[0]), Math.round(entry.tee[2]), Math.round(entry.hole[0]), Math.round(entry.hole[2])].join(",");
    if (entryKey === key) return entry.route;
  }
  return null;
}

/**
 * Les emplacements des trous d'une zone : les départs sur un anneau, les greens
 * à `insetShare` de l'anneau en dedans, décalés d'un cran — le départ d'un trou
 * tombe à côté du green du précédent.
 */
function layoutSpots(plan, options) {
  return spotsProgress(plan, options).run();
}

/* Le budget d'un tick pour la recherche des emplacements : les rotations se
 * construisent par six, se testent par trois, et les tracés séchés — les plus
 * chers — un par un. */
const SPOTS_BUILD_PER_TICK = 2;
const SPOTS_BARE_PER_TICK = 3;
/* Les rotations de l'anneau : tout le tour, tous les 5° (72). Les trous sont
 * posés sur trois secteurs écartés ; une rotation fait glisser ces secteurs
 * autour du lac, et l'une d'elles le laisse dans un vide. */
const ROTATIONS = 72;
const WEDGE_STEP = (Math.PI * 2) / ROTATIONS;
/* Combien de rotations on calcule « pour de vrai » (tracés séchés) quand
 * aucune ne passe le test rapide. */
const DRY_ROTATIONS = 24;

/**
 * Les emplacements des trous, calculés **en morceaux** : `tick()` fait une
 * poignée de rotations et rend la main.
 *
 * Trois étapes, dans l'ordre — et chacune coûte cher assez pour mériter son
 * propre tick :
 *
 *   1. construire les 72 rotations de l'anneau (les marques, décalées au sec) —
 *      un tour complet, tous les 5° ;
 *   2. tester la spirale **nue** de chacune : dès qu'une passe à la marge
 *      voulue, c'est la bonne (le séchage ne fait que s'écarter de l'eau) ;
 *   3. aucune : calculer pour de vrai les tracés séchés, rotation par rotation,
 *      et prendre la **première entièrement sèche** (la plus sèche en dernier
 *      recours).
 *
 * Voir `layoutSpots` pour la version d'un seul coup (tests, code hors tick).
 */
function spotsProgress(plan, options) {
  const settings = GEN.course || {};
  const count = clamp(Math.round(Number(options && options.count) || Number(settings.holes) || 3), 1, 6);
  const ring = clamp(Number(options && options.ring) || Number(settings.ring) || 0.84, 0.3, 0.95);
  const radius = Math.max(20, Math.round(plan.half * ring));
  const share = clamp(settings.insetShare === undefined ? 0.26 : Number(settings.insetShare), 0.05, 0.9);
  /* L'écart entre deux secteurs : chaque trou laisse un vide de chaque côté de
   * sa frontière, si bien que le green d'un trou et le départ du suivant ne se
   * touchent jamais — ils sont « opposés » sur la carte, chacun chez lui. */
  const wedge = (Math.PI * 2) / count;
  const gap = Math.min(wedge * 0.3, 0.62);
  const greenRadius = Math.max(10, Math.round(radius * (1 - share)));
  const pads = GEN.pads || {};
  const bunkers = GEN.bunkers || {};
  const bunkerReach = Math.round(Number(bunkers.ring) || 10) + Math.round(Number(bunkers.radius && bunkers.radius[1]) || 8);
  const teeClearance = Math.round(Number(pads.teeRadius) || 10) + 4;
  const holeClearance = Math.max(
    Math.round(Number(pads.finishRadius) || 20),
    Math.round(Number(pads.greenRadius) || 11),
    bunkerReach,
  ) + 4;

  /* Les marques d'une rotation donnée. */
  const spotsAt = function (phase) {
    const spots = [];
    for (let i = 0; i < count; i++) {
      /* Le secteur du trou, écarté de la frontière des deux côtés : le départ
       * ouvre le secteur, le green le ferme, et la route ne sort jamais de là. */
      const angle0 = phase + i * wedge + gap / 2;
      const angle1 = phase + (i + 1) * wedge - gap / 2;
      const tee = drySpot(plan, ringPoint(plan.centre, radius, angle0), teeClearance);
      const hole = drySpot(plan, ringPoint(plan.centre, greenRadius, angle1), holeClearance);
      if (!tee || !hole) continue;
      if (Math.hypot(tee[0] - hole[0], tee[2] - hole[2]) < 40) continue;
      spots.push({ tee: tee, hole: hole, angle0: angle0, angle1: angle1 });
    }
    return spots;
  };

  const base = -Math.PI / 2 + (hash2D(plan.seed, 1, 71) - 0.5) * 0.5;
  const lakes = (plan && plan.lakes) || [];
  /* Sans lac, aucun tracé ne peut tomber dans l'eau : les marques de la
   * rotation de base suffisent, et c'est immédiat. */
  if (!lakes.length) {
    let ready = null;
    return {
      spots: null,
      tick: function () {
        if (!ready) ready = spotsAt(base);
        return { done: true, spots: ready, work: 0 };
      },
      run: function () {
        return spotsAt(base);
      },
    };
  }

  /* Un lac peut barrer un secteur entier : on fait alors **tourner le parcours**
   * (les trois trous ensemble, donc les secteurs restent disjoints) jusqu'à ce
   * que les trois tracés passent à sec. C'est le placement qui évite l'eau ;
   * `sectorRoute` n'a plus qu'à corriger les derniers frôlements.
   *
   * Le test de chaque rotation est la spirale **nue** (sans le séchage) : si elle
   * passe déjà à la marge voulue, le tracé définitif aussi — le séchage ne fait
   * que s'écarter de l'eau. C'est cent fois moins cher que de calculer les trois
   * tracés séchés. */
  const margin = routeWaterMargin();
  const bare = function (spots) {
    for (let i = 0; i < spots.length; i++) {
      const spot = spots[i];
      const seed = mixSeeds(plan.seed, spot.tee[0], spot.tee[2], spot.hole[0], spot.hole[2]);
      const points = sectorRoute(plan, [spot.tee[0], spot.tee[2]], [spot.hole[0], spot.hole[2]], seed, {
        flatten: 1,
        dry: false,
        angle0: spot.angle0,
        angle1: spot.angle1,
      });
      if (waterCount(plan, points, margin) > 0) return null;
    }
    return spots;
  };

  const rotations = [];
  let built = 0;
  let phase = "build";
  let turn = 0;
  let best = null;
  let bestWet = Infinity;
  let result = null;

  return {
    spots: null,
    tick: function () {
      if (result) return { done: true, spots: result, work: 0 };

      if (phase === "build") {
        let work = 0;
        while (built < ROTATIONS && work < SPOTS_BUILD_PER_TICK) {
          const spots = spotsAt(base + built * WEDGE_STEP);
          if (spots.length >= count) rotations.push(spots);
          built++;
          work++;
        }
        if (built >= ROTATIONS) {
          if (!rotations.length) {
            result = [];
            return { done: true, spots: result, work: work };
          }
          phase = "bare";
          turn = 0;
        }
        return { done: false, spots: null, work: work };
      }

      if (phase === "bare") {
        let work = 0;
        while (turn < rotations.length && work < SPOTS_BARE_PER_TICK) {
          work++;
          if (bare(rotations[turn])) {
            result = rotations[turn];
            return { done: true, spots: result, work: work };
          }
          turn++;
        }
        if (turn >= rotations.length) {
          phase = "dry";
          turn = 0;
        }
        return { done: false, spots: null, work: work };
      }

      /* Les tracés séchés : une rotation par tick (c'est la passe chère). La
       * première **entièrement sèche** gagne ; à défaut, la moins mouillée —
       * `sectorRoute` pousse de toute façon chaque point hors de l'eau, donc ce
       * dernier cas ne devrait plus arriver. */
      const spots = rotations[turn];
      let wet = 0;
      for (let i = 0; i < spots.length; i++) {
        const spot = spots[i];
        const seed = mixSeeds(plan.seed, spot.tee[0], spot.tee[2], spot.hole[0], spot.hole[2]);
        const points = sectorRoute(plan, [spot.tee[0], spot.tee[2]], [spot.hole[0], spot.hole[2]], seed, {
          flatten: 1,
          angle0: spot.angle0,
          angle1: spot.angle1,
        });
        wet += waterCount(plan, points, margin);
        if (wet) break;
      }
      if (!wet) {
        result = spots;
        return { done: true, spots: result, work: 1 };
      }
      if (wet < bestWet) {
        bestWet = wet;
        best = spots;
      }
      turn++;
      if (turn >= rotations.length || turn >= DRY_ROTATIONS) {
        result = best || rotations[0];
        return { done: true, spots: result, work: 1 };
      }
      return { done: false, spots: null, work: 1 };
    },
    run: function () {
      let state = this.tick();
      while (!state.done) state = this.tick();
      return state.spots;
    },
  };
}

/**
 * Le parcours d'une zone : des trous posés sur un anneau, à la manière d'un
 * vrai golf — le départ d'un trou est à côté du green du précédent, ce qui fait
 * le tour de la map, et chaque trou a SA route, longue, qui serpente.
 *
 * **Les routes d'une même zone ne se croisent jamais** (voir `routesForCourse`) :
 * ni entre elles, ni avec le tablier ou le green d'un autre trou.
 *
 * Rien n'est tiré au moment de jouer : tout vient du seed du plan, donc une map
 * regénérée dans un autre monde a exactement les mêmes trous.
 *
 * @param {object} plan
 * @param {{count?:number, ring?:number}} [options]
 * @returns {Array<{tee:number[], hole:number[], par:number, route:number[][]}>}
 */
export function layoutForPlan(plan, options) {
  return layoutSteps(plan, options).run();
}

/**
 * Le parcours d'une zone, calculé **en morceaux** : `tick()` fait un pas et rend
 * la main.
 *
 * Un parcours de 256 × 256 coûte de 15 à 150 ms selon le seed (les rotations de
 * l'anneau, puis les tracés, qui essaient jusqu'à 64 fois avant de trouver une
 * route qui ne croise rien). Dans un tick du moteur, c'est trop : il coupe le
 * code du monde (« World code tick: internalError: Interrupted »). Le calcul est
 * donc étalé — quelques rotations par tick, puis quelques essais de tracé —
 * pendant que le joueur regarde sa map se construire.
 *
 * Le résultat est **exactement** celui de `layoutForPlan` : même seed, mêmes
 * trous, mêmes routes, et les routes sont mises dans le cache comme si
 * `routesForCourse` les avait calculées (la peinture les retrouve sans rien
 * recalculer).
 *
 * @returns {{tick:Function, run:Function, stage:string}}
 */
export function layoutSteps(plan, options) {
  const settings = GEN.course || {};
  const estimate = Math.max(1, Number(settings.shotEstimate) || 55);
  const halfWidth = Math.max(1, Math.round(Number(settings.halfWidth) || 4));
  const spacing = spotsProgress(plan, options);
  let stage = "spots";
  let spots = null;
  let routing = null;
  let layout = null;

  const job = {
    get stage() {
      return stage;
    },
    get layout() {
      return layout;
    },
    tick: function () {
      if (layout) return { done: true, stage: "done", layout: layout, work: 0 };
      if (!spots) {
        const state = spacing.tick();
        if (!state.done) return { done: false, stage: "spots", work: state.work };
        spots = state.spots || [];
        stage = "routes";
        if (!spots.length) {
          layout = [];
          return { done: true, stage: "done", layout: layout, work: 0 };
        }
        routing = routeProgress(plan, spots);
        return { done: false, stage: "routes", work: 0 };
      }
      const state = routing.tick();
      if (!state.done) return { done: false, stage: "routes", work: state.work };
      /* Même cache que `routesForCourse` : la peinture de la map retrouve son
       * tracé au bloc près, sans le recalculer. */
      const key = routeKeyOf(plan, normalizeHoles(spots));
      if (courseRoutesCache.size >= ROUTE_CACHE_LIMIT) {
        courseRoutesCache.delete(courseRoutesCache.keys().next().value);
      }
      courseRoutesCache.set(key, state.routes);
      layout = [];
      for (let i = 0; i < state.routes.length; i++) {
        layout.push({
          tee: state.routes[i].tee,
          hole: state.routes[i].hole,
          par: parForLength(polylineLength(state.routes[i].route), estimate),
          route: state.routes[i].route,
          halfWidth: halfWidth,
          /* Le secteur des marques idéales : la peinture s'en sert pour
           * retrouver exactement cette route (même clé de cache), au lieu de
           * recalculer un tracé qui la croiserait peut-être. */
          angle0: spots[i].angle0,
          angle1: spots[i].angle1,
        });
      }
      stage = "done";
      return { done: true, stage: "done", layout: layout, work: 0 };
    },
    run: function () {
      let state = this.tick();
      while (!state.done) state = this.tick();
      return state.layout;
    },
  };
  return job;
}
