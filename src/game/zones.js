/* Ce qui existe déjà dans CE monde.
 *
 * Le terrain d'une zone ne dépend que de son seed, et ses tabliers que de son
 * seed et de ses marques. Une map jouée sur un monde neuf — un serveur qui
 * vient de redémarrer, ou un autre serveur que celui de sa création — n'a donc
 * aucun bloc, mais elle a tout ce qu'il faut pour les refaire : seed, taille,
 * trous, et l'endroit où le lobby l'a posée (`store.courseSpot`).
 *
 * Ce module retient, pour la durée du monde, ce qui a déjà été construit :
 *
 *   - `ground`  : les EMPLACEMENTS dont le sol existe (un emplacement, pas un
 *     seed : la même map posée dans deux lobbies est deux terrains) ;
 *   - `dressed` : les maps dont les tabliers, le chemin et les marques sont
 *     posés à cet emplacement (peints en marquant, ou reconstruits).
 *
 * Les deux tables sont vides au démarrage : la première fois que quelqu'un joue
 * une map inconnue, elle se reconstruit (`src/game/rebuild.js`), et une fois
 * pour toutes — pas à chaque partie. Le sol, lui, survit au redémarrage : il est
 * dans le monde, et `groundAt` va le voir sur place plutôt que de le refaire.
 */

import { cellAt, planForSeed } from "../core/gen.js";
import * as chunks from "./chunks.js";

const ground = {};
const dressed = {};
/* Les maps dont le PARCOURS se calcule encore (le bouton Play, qui étale ses
 * tracés sur plusieurs ticks pour ne pas dépasser le budget du moteur). Le sol
 * se construit pendant ce temps ; l'herbe, elle, attend que les trous
 * existent — sans ça, elle se peindrait sur une map sans parcours. */
const pendingLayout = {};

function spotKey(spot) {
  if (!Array.isArray(spot) || spot.length < 3) return "";
  return Math.round(spot[0]) + "," + Math.round(spot[1]) + "," + Math.round(spot[2]);
}

/* Une map habillée se reconnaît par son identifiant ET son emplacement : la
 * même map reconstruite ailleurs doit être re-peinte là-bas. */
function dressKey(course) {
  if (!course || !course.id) return "";
  return String(course.id) + "@" + spotKey(course.spot);
}

/** Le tracé de cette map est en cours de calcul : l'herbe doit attendre. */
export function markPendingLayout(course) {
  const key = dressKey(course);
  if (key) pendingLayout[key] = true;
}

export function clearPendingLayout(course) {
  const key = dressKey(course);
  if (key) delete pendingLayout[key];
}

export function hasPendingLayout(course) {
  const key = dressKey(course);
  return !!key && !!pendingLayout[key];
}

export function markGround(spot) {
  const key = spotKey(spot);
  if (key) ground[key] = true;
}

export function hasGround(spot) {
  const key = spotKey(spot);
  return !!key && !!ground[key];
}

export function markDressed(course) {
  const key = dressKey(course);
  if (key) dressed[key] = true;
}

export function isDressed(course) {
  const key = dressKey(course);
  return !!key && !!dressed[key];
}

/**
 * Le sol d'une zone est-il déjà dans le monde ? On lit les blocs plutôt que de
 * croire la mémoire du monde : le lobby peut avoir redémarré, ses collines sont
 * toujours là, et il ne faut pas les refaire.
 *
 * On sonde cinq colonnes (le centre et les quatre coins) à la hauteur que le
 * plan prévoit — le relief, ou le lit d'un lac. Un bloc solide sous au moins
 * trois d'entre elles = le terrain est là.
 *
 * @param {number} seed
 * @param {number[]} spot l'emplacement enregistré par le lobby
 * @param {number} size
 * @returns {"yes"|"no"|"unknown"} « unknown » = le chunk n'est pas encore
 *   chargé (on vient de le demander), il faut repasser
 */
export function groundAt(seed, spot, size) {
  if (!Array.isArray(spot) || spot.length < 3) return "no";
  const plan = planForSeed(seed, size, spot);
  const samples = [
    [plan.centre[0], plan.centre[2]],
    [plan.minX + 2, plan.minZ + 2],
    [plan.maxX - 2, plan.maxZ - 2],
    [plan.minX + 2, plan.maxZ - 2],
    [plan.maxX - 2, plan.minZ + 2],
  ];
  let solid = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i][0];
    const z = samples[i][1];
    /* Le bloc de surface de la COLONNE (le lit sableux d'un lac, pas la hauteur
     * du relief : au-dessus de l'eau il n'y a rien). */
    const y = cellAt(plan, x, z).y;
    if (!chunks.isLoaded(x, y, z)) {
      chunks.touch(x, y, z);
      return "unknown";
    }
    let block = null;
    try {
      block = api.getBlock(x, y, z);
    } catch (_) {
      return "unknown";
    }
    if (block === "Unloaded") {
      chunks.touch(x, y, z);
      return "unknown";
    }
    if (block && block !== "Air") solid++;
  }
  return solid >= 3 ? "yes" : "no";
}

/** Remise à zéro (tests, ou `/gr reload`). */
export function reset() {
  for (const key in ground) delete ground[key];
  for (const key in dressed) delete dressed[key];
}

export function counts() {
  return { ground: Object.keys(ground).length, dressed: Object.keys(dressed).length };
}
