/* Génération d'une zone de golf : le plan, sans monde Bloxd.
 *
 * Une zone, c'est **des collines, et rien d'autre** : un sol de fairway
 * (`Overgrown Pine Grass Block`) avec sa végétation (`Pine Grass`) sur toutes
 * les cases +1, posé sur `thick` couches. Pas de couloir, pas de falaise, pas
 * de rough : la forme du parcours vient APRÈS, quand le joueur marque son
 * départ et son trou (voir `src/game/paint.js`), et ces marques ne changent
 * pas le relief — elles échangent des blocs de surface.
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
 * Décrit une zone : un carré de `size` blocs centré sur `centre`, dont la
 * surface ondule de 0 à `GEN.hills.amplitude` blocs.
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

  return {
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
    /* Fréquence du bruit : toujours ~2 collines par zone, quelle que soit sa
     * taille. */
    scale: Math.max(0.001, (Number(GEN.hills.waves) || 2) / Math.max(8, size)),
  };
}

/** Hauteur (relative au Y du plan) d'une colonne : 0 → `GEN.hills.amplitude`. */
export function reliefAt(plan, x, z) {
  const value = fractalNoise(x, z, plan.seed, plan.scale, GEN.hills.octaves);
  return Math.round(value * Math.max(0, Number(GEN.hills.amplitude) || 0));
}

/** Y de la surface (le bloc sur lequel on marche) d'une colonne. */
export function heightAt(plan, x, z) {
  return plan.baseY + reliefAt(plan, x, z);
}

/**
 * La case (x, z) de la zone.
 * @returns {{kind:string, y:number, block:string, vegetation:boolean}}
 */
export function cellAt(plan, x, z) {
  return {
    kind: "fairway",
    y: heightAt(plan, x, z),
    block: GEN.blocks.fairway,
    vegetation: true,
  };
}

/* ------------------------------------------------------------------ *
 * Les arbres
 * ------------------------------------------------------------------ */

/**
 * Les arbres d'une zone. Rien n'est tiré au sort au moment de planter : une
 * grille de `GEN.trees.spacing` blocs, un candidat par case, **décalé dans sa
 * case** par le hash du seed (sinon on verrait un damier). `chance` laisse des
 * trouées, `clearing` garde un rond vide au centre — c'est là que le joueur
 * arrive.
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
  const spacing = Math.max(2, Math.round(Number(settings.spacing) || 5));
  const chance = clamp(settings.chance === undefined ? 0.9 : Number(settings.chance), 0, 1);
  const minTrunk = Math.max(1, Math.round(Number(settings.minTrunk) || 1));
  const maxTrunk = Math.max(minTrunk, Math.round(Number(settings.maxTrunk) || minTrunk));
  const clearing = Math.max(0, Math.round(Number(settings.clearing) || 0));
  const centre = Array.isArray(plan.centre) ? plan.centre : [0, 0, 0];
  const trees = [];

  for (let gx = plan.minX; gx <= plan.maxX; gx += spacing) {
    for (let gz = plan.minZ; gz <= plan.maxZ; gz += spacing) {
      /* Une case sur dix reste vide : la forêt respire. */
      if (hash2D(gx, gz, plan.seed + 101) > chance) continue;
      const x = clamp(gx + Math.floor(hash2D(gx, gz, plan.seed + 202) * spacing), plan.minX, plan.maxX);
      const z = clamp(gz + Math.floor(hash2D(gx, gz, plan.seed + 303) * spacing), plan.minZ, plan.maxZ);
      /* Le rond où le joueur apparaît reste dégagé. */
      if (clearing > 0 && Math.max(Math.abs(x - centre[0]), Math.abs(z - centre[2])) <= clearing) continue;
      const kind = species[Math.min(species.length - 1, Math.floor(hash2D(gx, gz, plan.seed + 404) * species.length))];
      const height = minTrunk + Math.floor(hash2D(gx, gz, plan.seed + 505) * (maxTrunk - minTrunk + 1));
      trees.push({
        x: x,
        z: z,
        y: heightAt(plan, x, z),
        height: Math.min(maxTrunk, Math.max(minTrunk, height)),
        log: kind.log,
        leaves: kind.leaves,
      });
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
 * Les rectangles d'une ligne `z`, groupés par hauteur.
 *
 * Un rect de sol fait `thick` blocs d'épaisseur (de `y - thick + 1` à `y`) :
 * la zone flotte, deux couches suffisent et coûtent deux fois moins qu'un
 * remplissage massif. La végétation est un rect de plus, à `y + 1`.
 *
 * @returns {{p1:number[], p2:number[], block:string, cost:number}[]}
 */
export function rowRects(plan, z) {
  const thick = Math.max(1, Math.round(Number(GEN.thick) || 1));
  const maxRect = Math.max(1, Math.round(Number(GEN.budget.maxRectBlocks) || 360));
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
        block: GEN.blocks.fairway,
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
      start = end + 1;
    }
    run = null;
  };

  for (let x = plan.minX; x <= plan.maxX; x++) {
    const cell = cellAt(plan, x, z);
    if (run && run.y === cell.y) {
      run.end = x;
    } else {
      flush();
      run = { start: x, end: x, y: cell.y, vegetation: cell.vegetation };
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
