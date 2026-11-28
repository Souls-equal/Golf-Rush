/* Petites fonctions numériques partagées. Aucune ne touche à `api` : elles
 * sont testées par `npm test` sans monde Bloxd. */

export function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

export function length3(v) {
  return Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
}

/** Norme d'un vecteur ; renvoie `[0,0,1]` pour un vecteur nul (visée par défaut). */
export function normalize3(v) {
  const len = length3(v);
  if (!(len > 0.0001)) return [0, 0, 1];
  return [v[0] / len, v[1] / len, v[2] / len];
}

/** Norme horizontale d'un vecteur 2D `[x, z]`. */
export function lengthXZ(v) {
  return Math.sqrt(v[0] * v[0] + v[1] * v[1]);
}

/** Direction horizontale unitaire `[x, z]`, ou `null` si elle est indéfinie. */
export function normalizeXZ(v) {
  const len = lengthXZ(v);
  if (!(len > 0.0001)) return null;
  return [v[0] / len, v[1] / len];
}

export function distance3(a, b) {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

export function distanceXZ(a, b) {
  const dx = a[0] - b[0];
  const dz = a[2] - b[2];
  return Math.sqrt(dx * dx + dz * dz);
}

/** Arrondi à `digits` décimales, pour l'affichage. */
export function round(value, digits) {
  const factor = Math.pow(10, digits || 0);
  return Math.round(value * factor) / factor;
}

/** `123456` → `"2:03"`. Utilisé pour le chrono de la partie. */
export function formatDuration(ms) {
  const total = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return minutes + ":" + (seconds < 10 ? "0" : "") + seconds;
}

/** Écart au par : `-2`, `E`, `+3`. */
export function formatToPar(toPar) {
  if (!Number.isFinite(toPar) || toPar === 0) return "E";
  return toPar > 0 ? "+" + toPar : String(toPar);
}
