/* Les marques d'un trou, en opérations de peinture.
 *
 * Un trou, c'est deux blocs (le départ et le trou) et quatre formes autour :
 * le tablier du départ, le chemin qui les relie, l'anneau d'herbe du trou et le
 * green. Tout est calculé ici, à partir du seed de la map et des deux
 * positions — jamais d'un tirage.
 *
 * Deux appelants, et c'est pour ça que ce module existe : `actions.markTee` /
 * `actions.markHole` quand le joueur marque en marchant, et
 * `rebuild.js` quand il faut refaire l'herbe d'un trou déjà enregistré (map
 * jouée sur un monde où son terrain n'existe pas encore). Les deux doivent
 * donner **les mêmes blocs**, sinon une map ne serait pas la même selon qui la
 * joue.
 *
 * L'ordre compte : chaque forme recouvre la précédente, et les marques
 * (`Block of Gold`, `Finish Block`) passent en dernier, sinon elles seraient
 * enterrées.
 */

import { GEN } from "../config.js";
import {
  cellAt,
  discCells,
  mixSeeds,
  pathCells,
  pathHalfWidthOf,
  pathLabel,
  pathMode,
  pathStyle,
  reliefShape,
  routeCells,
  routeForHole,
  routePoints,
} from "../core/gen.js";

/**
 * La hauteur à couvrir au-dessus du point de référence d'une marque, en blocs :
 * `paint.js` cherche le sol en descendant de `centreY + span`. Sans ça, une
 * colonne plus haute que la moyenne de trois blocs serait peinte dans le sol.
 *
 * @param {object|number} [course] une map, ou directement sa taille
 */
export function spanFor(course) {
  const size = typeof course === "number" ? course : Number(course && course.size) || Number(GEN.size) || 128;
  return reliefShape(size).amplitude + 2;
}

/* Pose la portée de lecture sur chaque opération d'une marque. */
function spread(list, span) {
  const value = Math.max(1, Math.round(Number(span) || reliefShape(GEN.size).amplitude + 2));
  for (let i = 0; i < list.length; i++) list[i].span = value;
  return list;
}

/**
 * La bande qui relie le départ au green. Toujours calculée (départ, trou) dans
 * cet ordre : marquer le trou avant le départ donne exactement le même chemin.
 *
 * La bande naît SUR le départ : sans le filtre de la première colonne, elle
 * repeindrait le bloc d'or en herbe de chemin et la marque disparaîtrait.
 */
export function linkOperations(from, to, courseSeed, mode, options) {
  if (!from || !to) return [];
  const generated = !!(options && options.generated);
  const halfWidth = pathMode(mode) ? pathHalfWidthOf(pathMode(mode).width) : Math.max(1, Math.round(Number(GEN.pads.pathHalfWidth) || 4));
  const seed = mixSeeds(courseSeed, from[0], from[2], to[0], to[2], 23);
  const chosen = pathMode(mode);
  let cells = [];
  if (generated) {
    /* Une map entièrement générée a de VRAIES routes : une spirale qui fait le
     * tour du green (voir `sectorRoute`), large de `GEN.course.halfWidth` blocs
     * de chaque côté.
     *
     * Le tracé vient du PLAN quand il est là : c'est lui, et lui seul, qui
     * garantit qu'aucune route de la map n'en croise une autre
     * (`routesForCourse`). Sans plan (ou pour un trou marqué à la main), on
     * retombe sur le tracé d'autrefois, tiré du seed. */
    const plan = options && options.plan;
    const planned = routeForHole(plan, options && options.holes, from, to);
    const points =
      planned ||
      routePoints([from[0], from[2]], [to[0], to[2]], mixSeeds(seed, 41, 7, 3, 5), { plan: plan });
    cells = routeCells(points, Math.max(halfWidth, Math.round(Number(GEN.course && GEN.course.halfWidth) || halfWidth)));
  } else {
    const trimEnd = Math.max(1, Math.round(Number(GEN.pads.greenRadius) || 6) + 1);
    cells = pathCells([from[0], from[2]], [to[0], to[2]], {
      seed,
      trimEnd,
      /* Un mode impose sa forme ET sa largeur ; sans mode, l'allure vient du
       * seed et la largeur de la config (comportement historique). */
      mode: chosen ? chosen.id : "",
      halfWidth: chosen ? pathHalfWidthOf(chosen.width) : GEN.pads.pathHalfWidth,
    });
  }
  if (!cells.length) return [];
  const startX = Math.floor(from[0]);
  const startZ = Math.floor(from[2]);
  const kept = cells.filter(function (cell) {
    return !(cell[0] === startX && cell[1] === startZ);
  });
  if (!kept.length) return [];
  return spread(
    [
      {
        kind: "cells",
        cells: kept,
        block: GEN.blocks.fairway,
        centreY: Math.round((from[1] + to[1]) / 2),
        style: chosen ? chosen.id : pathStyle(seed),
      },
    ],
    options && options.span,
  );
}

/** Un disque organique d'herbe (ou de green) autour d'une colonne. */
function disc(position, radius, wobble, block, seed, salt) {
  return {
    kind: "disc",
    x: position[0],
    z: position[2],
    radius: radius,
    wobble: wobble,
    seed: mixSeeds(seed, position[0], position[2], radius, salt),
    block: block,
    centreY: position[1],
  };
}

/** Le tablier du départ : de l'herbe normale, forme organique. */
export function teePad(seed, tee, options) {
  if (!tee) return [];
  return spread([disc(tee, GEN.pads.teeRadius, GEN.pads.teeWobble, GEN.blocks.fairway, seed, 11)], options && options.span);
}

/** L'anneau d'herbe du trou, puis le green (l'herbe de jungle) dedans. */
export function finishPads(seed, hole, options) {
  if (!hole) return [];
  return spread(
    [
      disc(hole, GEN.pads.finishRadius, GEN.pads.finishWobble, GEN.blocks.fairway, seed, 31),
      disc(hole, GEN.pads.greenRadius, GEN.pads.greenWobble, GEN.blocks.green, seed, 37),
    ],
    options && options.span,
  );
}

/** Combien de cases d'un disque tombent sur la terre ferme (pas dans l'eau). */
function dryCells(plan, cells) {
  if (!plan) return cells.length;
  let dry = 0;
  for (let i = 0; i < cells.length; i++) {
    if (cellAt(plan, cells[i][0], cells[i][1]).kind !== "water") dry++;
  }
  return dry;
}

/* Combien d'angles un bunker essaie avant de renoncer, et la part de sable sec
 * qu'il lui faut (85 %) pour être posé. */
const BUNKER_ANGLES = 8;
const BUNKER_DRY = 0.85;

/**
 * Les bunkers autour du green : `count` disques de sable posés à `ring` blocs
 * du trou, donc sur le bord du green et de son anneau. Le sable est posé **au
 * ras de l'herbe**, à la hauteur lue dans le plan et non sur place (voir
 * `paint.js`) : pas un bloc de vide, pas une poche d'air, et pas de case
 * creusée deux fois — c'est ce qui laissait un trou entre le sable et l'herbe.
 *
 * Avec le plan, le sable ne tombe pas dans l'eau : chaque bunker essaie plusieurs
 * angles autour du trou et garde le plus sec — un demi-bunker noyé au bord d'un
 * lac ne ressemble à rien. Sans plan (trou marqué à la main), il reste où le
 * seed le met.
 *
 * Le tirage vient du seed du trou : mêmes bunkers à chaque reconstruction.
 */
export function bunkerOperations(seed, hole, options) {
  if (!hole) return [];
  const settings = GEN.bunkers || {};
  const range = Array.isArray(settings.count) ? settings.count : [2, 4];
  const low = Math.max(0, Math.round(Number(range[0]) || 2));
  const high = Math.max(low, Math.round(Number(range[1]) || low));
  const count = low + Math.floor(mixSeeds(seed, hole[0], hole[2], 0, 91) % (high - low + 1));
  const radiusRange = Array.isArray(settings.radius) ? settings.radius : [2, 4];
  const smallRadius = Math.max(1, Math.round(Number(radiusRange[0]) || 2));
  const bigRadius = Math.max(smallRadius, Math.round(Number(radiusRange[1]) || smallRadius));
  const ring = Math.max(2, Math.round(Number(settings.ring) || 10));
  const wobble = Number(settings.wobble === undefined ? 0.3 : settings.wobble);
  const base = mixSeeds(seed, hole[0], hole[2], 1, 93) % 628 / 100;
  const plan = (options && options.plan) || null;
  /* Un bunker au bord de l'eau : la berge descend de deux ou trois blocs sous
   * le sable, et le bunker pend au-dessus du vide. On refuse le disque entier
   * dès qu'une de ses cases touche l'eau ou la plage, et on essaie l'angle
   * suivant — quitte à ce que ce trou n'ait pas de bunker de ce côté. */
  const nearWater = function (cells) {
    if (!plan) return false;
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i];
      for (let k = 0; k < 4; k++) {
        const x = cell[0] + (k === 0 ? 1 : k === 1 ? -1 : 0);
        const z = cell[1] + (k === 2 ? 1 : k === 3 ? -1 : 0);
        const here = cellAt(plan, x, z);
        if (here.water || here.kind === "shore") return true;
      }
    }
    return false;
  };
  const ops = [];
  for (let i = 0; i < count; i++) {
    const radius = smallRadius + Math.floor(((mixSeeds(seed, i, 13, 17, 101) % 100) / 100) * (bigRadius - smallRadius + 1));
    const distance = ring + (mixSeeds(seed, i, 7, 11, 99) % 3);
    let best = null;
    for (let attempt = 0; attempt < BUNKER_ANGLES; attempt++) {
      /* Le premier angle vient du seed ; les suivants font le tour du green, un
       * peu décalés, pour trouver un coin sec. */
      const angle =
        base +
        (i * Math.PI * 2) / count +
        ((mixSeeds(seed, i, 3, 5, 97) % 60) - 30) / 100 +
        (attempt * Math.PI * 2) / BUNKER_ANGLES;
      const x = Math.round(hole[0] + Math.cos(angle) * distance);
      const z = Math.round(hole[2] + Math.sin(angle) * distance);
      /* Le sable ne descend jamais dans l'eau : une case de lac a la hauteur de
       * son lit, et le bunker se creuserait de trois blocs au bord. On garde les
       * cases de terre ferme — le disque est rogné au bord du lac, c'est tout. */
      const raw = discCells(x, z, radius, wobble, mixSeeds(seed, x, z, i, 103)).filter(function (cell) {
        if (!plan) return true;
        const here = cellAt(plan, cell[0], cell[1]);
        return !here.water && here.kind !== "shore";
      });
      /* La hauteur du sable est lue dans le plan, case par case : `paint` pose
       * le sable exactement à cette hauteur, au ras du sol, et ne relit jamais
       * la surface du moment. Sans ça, la case creusée juste avant abaissait la
       * surface de sa voisine, qui se creusait à son tour : deux crans, un trou
       * d'air entre le sable et l'herbe. */
      const cells = plan ? raw.map((cell) => [cell[0], cell[1], cellAt(plan, cell[0], cell[1]).y]) : raw;
      if (!cells.length) continue;
      if (nearWater(cells)) continue;
      const dry = dryCells(plan, cells);
      if (!best || dry > best.dry) best = { cells: cells, dry: dry };
      if (dry >= cells.length * BUNKER_DRY) break;
    }
    /* Noyé aux deux tiers : ce trou n'a pas de bunker de ce côté, il n'en aura
     * pas du tout — un ou deux, jamais une flaque de sable. */
    if (!best || best.dry < best.cells.length * BUNKER_DRY) continue;
    ops.push({
      kind: "bunker",
      cells: best.cells,
      block: GEN.blocks.sand,
      centreY: hole[1],
    });
  }
  return spread(ops, options && options.span);
}

/**
 * Une marque (un bloc seul) à poser après la peinture. `null` quand la position
 * n'est pas connue : `filter(Boolean)` s'en débarrasse.
 *
 * @param {number[]|null} position `[x, y, z]`
 * @param {string} block
 */
export function markerOf(position, block) {
  if (!position) return null;
  return {
    kind: "marker",
    x: Math.floor(position[0]),
    y: Math.floor(position[1]),
    z: Math.floor(position[2]),
    block: block,
  };
}

/** Le nom du tracé, pour le chat : « Large Whirl », « curved », … */
export function styleName(style) {
  return pathLabel(style);
}

/** Un mode choisi donne un « parkour » ; une allure du seed, un « path ». */
export function styleKind(style) {
  return pathMode(style) ? "parkour" : "path";
}

/**
 * Toutes les opérations d'un trou déjà enregistré, dans l'ordre où le joueur
 * les aurait posées : tablier du départ, chemin, anneau et green, puis les deux
 * marques.
 *
 * @param {number} seed seed de la map
 * @param {number[]} tee
 * @param {number[]} hole
 * @param {string} [mode] identifiant d'un `PATH_MODES` (voir `course.mode`)
 * @returns {Array<object>}
 */
export function holeOperations(seed, tee, hole, mode, options) {
  const span = (options && options.span) || spanFor(options && options.size);
  /* `holes` part avec le plan : c'est lui qui permet à `linkOperations` de
   * retrouver la route que le plan a choisie (`routeForHole`). Sans lui, la
   * peinture retombait sur un tracé tiré du seed — joli, mais libre de couper
   * la route voisine, et c'est exactement ce qu'on voyait sur les maps. */
  const settings = {
    span: span,
    generated: !!(options && options.generated),
    plan: options && options.plan,
    holes: options && options.holes,
  };
  const ops = [];
  const add = function (list) {
    for (let i = 0; i < list.length; i++) if (list[i]) ops.push(list[i]);
  };
  add(teePad(seed, tee, settings));
  add(linkOperations(tee, hole, seed, mode, settings));
  add(finishPads(seed, hole, settings));
  /* Les bunkers passent APRÈS l'herbe du green : ils la mordent, sinon ils
   * seraient repeints. */
  add(bunkerOperations(seed, hole, settings));
  add([markerOf(tee, GEN.blocks.tee), markerOf(hole, GEN.blocks.finish)]);
  return ops;
}

/**
 * Les colonnes qu'une map a tondues : tablier du départ, chemin, anneau du
 * green — tout ce qui est peint en `GEN.blocks.fairway`.
 *
 * Depuis que le rough n'a plus de terre, le rough et le fairway sont **le même
 * bloc** : une colonne tondue ne se reconnaît plus à son bloc. C'est cette
 * liste — et elle seule — qui le dit. La forêt s'en sert (`forest.refresh`) :
 * pas d'arbre au milieu du fairway, et celui qui s'y trouvait est débité.
 *
 * @param {object} course la map (ses trous, son mode, sa taille)
 * @param {number} seed son seed
 * @param {object} [plan] le plan de sa zone, s'il est déjà calculé
 * @returns {Set<string>} des clés « x:z »
 */
export function mowedColumns(course, seed, plan) {
  const cells = new Set();
  const holes = Array.isArray(course && course.holes) ? course.holes : [];
  for (let i = 0; i < holes.length; i++) {
    const hole = holes[i];
    if (!hole || !Array.isArray(hole.tee) || !Array.isArray(hole.hole)) continue;
    const ops = holeOperations(seed, hole.tee, hole.hole, course.mode, {
      size: course.size,
      generated: course.kind === "generated",
      plan: plan,
      holes: holes,
    });
    for (let j = 0; j < ops.length; j++) {
      const op = ops[j];
      if (!op || op.kind !== "cells" || op.block !== GEN.blocks.fairway) continue;
      for (let k = 0; k < op.cells.length; k++) cells.add(op.cells[k][0] + ":" + op.cells[k][1]);
    }
  }
  return cells;
}
