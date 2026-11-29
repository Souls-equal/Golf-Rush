/* La partie d'un joueur : trous, coups, chrono, classement.
 *
 * Module pur : un objet `round` est une simple valeur, sans balle ni mob. Le
 * jeu (src/game/session.js) s'en sert comme d'un carnet de score, et les tests
 * le font avancer sans monde Bloxd.
 *
 * Convention : `round.strokes` contient les trous TERMINÉS, `round.current`
 * les coups du trou en cours. Le total affiché est donc toujours la somme des
 * deux — un trou fini ne peut pas être compté deux fois.
 */

/** Nouvelle partie sur un parcours, à partir du trou `startHoleIndex`. */
export function createRound(courseId, nowMs, startHoleIndex) {
  const start = Math.max(0, Math.round(Number(startHoleIndex) || 0));
  return {
    courseId,
    holeIndex: start,
    current: 0,
    strokes: [],
    penalties: 0,
    startedMs: Number(nowMs) || 0,
    holeStartedMs: Number(nowMs) || 0,
    /* Index du dernier trou clôturé : c'est ce qui empêche un second
     * `completeHole` sur le même trou de créer un trou fantôme. */
    closed: -1,
    done: false,
  };
}

export function holeCount(course) {
  return course && Array.isArray(course.holes) ? course.holes.length : 0;
}

export function holeAt(course, index) {
  if (!course || !Array.isArray(course.holes)) return null;
  return course.holes[index] || null;
}

export function currentHole(round, course) {
  return holeAt(course, round ? round.holeIndex : 0);
}

/** Ajoute `count` coups au trou en cours. Renvoie le total du trou. */
export function addStroke(round, count) {
  const amount = Math.max(1, Math.round(Number(count) || 1));
  round.current += amount;
  return round.current;
}

/** Ajoute une pénalité (eau, lave, balle perdue) et compte le coup. */
export function addPenalty(round) {
  round.penalties++;
  return addStroke(round, 1);
}

/**
 * Clore le trou courant. Renvoie le résultat du trou, ou `null` si le trou
 * était déjà clôturé (double appel impossible à provoquer depuis le jeu :
 * l'état de session passe à `sinking` avant).
 */
export function completeHole(round, par) {
  if (round.done || round.closed === round.holeIndex) return null;
  const strokes = Math.max(1, round.current);
  const holePar = Math.max(0, Math.round(Number(par) || 0));
  const result = {
    holeIndex: round.holeIndex,
    strokes,
    par: holePar,
    diff: holePar > 0 ? strokes - holePar : 0,
  };
  round.strokes.push(result);
  round.current = 0;
  round.closed = round.holeIndex;
  return result;
}

/**
 * Passer au trou suivant. Renvoie false quand le parcours est terminé — le
 * joueur a alors fini, et c'est `totals` qui parle.
 */
export function advanceHole(round, course) {
  if (round.done) return false;
  if (round.holeIndex + 1 >= holeCount(course)) {
    round.done = true;
    return false;
  }
  round.holeIndex++;
  round.current = 0;
  return true;
}

/** Total des coups : trous terminés + trou en cours. */
export function totalStrokes(round) {
  let total = round.current;
  for (let i = 0; i < round.strokes.length; i++) total += round.strokes[i].strokes;
  return total;
}

/** Par des trous joués (le trou en cours compte dès qu'on y a frappé). */
export function totalPar(round, course) {
  const count = Math.min(holeCount(course), round.holeIndex + 1);
  let par = 0;
  for (let i = 0; i < count; i++) {
    const hole = holeAt(course, i);
    par += hole && Number(hole.par) > 0 ? hole.par : 0;
  }
  return par;
}

/** Score final (ou courant) d'une partie. */
export function totals(round, course, nowMs) {
  const strokes = totalStrokes(round);
  const par = totalPar(round, course);
  const played = round.strokes.length;
  return {
    strokes,
    par,
    toPar: par > 0 ? strokes - par : 0,
    holesPlayed: played,
    holesTotal: holeCount(course),
    timeMs: Math.max(0, (Number(nowMs) || 0) - round.startedMs),
    holeTimeMs: Math.max(0, (Number(nowMs) || 0) - round.holeStartedMs),
    penalties: round.penalties,
    done: round.done,
  };
}

/**
 * Classement : le temps d'abord (c'est une course), les coups ensuite.
 * Renvoie une copie triée, la première place en tête.
 */
export function rank(entries) {
  const list = Array.isArray(entries) ? entries.slice() : [];
  list.sort((a, b) => {
    if (a.timeMs !== b.timeMs) return a.timeMs - b.timeMs;
    if (a.strokes !== b.strokes) return a.strokes - b.strokes;
    return String(a.name || "").localeCompare(String(b.name || ""));
  });
  return list;
}

/**
 * Par estimé d'un trou, à partir de sa longueur horizontale et de la portée
 * d'un coup plein (`shotEstimate`, en blocs).
 *
 * Pur, donc testable : c'est ce qui permet de recalculer les 14 pars sans
 * monde Bloxd, et donc de ne pas dépendre d'un chiffre tapé à la main.
 * Borné 3 → 7 : un par 2 n'existe pas au golf, un par 9 non plus.
 *
 * @param {number} distance blocs
 * @param {number} shotEstimate portée d'un coup plein
 * @returns {number} 3 → 7
 */
export function estimatePar(distance, shotEstimate) {
  const reach = Math.max(10, Number(shotEstimate) || 90);
  const span = Math.max(0, Number(distance) || 0);
  const estimate = 2 + Math.ceil(span / reach);
  return Math.max(3, Math.min(7, estimate));
}
