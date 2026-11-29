/* Génération d'une zone de golf : le plan, sans monde Bloxd.
 *
 * Module pur : on décrit une zone (bruit, relief, fairway, green) et on la
 * découpe en rectangles `[p1, p2, block]` que `src/game/generator.js` posera
 * quelques centaines de blocs à la fois. Ici, aucun `api`, donc tout est
 * testable : la forme du green, le tracé du fairway, la palette, le coût.
 *
 * Le bruit est un value noise maison sur un hash entier (pas de `Math.sin`
 * bricolé) : le même seed donne exactement la même zone, sur n'importe quel
 * moteur JS.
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

/** Quatre octaves de bruit : du relief large et des détails. */
export function fractalNoise(x, z, seed) {
  let value = 0;
  let scale = 0.045;
  let amplitude = 1;
  let totalAmplitude = 0;
  for (let i = 0; i < 4; i++) {
    value += smoothNoise(x * scale, z * scale, seed + i * 7919) * amplitude;
    totalAmplitude += amplitude;
    scale *= 2;
    amplitude *= 0.5;
  }
  return value / totalAmplitude;
}

/* ------------------------------------------------------------------ *
 * Plan
 * ------------------------------------------------------------------ */

/**
 * Décrit une zone.
 *
 * @param {{seed:number, centre:number[], size?:number}} options
 *   `centre` = les coordonnées monde choisies au hasard.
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

  /* Le trou est près du centre, le départ au sud de la zone : la longueur du
   * fairway est donc ~80 % de la taille, et le green reste dans la zone. */
  const holeRel = { x: Math.round(size * 0.05), z: Math.round(size * 0.1) };
  const teeRel = { x: 0, z: -Math.round(size * 0.34) };

  return {
    seed,
    size,
    centre: [centreX, centreY, centreZ],
    minX: centreX - half,
    maxX: centreX + half,
    minZ: centreZ - half,
    maxZ: centreZ + half,
    half,
    teeRel,
    holeRel,
    /* Bloc de départ / bloc du trou, en coordonnées monde (y = surface). */
    tee: { x: centreX + teeRel.x, y: centreY + GEN.heights.tee, z: centreZ + teeRel.z },
    hole: { x: centreX + holeRel.x, y: centreY + GEN.heights.hole, z: centreZ + holeRel.z },
  };
}

/* ------------------------------------------------------------------ *
 * Forme
 * ------------------------------------------------------------------ */

/** Position relative au centre de la zone. */
function rel(plan, x, z) {
  return { x: x - plan.centre[0], z: z - plan.centre[2] };
}

/**
 * Rayon du green dans une direction : le rayon demandé, modulé par le bruit,
 * pour un contour organique plutôt qu'un cercle parfait.
 */
export function greenRadiusAt(plan, dx, dz) {
  const angle = Math.atan2(dz, dx);
  const wobble = Math.cos(angle * 3 + plan.seed * 0.7) * 0.5 + Math.cos(angle * 5 - plan.seed * 0.3) * 0.5;
  return GEN.green.radius * (1 + wobble * GEN.green.wobble);
}

/** Le point est-il dans le green (autour du trou) ? */
export function inGreen(plan, x, z) {
  const dx = x - plan.centre[0] - plan.holeRel.x;
  const dz = z - plan.centre[2] - plan.holeRel.z;
  const distance = Math.sqrt(dx * dx + dz * dz);
  if (distance > GEN.green.radius * (1 + GEN.green.wobble)) return false;
  return distance <= greenRadiusAt(plan, dx, dz);
}

/** Avancement le long du fairway (0 au départ, 1 au trou), ou null hors bande. */
function fairwayProgress(plan, z) {
  const from = plan.centre[2] + plan.teeRel.z;
  const to = plan.centre[2] + plan.holeRel.z;
  if (to === from) return null;
  const t = (z - from) / (to - from);
  if (t < 0 || t > 1) return null;
  return t;
}

/** Axe du fairway à cet avancement : il serpente entre le départ et le trou. */
export function fairwayAxis(plan, t) {
  const target = plan.centre[0] + plan.holeRel.x;
  const start = plan.centre[0] + plan.teeRel.x;
  const straight = start + (target - start) * t;
  /* sin(0) = sin(2π) = 0 : l'axe passe exactement par le départ et le trou. */
  const wave = Math.sin(t * Math.PI * 2) * GEN.fairway.bend;
  return straight + wave;
}

/**
 * Type de terrain d'une case : "green", "fairway" ou "rough", et sa hauteur.
 * La hauteur est la couche de surface (le bloc que la balle touche).
 */
export function cellAt(plan, x, z) {
  if (inGreen(plan, x, z)) {
    return { kind: "green", y: plan.hole.y, block: GEN.blocks.green, vegetation: false };
  }

  const t = fairwayProgress(plan, z);
  if (t !== null) {
    const axis = fairwayAxis(plan, t);
    const width = GEN.fairway.halfWidth * (0.8 + 0.4 * smoothNoise(x * 0.08, z * 0.08, plan.seed + 31));
    const distance = Math.abs(x - axis);
    const corridorY = Math.round(GEN.heights.tee + (GEN.heights.hole - GEN.heights.tee) * t);

    if (distance <= width) {
      const nearTee =
        Math.abs(x - (plan.centre[0] + plan.teeRel.x)) <= GEN.fairway.teeClear &&
        Math.abs(z - (plan.centre[2] + plan.teeRel.z)) <= GEN.fairway.teeClear;
      return {
        kind: "fairway",
        y: plan.centre[1] + corridorY,
        block: GEN.blocks.fairway,
        /* La végétation est le bloc +1 du fairway — sauf autour du départ, où
         * la balle doit apparaître dans de l'air franc. */
        vegetation: !nearTee,
      };
    }

    /* Épaule : sous le rough qui borde le fairway, on limite l'écart de
     * hauteur pour éviter une falaise de 5 blocs au bord du green. */
    if (distance <= width + GEN.heights.shoulder) {
      const relief = roughHeight(plan, x, z);
      const shoulderY = clamp(relief, corridorY - 1, corridorY + 1);
      return { kind: "rough", y: plan.centre[1] + shoulderY, block: GEN.blocks.rough, vegetation: false };
    }
  }

  return { kind: "rough", y: plan.centre[1] + roughHeight(plan, x, z), block: GEN.blocks.rough, vegetation: false };
}

/** Relief du rough : 1 → 6 blocs au-dessus du Y choisi. */
function roughHeight(plan, x, z) {
  const value = fractalNoise(x, z, plan.seed);
  const span = Math.max(0, GEN.heights.roughMax - GEN.heights.roughMin);
  return GEN.heights.roughMin + Math.floor(value * (span + 1));
}

/* ------------------------------------------------------------------ *
 * Rectangles
 * ------------------------------------------------------------------ */

/**
 * Les rectangles d'une ligne `z`, groupés par (bloc, hauteur, végétation).
 *
 * Un rect de sol fait `thick` blocs d'épaisseur (de `y - thick + 1` à `y`) :
 * la zone flotte, deux couches suffisent et coûtent deux fois moins qu'un
 * remplissage massif.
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
      /* Un appel ne peut pas dépasser `maxRect` blocs de long. */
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
      start = end + 1;
    }
    run = null;
  };

  for (let x = plan.minX; x <= plan.maxX; x++) {
    const cell = cellAt(plan, x, z);
    const key = cell.block + "|" + cell.y + "|" + (cell.vegetation ? 1 : 0);
    if (run && run.key === key) {
      run.end = x;
    } else {
      flush();
      run = { key, start: x, end: x, y: cell.y, block: cell.block, vegetation: cell.vegetation };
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
