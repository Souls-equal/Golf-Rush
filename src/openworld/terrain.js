/* Le terrain du monde ouvert : un calcul pur, sans `api`.
 *
 * Tout sort du seed (`OPEN.seed`) : la hauteur d'une colonne, son bloc de
 * surface, son eau, sa végétation et ses arbres. Deux appels avec les mêmes
 * coordonnées donnent exactement la même colonne — c'est ce qui permet de
 * générer le monde par morceaux, dans n'importe quel ordre, sans jamais le
 * stocker : le terrain EST son seed.
 *
 * Les blocs sont des noms de Bloxd, choisis dans la palette classique :
 *
 *   - `Grass Block` en surface, `Dirt` puis `Stone` dessous ;
 *   - `Sand` au bord de l'eau et sous l'eau, `Water` pour les lacs ;
 *   - `Stone` sur les pentes hautes, `Snowy Messy Stone` sur les sommets ;
 *   - `Maple Log` / `Maple Leaves` et `Jungle Log` / `Jungle Leaves` pour la
 *     forêt, `Tall Grass` et trois fleurs pour les prairies.
 *
 * Rien ici ne lit le monde : `openWorld.js` s'occupe des blocs, du chargement
 * des chunks et du budget par tick.
 */

import { fractalNoise, hash2D, smoothNoise } from "../core/gen.js";
import { OPEN } from "./config.js";
import { courseAt, worldHalf } from "./courses.js";

/* Les essences d'arbre : deux, pour que la forêt ne soit pas monochrome. */
const SPECIES = [
  { log: "Maple Log", leaves: "Maple Leaves" },
  { log: "Jungle Log", leaves: "Jungle Leaves" },
];

/* Les fleurs des prairies. Trois, tirées au hasard d'une colonne. */
const FLOWERS = ["Dandelion", "Poppy", "Azure Bluet"];

/**
 * La hauteur BRUTE du relief, sans la plaine du spawn : entre `sea - 2` (fond
 * des lacs) et `groundY + peak + 2` (sommets).
 *
 * Trois bruits, chacun son rôle, tous tirés du même seed :
 *   - les collines (`scale`) donnent le relief de fond ;
 *   - les sommets (`scale * 2.3`) ne comptent que là où ils montent : une
 *     crête, pas une bosse de plus ;
 *   - le détail (`detail`) casse la régularité d'un bloc par-ci par-là.
 */
function rawHeight(x, z) {
  /* Le relief de fond. Le bruit est ÉTIRÉ autour de son milieu (0.5 → 0.5,
   * mais deux fois plus loin de chaque côté) : sans ça, les octaves moyennées
   * se tiennent toutes entre 0.4 et 0.6 et le monde entier est une plaine.
   * Étiré, il donne de vraies cuvettes (des lacs) et de vraies hauteurs. */
  const continent = (fractalNoise(x, z, OPEN.seed, OPEN.scale, 2) - 0.5) * 2 + 0.5;
  const base = OPEN.groundY + Math.round((clamp01(continent) - 0.5) * 2 * OPEN.amplitude);

  /* Les sommets : un second bruit, plus serré, dont seule la partie HAUTE
   * compte — et en carré, pour que la crête s'élargisse au lieu de sortir en
   * pointe. Ailleurs, il ne fait rien du tout. */
  const ridge = fractalNoise(x, z, OPEN.seed + 101, OPEN.scale * 2.6, 3);
  const rise = clamp01((ridge - OPEN.peakFrom) / Math.max(0.01, 1 - OPEN.peakFrom));
  let height = base;
  /* `rise^1.5` : la crête commence doucement (les contreforts montent), puis
   * s'affirme — une puissance plus forte ne donnait que des bosses. */
  if (rise > 0) height += Math.round(Math.pow(rise, 1.4) * OPEN.peak);

  /* Le détail : un ou deux blocs par-ci par-là, pour que le sol ne soit pas
   * une surface lisse de synthèse. */
  const bump = smoothNoise(x * OPEN.detail, z * OPEN.detail, OPEN.seed + 7);
  height += Math.round((bump - 0.5) * 2 * OPEN.detailAmp);
  return height;
}

function clamp01(value) {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/** La distance horizontale au spawn, en blocs. */
export function spawnDistance(x, z) {
  return Math.hypot(x - OPEN.spawn[0], z - OPEN.spawn[2]);
}

/**
 * Le Y du bloc de SURFACE d'une colonne (celui sur lequel on marche).
 *
 * La plaine du spawn est plate : `groundY` jusqu'à `OPEN.flat` blocs, puis on
 * rejoint le relief naturel jusqu'à `OPEN.blend`, en douceur (smoothstep) —
 * une marche d'escalier au milieu de la plaine se verrait tout de suite.
 */
/**
 * Le relief NATUREL, plaine du spawn comprise : ce que serait le monde sans
 * un seul parcours. C'est la base sur laquelle un parcours pose son plateau.
 */
export function baseHeight(x, z) {
  const natural = rawHeight(x, z);
  const distance = spawnDistance(x, z);
  if (distance <= OPEN.flat) return OPEN.groundY;
  if (distance >= OPEN.blend) return natural;
  const t = (distance - OPEN.flat) / Math.max(1, OPEN.blend - OPEN.flat);
  const eased = t * t * (3 - 2 * t);
  return Math.round(OPEN.groundY + (natural - OPEN.groundY) * eased);
}

/**
 * La montagne du bord : les `wall` derniers blocs montent en falaise. C'est ce
 * qui borne le monde — on ne sort pas d'un carré de 1 000 × 1 000, et on le
 * voit de loin. La montée est en `t²`, donc de plus en plus raide : plus de
 * trois blocs par colonne au bord, infranchissable à pied.
 */
export function wallLift(x, z) {
  const wall = Math.max(1, Math.round(OPEN.world.wall));
  const half = worldHalf();
  const edge = Math.min(half - Math.abs(x), half - Math.abs(z));
  if (edge >= wall) return 0;
  const t = 1 - Math.max(0, edge) / wall;
  return Math.round(t * t * OPEN.world.wallHeight);
}

/* La hauteur du plateau de chaque parcours : le relief à son centre, jamais
 * sous l'eau (un green ne se noie pas). Calculée une fois par parcours. */
const plateaus = new Map();

function plateauOf(course) {
  let height = plateaus.get(course.id);
  if (height === undefined) {
    height = Math.max(OPEN.sea + 2, baseHeight(course.x, course.z));
    plateaus.set(course.id, height);
  }
  return height;
}

/**
 * La hauteur du sol : le relief naturel, le plateau des parcours (plat, puis
 * raccordé en douceur) et la montagne du bord.
 *
 * `found` est le résultat de `courseAt(x, z)`, quand l'appelant l'a déjà : une
 * colonne le demande une fois, et s'en sert pour sa hauteur ET pour son bloc.
 */
export function heightAt(x, z, found) {
  const base = baseHeight(x, z);
  const hit = found === undefined ? courseAt(x, z) : found;
  if (hit) {
    const height = plateauOf(hit.course);
    const radius = hit.course.radius;
    if (hit.distance <= radius) return height;
    /* Le raccord : un smoothstep sur `blend` blocs, donc jamais de marche. */
    const blend = Math.max(1, Number(OPEN.courses.blend) || 1);
    const t = Math.min(1, (hit.distance - radius) / blend);
    const eased = t * t * (3 - 2 * t);
    return Math.round(height + (base - height) * eased);
  }
  return base + wallLift(x, z);
}

/**
 * La surface d'une colonne, en clair : le Y du bloc du dessus, son bloc, l'eau
 * au-dessus s'il y en a, et ce qui pousse dessus.
 *
 * Trois familles de colonnes, et rien d'autre :
 *   - sous le niveau de l'eau : fond de sable + eau jusqu'à `sea` ;
 *   - à hauteur de plage : du sable, pas d'eau ;
 *   - au-dessus : de l'herbe, de la roche sur les pentes, de la neige au
 *     sommet — et parfois une touffe ou une fleur.
 *
 * @returns {{x:number, z:number, y:number, top:string, water:number,
 *   plant:string|null, rock:boolean}}
 */
export function columnAt(x, z) {
  const hit = courseAt(x, z);
  const y = heightAt(x, z, hit);

  /* --- Les parcours ------------------------------------------------ *
   * Un plateau tondu, un green, un trou avec son drapeau, des bunkers.
   * Rien n'y pousse et il n'y pleut jamais : pas d'eau, pas de plante. */
  if (hit && hit.distance <= hit.course.radius) {
    const course = hit.course;
    /* Le trou : une seule colonne, au centre exact du parcours. */
    if (x === course.x && z === course.z) {
      return { x, z, y, top: OPEN.courses.hole, water: 0, plant: null, rock: false, flag: 3, course: course.id };
    }
    /* Les bunkers mordent le green, comme sur un vrai. */
    for (let i = 0; i < course.bunkers.length; i++) {
      const bunker = course.bunkers[i];
      if (Math.hypot(bunker.x - x, bunker.z - z) <= bunker.r) {
        return { x, z, y, top: OPEN.courses.sand, water: 0, plant: null, rock: false, flag: 0, course: course.id };
      }
    }
    /* Le green, puis le tablier tondu. */
    const top = hit.distance <= course.green ? OPEN.courses.green : OPEN.courses.plate;
    return { x, z, y, top, water: 0, plant: null, rock: false, flag: 0, course: course.id };
  }

  const wet = y <= OPEN.sea;

  /* Sous l'eau, et sur la plage : du sable. On ne plante rien là. */
  if (wet || y <= OPEN.sea + OPEN.beach) {
    return { x, z, y, top: "Sand", water: wet ? OPEN.sea : 0, plant: null, rock: false };
  }

  /* Les hauteurs : de la roche, puis de la neige. */
  const above = y - OPEN.groundY;
  if (above >= OPEN.snow) {
    return { x, z, y, top: "Snowy Messy Stone", water: 0, plant: null, rock: true };
  }
  if (above >= OPEN.rock) {
    return { x, z, y, top: "Stone", water: 0, plant: null, rock: true };
  }

  /* La prairie : de l'herbe, parfois une touffe ou une fleur — et jamais au
   * milieu de la plaine du spawn, qui doit rester nette. */
  let plant = null;
  if (spawnDistance(x, z) > OPEN.clear) {
    const plantRoll = hash2D(x, z, OPEN.seed + 31);
    if (plantRoll < 0.14) plant = "Tall Grass";
    else if (plantRoll < 0.17) plant = FLOWERS[Math.floor(hash2D(x, z, OPEN.seed + 32) * FLOWERS.length)];
  }
  return { x, z, y, top: "Grass Block", water: 0, plant, rock: false };
}

/**
 * Les arbres dont le feuillage peut toucher un rectangle de colonnes.
 *
 * Les arbres sont posés sur une GRILLE (une case de `treeGap` × `treeGap`
 * blocs, un candidat par case au plus) : c'est ce qui garantit qu'ils ne se
 * marchent pas dessus, et qu'on peut les retrouver depuis n'importe quel
 * chunk — un arbre à cheval sur deux chunks est écrit par les deux, chacun
 * pour sa moitié, sans jamais de doublon.
 *
 * `onGrass` est calculé par `columnAt`, donc un arbre ne pousse ni dans l'eau,
 * ni sur une plage, ni sur la neige — et jamais dans la plaine du spawn.
 *
 * @param {number} minX la borne basse en X (incluse)
 * @param {number} minZ la borne basse en Z (incluse)
 * @param {number} maxX la borne haute en X (incluse)
 * @param {number} maxZ la borne haute en Z (incluse)
 * @returns {{x:number, z:number, y:number, top:number, log:string,
 *   leaves:string}[]} `y` = sol, `top` = dernier bloc du tronc
 */
export function treesNear(minX, minZ, maxX, maxZ) {
  const gap = Math.max(2, Math.round(OPEN.treeGap));
  const reach = 3;
  const firstX = Math.floor((minX - reach) / gap);
  const lastX = Math.floor((maxX + reach) / gap);
  const firstZ = Math.floor((minZ - reach) / gap);
  const lastZ = Math.floor((maxZ + reach) / gap);
  const trees = [];

  for (let gx = firstX; gx <= lastX; gx++) {
    for (let gz = firstZ; gz <= lastZ; gz++) {
      if (hash2D(gx, gz, OPEN.seed + 501) > OPEN.treeChance) continue;
      const x = gx * gap + Math.floor(hash2D(gx, gz, OPEN.seed + 502) * gap);
      const z = gz * gap + Math.floor(hash2D(gx, gz, OPEN.seed + 503) * gap);
      /* La forêt est un bruit large : des bosquets, pas un gazon d'arbres. */
      if (fractalNoise(x, z, OPEN.seed + 504, 0.012, 2) < OPEN.forestFrom) continue;
      if (spawnDistance(x, z) < OPEN.clear + 6) continue;

      const column = columnAt(x, z);
      if (column.top !== "Grass Block") continue;

      const low = Math.min(OPEN.trunk[0], OPEN.trunk[1]);
      const high = Math.max(OPEN.trunk[0], OPEN.trunk[1]);
      const height = low + Math.floor(hash2D(x, z, OPEN.seed + 505) * (high - low + 1));
      const species = SPECIES[hash2D(x, z, OPEN.seed + 506) < 0.5 ? 0 : 1];
      trees.push({ x, z, y: column.y, top: column.y + height, log: species.log, leaves: species.leaves });
    }
  }
  return trees;
}

/**
 * Les blocs d'un arbre, feuillage compris, sans sortir d'un rectangle : c'est
 * ce qui permet d'écrire un arbre à cheval sur deux chunks sans déborder sur
 * le voisin (qui écrira sa moitié lui-même).
 *
 * Le feuillage est un classique : deux plateaux de 5 × 5 (coins coupés) autour
 * du sommet du tronc, puis un 3 × 3 et une croix.
 *
 * @returns {{x:number, y:number, z:number, block:string}[]}
 */
export function treeBlocks(tree, minX, minZ, maxX, maxZ) {
  const blocks = [];
  const inside = (x, z) => x >= minX && x <= maxX && z >= minZ && z <= maxZ;
  const put = (x, y, z, block) => {
    if (inside(x, z)) blocks.push({ x, y, z, block });
  };

  for (let y = tree.y + 1; y <= tree.top; y++) put(tree.x, y, tree.z, tree.log);

  const layers = [
    { dy: -1, radius: 2, corner: false },
    { dy: 0, radius: 2, corner: false },
    { dy: 1, radius: 1, corner: false },
    { dy: 2, radius: 1, corner: true },
  ];
  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i];
    for (let dx = -layer.radius; dx <= layer.radius; dx++) {
      for (let dz = -layer.radius; dz <= layer.radius; dz++) {
        const edgeX = Math.abs(dx) === layer.radius;
        const edgeZ = Math.abs(dz) === layer.radius;
        if (layer.corner && edgeX && edgeZ) continue;
        /* Les coins d'un plateau ne sont pas coupés : c'est une couronne
         * pleine, comme un vrai feuillage vu du dessus. */
        put(tree.x + dx, tree.top + layer.dy, tree.z + dz, tree.leaves);
      }
    }
  }
  return blocks;
}
