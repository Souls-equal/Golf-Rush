/* Mémoire du monde : réglages, maps et records.
 *
 * Trois choses survivent à un redémarrage, et à elles trois elles expliquent
 * pourquoi ce module existe :
 *   - les RÉGLAGES ajustés en jeu (`/gr set`), dans la base du lobby, pour
 *     pouvoir régler un tir sans recoller le World Code ;
 *   - les MAPS construites en jeu (`/gr new`, `/gr tee`, `/gr add`), pour la
 *     même raison : on bâtit en marchant, pas en éditant du JSON ;
 *   - les RECORDS personnels, dans la base du joueur.
 *
 * Tout est lu avec un `try` : une valeur absente ou corrompue ne doit jamais
 * empêcher le monde de démarrer — au pire on repart des valeurs de config.js.
 */

import { DEFAULTS, COURSES } from "../config.js";

const TUNING_KEY = "golfrush.tuning.v1";
const COURSES_KEY = "golfrush.courses.v1";
const PB_PREFIX = "golfrush.pb.v1.";

let tuning = Object.assign({}, DEFAULTS);
let courses = cloneCourses(COURSES);
let loaded = false;
let results = [];

/* Index des blocs de départ (premier trou de chaque map) → map. Reconstruit
 * à chaque changement de map : `onBlockStandStart` est un callback très
 * fréquent, il doit répondre par une simple recherche dans une Map. */
let teeIndex = null;

function teeKey(x, y, z) {
  return Math.floor(x) + "," + Math.floor(y) + "," + Math.floor(z);
}

function cloneCourses(list) {
  const out = [];
  if (!Array.isArray(list)) return out;
  for (let i = 0; i < list.length; i++) {
    const course = list[i];
    if (!course || !course.id) continue;
    const entry = {
      id: String(course.id),
      name: String(course.name || course.id),
      holes: Array.isArray(course.holes)
        ? course.holes.map(function (hole) {
            return {
              tee: hole && Array.isArray(hole.tee) ? hole.tee.slice(0, 3) : null,
              hole: hole && Array.isArray(hole.hole) ? hole.hole.slice(0, 3) : null,
              par: Math.max(1, Math.round(Number(hole && hole.par) || 3)),
            };
          })
        : [],
    };
    /* Le seed et la taille d'une zone générée : ce sont eux qui refont le
     * terrain à l'identique. On les garde, sinon la map perd son origine au
     * premier rechargement (et les marques changeraient de forme). */
    if (Number.isFinite(Number(course.seed)) && Number(course.seed) >= 1) entry.seed = Math.round(Number(course.seed));
    if (Number.isFinite(Number(course.size)) && Number(course.size) >= 1) entry.size = Math.round(Number(course.size));
    out.push(entry);
  }
  return out;
}

function readLobbyJson(key) {
  try {
    const raw = api.getLobbyDbValue(key);
    if (!raw) return null;
    if (typeof raw === "object") return raw;
    return JSON.parse(String(raw));
  } catch (_) {
    return null;
  }
}

function writeLobbyJson(key, value) {
  try {
    api.setLobbyDbValue(key, JSON.stringify(value));
    return true;
  } catch (_) {
    return false;
  }
}

/** Charge réglages et maps depuis la base. Appelé une fois, au premier tick. */
export function load() {
  if (loaded) return;
  loaded = true;

  const savedTuning = readLobbyJson(TUNING_KEY);
  if (savedTuning && typeof savedTuning === "object") {
    for (const key in DEFAULTS) {
      const value = savedTuning[key];
      if (typeof value !== typeof DEFAULTS[key]) continue;
      if (typeof value === "number" && !Number.isFinite(value)) continue;
      tuning[key] = value;
    }
  }

  const savedCourses = readLobbyJson(COURSES_KEY);
  if (Array.isArray(savedCourses) && savedCourses.length) {
    const parsed = cloneCourses(savedCourses);
    if (parsed.length) courses = parsed;
  }
}

export function isLoaded() {
  return loaded;
}

/**
 * Le propriétaire du monde. `api.ownerDbId` vaut null dans un monde local :
 * dans ce cas tout le monde est propriétaire, sinon les commandes de réglage
 * seraient inutilisables chez soi.
 */
export function isOwner(playerId) {
  try {
    const owner = api.ownerDbId;
    if (!owner) return true;
    return api.getPlayerDbId(playerId) === owner;
  } catch (_) {
    return true;
  }
}

/** Relit la base du lobby (après une modification faite ailleurs). */
export function reload() {
  loaded = false;
  tuning = Object.assign({}, DEFAULTS);
  courses = cloneCourses(COURSES);
  teeIndex = null;
  load();
}

/* ------------------------------------------------------------------ *
 * Réglages
 * ------------------------------------------------------------------ */

export function settings() {
  return tuning;
}

export function defaultSettings() {
  return DEFAULTS;
}

export function settingKeys() {
  return Object.keys(DEFAULTS);
}

/** Change un réglage. Renvoie false si la clé ou la valeur est invalide. */
export function setSetting(key, value) {
  if (!Object.prototype.hasOwnProperty.call(DEFAULTS, key)) return false;
  const expected = typeof DEFAULTS[key];
  if (expected === "number") {
    const number = Number(value);
    if (!Number.isFinite(number)) return false;
    tuning[key] = number;
    return true;
  }
  if (expected === "boolean") {
    const text = String(value).toLowerCase();
    if (!/^(true|false|1|0|yes|no|on|off)$/.test(text)) return false;
    tuning[key] = /^(true|1|yes|on)$/.test(text);
    return true;
  }
  tuning[key] = String(value);
  return true;
}

/** Écrit les réglages courants dans la base du lobby. */
export function saveSettings() {
  const flat = {};
  for (const key in DEFAULTS) flat[key] = tuning[key];
  return writeLobbyJson(TUNING_KEY, flat);
}

/** Revient aux valeurs de `config.js`. */
export function resetSettings() {
  tuning = Object.assign({}, DEFAULTS);
  saveSettings();
}

/* ------------------------------------------------------------------ *
 * Maps
 * ------------------------------------------------------------------ */

export function allCourses() {
  return courses;
}

export function findCourse(id) {
  if (!id) return null;
  const wanted = String(id).toLowerCase();
  for (let i = 0; i < courses.length; i++) {
    if (courses[i].id.toLowerCase() === wanted) return courses[i];
  }
  return null;
}

export function firstCourse() {
  for (let i = 0; i < courses.length; i++) {
    if (courses[i].holes.length) return courses[i];
  }
  return courses[0] || null;
}

/**
 * Ajoute une map. `extra` porte le seed et la taille d'une zone générée : c'est
 * tout ce qu'il faut pour reconstruire son terrain (`planForSeed`).
 */
export function addCourse(id, name, extra) {
  if (!id || findCourse(id)) return null;
  const course = { id: String(id), name: String(name || id), holes: [] };
  if (extra && typeof extra === "object") {
    if (Number.isFinite(Number(extra.seed)) && Number(extra.seed) >= 1) course.seed = Math.round(Number(extra.seed));
    if (Number.isFinite(Number(extra.size)) && Number(extra.size) >= 1) course.size = Math.round(Number(extra.size));
  }
  courses.push(course);
  saveCourses();
  return course;
}

export function removeCourse(id) {
  const course = findCourse(id);
  if (!course) return false;
  courses = courses.filter(function (item) {
    return item !== course;
  });
  saveCourses();
  return true;
}

export function addHole(course, tee, hole, par) {
  if (!course) return null;
  const record = {
    tee: tee ? tee.slice(0, 3) : null,
    hole: hole ? hole.slice(0, 3) : null,
    par: Math.max(1, Math.round(Number(par) || 3)),
  };
  course.holes.push(record);
  saveCourses();
  return record;
}

export function removeHole(course, index) {
  if (!course || !Array.isArray(course.holes)) return false;
  if (index < 0 || index >= course.holes.length) return false;
  course.holes.splice(index, 1);
  saveCourses();
  return true;
}

export function saveCourses() {
  teeIndex = null;
  return writeLobbyJson(COURSES_KEY, courses);
}

/**
 * La map à jouer après celle-ci : la suivante dans la liste, en boucle.
 * Renvoie la même map s'il n'y en a qu'une (on rejoue), null s'il n'y a
 * aucune map jouable. Sert à la flèche de fin de parcours.
 */
export function nextCourseAfter(courseId) {
  const playable = courses.filter(function (course) {
    return course && Array.isArray(course.holes) && course.holes.length > 0;
  });
  if (!playable.length) return null;
  for (let i = 0; i < playable.length; i++) {
    if (playable[i].id === courseId) return playable[(i + 1) % playable.length];
  }
  return playable[0];
}

/**
 * La map dont le premier départ est ce bloc, ou null.
 * C'est ce qui permet de lancer une partie en montant sur la plaque de départ,
 * sans commande.
 */
export function courseStartingAt(x, y, z) {
  if (!teeIndex) {
    teeIndex = new Map();
    for (let i = 0; i < courses.length; i++) {
      const first = courses[i].holes[0];
      if (!first || !Array.isArray(first.tee)) continue;
      teeIndex.set(teeKey(first.tee[0], first.tee[1], first.tee[2]), courses[i]);
    }
  }
  return teeIndex.get(teeKey(x, y, z)) || null;
}

/** Table des maps au format du fichier de config, pour `/gr dump`. */
export function coursesAsCode() {
  const lines = ["export const COURSES = ["];
  for (let i = 0; i < courses.length; i++) {
    const course = courses[i];
    lines.push("  {");
    lines.push('    id: ' + JSON.stringify(course.id) + ",");
    lines.push('    name: ' + JSON.stringify(course.name) + ",");
    if (course.seed) {
      lines.push("    /* The terrain, rebuilt from this seed alone (same seed = same hills). */");
      lines.push("    seed: " + course.seed + ",");
    }
    if (course.size) lines.push("    size: " + course.size + ",");
    lines.push("    holes: [");
    for (let j = 0; j < course.holes.length; j++) {
      const hole = course.holes[j];
      const tee = hole.tee ? "[" + hole.tee.join(", ") + "]" : "null";
      const target = hole.hole ? "[" + hole.hole.join(", ") + "]" : "null";
      lines.push("      { tee: " + tee + ", hole: " + target + ", par: " + hole.par + " },");
    }
    lines.push("    ],");
    lines.push("  },");
  }
  lines.push("];");
  return lines.join("\n");
}

/* ------------------------------------------------------------------ *
 * Records personnels
 * ------------------------------------------------------------------ */

function pbKey(courseId) {
  return PB_PREFIX + courseId;
}

/**
 * @returns {{timeMs:number, strokes:number, name:string}|null}
 */
export function personalBest(playerId, courseId) {
  let raw = null;
  try {
    raw = api.getPlayerDbValue(playerId, pbKey(courseId));
  } catch (_) {
    return null;
  }
  if (!raw) return null;
  const parts = String(raw).split("|");
  const timeMs = Number(parts[0]);
  const strokes = Number(parts[1]);
  if (!Number.isFinite(timeMs) || !Number.isFinite(strokes)) return null;
  return { timeMs, strokes, name: parts[2] || "" };
}

/**
 * Enregistre un résultat s'il bat le record. Le temps prime (c'est une
 * course), les coups départagent.
 * @returns {{improved:boolean, best:object|null}}
 */
export function recordPersonalBest(playerId, courseId, name, timeMs, strokes) {
  const previous = personalBest(playerId, courseId);
  const better =
    !previous ||
    timeMs < previous.timeMs ||
    (timeMs === previous.timeMs && strokes < previous.strokes);
  if (!better) return { improved: false, best: previous };
  const entry = { timeMs: Math.round(timeMs), strokes: Math.round(strokes), name: String(name || "") };
  try {
    api.setPlayerDbValue(playerId, pbKey(courseId), entry.timeMs + "|" + entry.strokes + "|" + entry.name);
  } catch (_) {
    return { improved: false, best: previous };
  }
  return { improved: true, best: entry };
}

/* ------------------------------------------------------------------ *
 * Classement de la session (en mémoire : un redémarrage le vide)
 * ------------------------------------------------------------------ */

export function addResult(entry) {
  results.push(entry);
  return entry;
}

export function resultsFor(courseId) {
  if (!courseId) return results.slice();
  return results.filter(function (entry) {
    return entry.courseId === courseId;
  });
}

export function clearResults() {
  results = [];
}
