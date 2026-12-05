/* Les parcours du monde ouvert : OÙ sont les trous, et de quelle taille.
 *
 * Le monde est un carré de 1 000 × 1 000 (`OPEN.world`) rempli de greens :
 * une centaine, de toutes tailles. **Plus on s'éloigne du milieu, plus ils
 * sont grands** — ~30 blocs de diamètre autour du spawn, ~100 au bord, et
 * 144 aux quatre coins, qui sont les parcours « championnat » du monde.
 *
 * Il n'y a **pas de départ** : on pose sa balle de practice où on veut et on
 * joue vers le green. Un parcours n'est donc, ici, qu'un plateau tondu avec un
 * green, un trou, un drapeau et des bunkers.
 *
 * TOUT EST CALCULÉ, RIEN N'EST STOCKÉ. Le placement ne dépend que du seed
 * (`OPEN.courses.seed`) : deux joueurs voient les mêmes parcours, et le même
 * monde se retrouve intact après un redémarrage. Une colonne demande « quel
 * parcours est ici ? » et la réponse est la même pour tout le monde, sans
 * table.
 *
 * Le module est PUR : aucune `api`, aucun accès au monde. Il rend des
 * coordonnées et des rayons ; c'est `terrain.js` qui en fait des blocs.
 */

import { hash2D } from "../core/gen.js";
import { OPEN } from "./config.js";

/* Un parcours : son centre, son rayon, le rayon de son green, ses bunkers et
 * son plateau (calculé par `terrain.js`, qui seul connaît le relief). */
function makeCourse(id, x, z, radius) {
  const settings = OPEN.courses;
  const green = Math.max(Number(settings.minGreen) || 4, Math.round(radius * Number(settings.greenRatio)));

  /* Les bunkers : deux ou trois disques de sable sur la couronne du green, un
   * peu en retrait, comme autour d'un vrai green. Leur taille suit celle du
   * parcours (un bunker de 2 blocs sur un green de 60 serait ridicule). */
  const bunkers = [];
  const count = Math.max(0, Math.round(Number(settings.bunkers) || 0));
  for (let i = 0; i < count; i++) {
    const angle = hash2D(id, i, settings.seed + 61) * Math.PI * 2;
    /* Entre le bord du green et la moitié du parcours : on ne marche pas
     * dessus en arrivant, on ne le rate pas non plus. */
    const ring = (green + radius) / 2;
    const radiusOfBunker = Math.max(1, Math.round(radius * 0.12));
    bunkers.push({
      x: Math.round(x + Math.cos(angle) * ring),
      z: Math.round(z + Math.sin(angle) * ring),
      r: radiusOfBunker,
    });
  }

  return {
    id,
    x,
    z,
    radius,
    green,
    bunkers,
    /* Le diamètre, ce que le panneau affiche. */
    diameter: radius * 2,
  };
}

/* Le rayon d'un parcours à une distance `d` du milieu du monde : c'est la
 * règle du monde — plus loin, plus grand. */
function radiusAt(distance) {
  const settings = OPEN.courses;
  const half = Math.max(1, OPEN.world.size / 2);
  const t = Math.max(0, Math.min(1, distance / half));
  return Number(settings.minRadius) + (Number(settings.maxRadius) - Number(settings.minRadius)) * t;
}

/* Le placement, une fois pour toutes. */
let layout = null;
/* L'index spatial : une case de 128 blocs, et les parcours dont le centre y
 * tombe. Un parcours fait au plus `maxRadius + blend` (60 blocs) de rayon, donc
 * tout ce qui peut toucher une case est dans cette case ou dans une voisine. */
const CELL = 128;
let grid = null;

function buildLayout() {
  const settings = OPEN.courses;
  const half = OPEN.world.size / 2;
  /* On garde la montagne du bord libre : un parcours ne colle jamais à la
   * falaise, sinon sa plaine mangerait le relief du bord. */
  const limit = half - Math.max(4, Math.round(OPEN.world.wall)) - Math.max(4, Math.round(settings.blend));
  const placed = [];

  /* 1. Les quatre coins : les plus grands parcours du monde. Posés d'abord,
   *    pour que les anneaux se placent autour d'eux. */
  const corner = Math.round(Number(settings.corners) || 0);
  if (corner > 0) {
    const radius = Math.max(1, Math.round(Number(settings.cornerRadius) || 0));
    const spots = [
      [corner, corner],
      [corner, -corner],
      [-corner, corner],
      [-corner, -corner],
    ];
    for (let i = 0; i < spots.length; i++) {
      placed.push(makeCourse(placed.length, spots[i][0], spots[i][1], radius));
    }
  }

  /* 2. Les anneaux, du milieu vers le bord : chacun propose des places, et une
   *    place n'est gardée que si elle ne touche personne. */
  const from = Math.max(0, Number(settings.from));
  const to = Math.max(from, Number(settings.to));
  const step = Math.max(8, Number(settings.step));
  for (let ring = from; ring <= to; ring += step) {
    const radius = radiusAt(ring);
    /* Combien de parcours tiennent sur cet anneau : la circonférence, divisée
     * par la place qu'il faut à un parcours et à son herbe. */
    const spacing = radius * 2 + Math.max(2, Number(settings.gap));
    const count = Math.max(6, Math.floor((2 * Math.PI * ring) / spacing));
    /* Un décalage par anneau : sinon les parcours s'alignent en rayons. */
    const offset = hash2D(ring, 0, settings.seed + 71) * Math.PI * 2;
    for (let i = 0; i < count; i++) {
      const angle = offset + (i / count) * Math.PI * 2;
      /* Un peu de hasard, mais PAS sur la taille relative : la règle « plus
       * loin, plus grand » doit rester vraie à l'œil. */
      const distance = ring * (0.94 + hash2D(ring, i, settings.seed + 72) * 0.12);
      const jitter = 0.94 + hash2D(ring, i, settings.seed + 73) * 0.12;
      const size = Math.max(4, Math.round(radiusAt(distance) * jitter));
      const x = Math.round(Math.cos(angle) * distance);
      const z = Math.round(Math.sin(angle) * distance);

      /* Entièrement dans le monde, et pas dans la montagne du bord. */
      if (Math.abs(x) + size > limit || Math.abs(z) + size > limit) continue;
      /* Rien autour du spawn : il doit rester une plaine nette. */
      const toSpawn = Math.hypot(x - OPEN.spawn[0], z - OPEN.spawn[2]);
      if (toSpawn < Number(settings.clear) + size) continue;

      /* Et jamais à cheval sur un autre parcours. */
      let free = true;
      for (let p = 0; p < placed.length; p++) {
        const other = placed[p];
        const apart = Math.hypot(other.x - x, other.z - z);
        if (apart < other.radius + size + Number(settings.gap)) {
          free = false;
          break;
        }
      }
      if (!free) continue;
      placed.push(makeCourse(placed.length, x, z, size));
    }
  }

  return placed;
}

/** Tous les parcours du monde, dans l'ordre où ils ont été placés. */
export function courses() {
  if (!layout) layout = buildLayout();
  return layout;
}

/** Le nombre de parcours (le panneau l'affiche). */
export function courseCount() {
  return courses().length;
}

function buildGrid() {
  const index = new Map();
  const all = courses();
  for (let i = 0; i < all.length; i++) {
    const course = all[i];
    const cx = Math.floor(course.x / CELL);
    const cz = Math.floor(course.z / CELL);
    const key = cx + "," + cz;
    if (!index.has(key)) index.set(key, []);
    index.get(key).push(course);
  }
  return index;
}

/**
 * Le parcours qui contient ce point, ou dont le raccord le touche.
 *
 * @returns {{course:Object, distance:number}|null}
 *   `distance` est la distance au centre, en blocs. `null` : on est en pleine
 *   nature.
 */
export function courseAt(x, z) {
  if (!grid) grid = buildGrid();
  const cx = Math.floor(x / CELL);
  const cz = Math.floor(z / CELL);
  /* Assez large pour le plus grand parcours du monde — les coins sont plus
   * grands que `maxRadius` — plus son raccord. */
  const reach =
    Math.max(Number(OPEN.courses.maxRadius), Number(OPEN.courses.cornerRadius)) +
    Number(OPEN.courses.blend) +
    2;
  let best = null;
  let bestDistance = Infinity;
  for (let dx = -1; dx <= 1; dx++) {
    for (let dz = -1; dz <= 1; dz++) {
      const bucket = grid.get(cx + dx + "," + (cz + dz));
      if (!bucket) continue;
      for (let i = 0; i < bucket.length; i++) {
        const course = bucket[i];
        /* Un test de boîte d'abord : deux soustractions valent mieux qu'un
         * `hypot` sur une centaine de parcours par colonne. */
        const ax = Math.abs(course.x - x);
        const az = Math.abs(course.z - z);
        if (ax > reach || az > reach) continue;
        const distance = Math.hypot(course.x - x, course.z - z);
        if (distance <= course.radius + Number(OPEN.courses.blend) && distance < bestDistance) {
          best = course;
          bestDistance = distance;
        }
      }
    }
  }
  return best ? { course: best, distance: bestDistance } : null;
}

/**
 * Le parcours le plus proche, même s'il est loin : le panneau dit toujours où
 * est le trou suivant. `null` seulement s'il n'y a aucun parcours.
 */
export function nearestCourse(x, z) {
  const all = courses();
  let best = null;
  let bestDistance = Infinity;
  for (let i = 0; i < all.length; i++) {
    const distance = Math.hypot(all[i].x - x, all[i].z - z) - all[i].radius;
    if (distance < bestDistance) {
      best = all[i];
      bestDistance = distance;
    }
  }
  return best ? { course: best, distance: Math.max(0, bestDistance) } : null;
}

/** La taille du monde, en blocs (côté du carré). */
export function worldSize() {
  return Math.max(64, Math.round(OPEN.world.size));
}

/** La moitié du monde : de -half à +half - 1. */
export function worldHalf() {
  return worldSize() / 2;
}

/** `true` si cette colonne est dans le monde (hors montagne du bord). */
export function insideWorld(x, z) {
  const half = worldHalf();
  return x >= -half && x < half && z >= -half && z < half;
}
