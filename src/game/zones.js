/* Ce qui existe déjà dans CE monde.
 *
 * Le terrain d'une zone ne dépend que de son seed, et ses tabliers que de son
 * seed et de ses marques. Une map jouée sur un monde neuf — un serveur qui
 * vient de redémarrer, ou un autre serveur que celui de sa création — n'a donc
 * aucun bloc, mais elle a tout ce qu'il faut pour les refaire : seed, taille,
 * trous. Ce module retient, pour la durée du monde, ce qui a déjà été construit :
 *
 *   - `ground`  : les seeds dont le sol existe (généré à l'instant, ou retrouvé
 *     parce qu'une autre map du même seed l'a déjà posé) ;
 *   - `dressed` : les maps dont les tabliers, le chemin et les marques sont
 *     posés (peints en marquant, ou reconstruits).
 *
 * Les deux tables sont vides au démarrage : la première fois que quelqu'un joue
 * une map inconnue, elle se reconstruit (`src/game/rebuild.js`), et une fois
 * pour toutes — pas à chaque partie.
 */

const ground = {};
const dressed = {};

export function markGround(seed) {
  const key = Number(seed);
  if (key >= 1) ground[key] = true;
}

export function hasGround(seed) {
  return !!ground[Number(seed)];
}

export function markDressed(courseId) {
  if (courseId) dressed[String(courseId)] = true;
}

export function isDressed(courseId) {
  return !!courseId && !!dressed[String(courseId)];
}

/** Remise à zéro (tests, ou `/gr reload`). */
export function reset() {
  for (const key in ground) delete ground[key];
  for (const key in dressed) delete dressed[key];
}

export function counts() {
  return { ground: Object.keys(ground).length, dressed: Object.keys(dressed).length };
}
