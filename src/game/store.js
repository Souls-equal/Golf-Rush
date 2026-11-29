/* Mémoire du monde : réglages, maps et records.
 *
 * Trois choses survivent à un redémarrage, et à elles trois elles expliquent
 * pourquoi ce module existe :
 *   - les RÉGLAGES ajustés en jeu (`/gr set`), dans la base du lobby, pour
 *     pouvoir régler un tir sans recoller le World Code ;
 *   - les MAPS construites en jeu (`/gr new`, `/gr tee`, `/gr add`), pour la
 *     même raison : on bâtit en marchant, pas en éditant du JSON. Une map
 *     naît en BROUILLON (invisible dans Play) et devient jouable de tous le
 *     jour où son auteur la publie avec son nom ;
 *   - les RECORDS personnels, dans la base du joueur.
 *
 * Tout est lu avec un `try` : une valeur absente ou corrompue ne doit jamais
 * empêcher le monde de démarrer — au pire on repart des valeurs de config.js.
 */

import { DEFAULTS, COURSES } from "../config.js";

const TUNING_KEY = "golfrush.tuning.v1";
const COURSES_KEY = "golfrush.courses.v1";
const PB_PREFIX = "golfrush.pb.v1.";
/* La sauvegarde PERSONNELLE des maps d'un joueur : elle le suit d'un serveur à
 * l'autre, contrairement à la base du lobby. */
const PLAYER_MAPS_KEY = "golfrush.maps.v1";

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
    /* Un brouillon n'est jouable que par son auteur. Les maps écrites avant
     * cette version n'ont pas le drapeau : elles étaient déjà jouables, elles
     * le restent (voir `isPublished`). */
    if (course.published === false) entry.published = false;
    if (course.owner) entry.owner = String(course.owner);
    /* Le mode du parcours (`PATH_MODES`) : c'est lui qui décide de la forme et
     * de la largeur du chemin, trou après trou. */
    if (course.mode) entry.mode = String(course.mode);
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

/* ------------------------------------------------------------------ *
 * Publiée / brouillon
 * ------------------------------------------------------------------ */

/**
 * Une map appartient-elle à ce joueur ? Toutes les maps d'un joueur portent son
 * `ownerKey` : c'est ce qui sépare le travail de chacun, alors que la table des
 * maps est commune (`golfrush.courses.v1`). Une map **sans auteur** (celles
 * d'avant cette version, et les maps collées dans `config.js`) appartient au
 * propriétaire du monde : lui seul la modifie.
 */
export function owns(course, playerId) {
  if (!course) return false;
  if (!course.owner) return isOwner(playerId);
  return !!playerId && course.owner === ownerKey(playerId);
}

/** La clé d'auteur d'un joueur (l'id de base, stable entre deux sessions). */
export function ownerKey(playerId) {
  if (!playerId) return "";
  try {
    const id = api.getPlayerDbId(playerId);
    return id ? String(id) : "";
  } catch (_) {
    return "";
  }
}

/**
 * Une map est publiée quand tout le monde peut la jouer. Les maps écrites à la
 * main dans `config.js`, et celles d'avant les brouillons, n'ont pas le
 * drapeau : elles sont publiées (sinon un monde existant perdrait ses maps au
 * premier redémarrage).
 */
export function isPublished(course) {
  return !!course && course.published !== false;
}

/**
 * Le joueur peut-il lancer cette map ? Oui si elle est publiée, ou s'il en est
 * l'auteur : on teste son parcours avant de le publier, sinon on le publierait
 * à l'aveugle.
 */
export function canPlay(course, playerId) {
  if (!course) return false;
  if (isPublished(course)) return true;
  if (!playerId) return false;
  const key = ownerKey(playerId);
  return !!key && course.owner === key;
}

/** Les maps jouables par ce joueur (publiées, plus ses propres brouillons). */
export function playableCourses(playerId) {
  const out = [];
  for (let i = 0; i < courses.length; i++) {
    const course = courses[i];
    if (!course.holes || !course.holes.length) continue;
    if (canPlay(course, playerId)) out.push(course);
  }
  return out;
}

/**
 * Publie une map sous un nom : c'est le geste qui la rend jouable par tous.
 * Republiable — publier une map déjà publiée la renomme.
 *
 * @param {object} course
 * @param {string} name déjà nettoyé par l'appelant
 */
export function publishCourse(course, name) {
  if (!course) return false;
  const clean = String(name || "").trim();
  if (!clean) return false;
  course.name = clean;
  course.published = true;
  saveCourses();
  return true;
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
    if (extra.owner) course.owner = String(extra.owner);
    /* Le mode du parcours fait partie de la map dès sa naissance : une zone
     * neuve part en `normal-line` (voir `generator.js`). */
    if (extra.mode) course.mode = String(extra.mode);
    /* Une map neuve est un brouillon : elle n'entre dans Play qu'une fois
     * publiée (`publishCourse`). */
    if (extra.published === false) course.published = false;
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

/**
 * Fixe le par de chaque trou — le résultat d'une manche de validation (voir
 * `core/round.js: parsFromStrokes`). La map garde le par qu'elle a joué : c'est
 * ce qui la rend comparable à celles des autres.
 *
 * @param {object} course
 * @param {Array<number>} pars un par par trou, dans l'ordre du parcours
 */
export function setCoursePars(course, pars) {
  if (!course || !Array.isArray(course.holes) || !Array.isArray(pars)) return false;
  if (pars.length < course.holes.length) return false;
  for (let i = 0; i < course.holes.length; i++) {
    course.holes[i].par = Math.max(1, Math.round(Number(pars[i]) || 1));
  }
  saveCourses();
  return true;
}

export function removeHole(course, index) {
  if (!course || !Array.isArray(course.holes)) return false;
  if (index < 0 || index >= course.holes.length) return false;
  course.holes.splice(index, 1);
  saveCourses();
  return true;
}

/* ------------------------------------------------------------------ *
 * La sauvegarde personnelle des maps
 * ------------------------------------------------------------------ */

/**
 * Les maps d'un joueur, dans SA base (`setPlayerDbValue`). Elle ne contient que
 * des données : id, nom, seed, taille, trous, publiée ou non. Le terrain, lui,
 * se refait à partir du seed (`src/game/rebuild.js`) — c'est ce qui permet de
 * rejouer une map sur un serveur où ses blocs n'existent pas.
 *
 * @param {string} playerId
 * @returns {Array<object>} toujours un tableau, même vide
 */
export function readOwnMaps(playerId) {
  if (!playerId) return [];
  let raw = null;
  try {
    raw = api.getPlayerDbValue(playerId, PLAYER_MAPS_KEY);
  } catch (_) {
    return [];
  }
  if (!raw) return [];
  try {
    const parsed = typeof raw === "object" ? raw : JSON.parse(String(raw));
    return cloneCourses(parsed);
  } catch (_) {
    return [];
  }
}

/**
 * Écrit la sauvegarde d'un joueur à partir de l'état du monde : toutes les maps
 * dont il est l'auteur. Appelé après chaque changement (trou ajouté, map
 * publiée, map supprimée), donc la sauvegarde ne peut pas mentir.
 *
 * @returns {boolean} faux quand on n'a pas pu écrire (pas de base joueur)
 */
export function saveOwnMaps(playerId) {
  const owner = ownerKey(playerId);
  if (!owner) return false;
  const mine = [];
  for (let i = 0; i < courses.length; i++) {
    if (courses[i].owner === owner) mine.push(courses[i]);
  }
  try {
    api.setPlayerDbValue(playerId, PLAYER_MAPS_KEY, JSON.stringify(mine));
    return true;
  } catch (_) {
    return false;
  }
}

/**
 * Rend jouables les maps qu'un joueur a créées ailleurs : à son arrivée, sa
 * sauvegarde personnelle revient dans le monde, donc dans la liste de tout le
 * monde (les maps publiées) — et son terrain se refera à la première partie.
 *
 * Un identifiant déjà pris par la map d'un AUTRE joueur est libéré
 * (`gen-1` → `gen-1-2`) : deux serveurs peuvent très bien avoir créé chacun
 * leur `gen-1`.
 *
 * @returns {Array<object>} les maps restaurées (telles qu'elles sont dans le monde)
 */
export function restoreOwnMaps(playerId) {
  const owner = ownerKey(playerId);
  if (!owner) return [];
  const mine = readOwnMaps(playerId);
  if (!mine.length) return [];

  const restored = [];
  let changed = false;
  for (let i = 0; i < mine.length; i++) {
    const entry = mine[i];
    entry.owner = entry.owner || owner;
    if (entry.owner !== owner) continue;
    let existing = findCourse(entry.id);
    if (existing && existing.owner !== owner) {
      /* L'identifiant est à quelqu'un d'autre : on s'en donne un libre. */
      let n = 2;
      let id = entry.id + "-" + n;
      while (findCourse(id)) {
        n++;
        id = entry.id + "-" + n;
      }
      entry.id = id;
      existing = null;
    }
    if (existing) {
      /* La sauvegarde de l'auteur fait foi : c'est lui qui a construit. */
      existing.name = entry.name;
      existing.holes = entry.holes;
      if (entry.seed) existing.seed = entry.seed;
      if (entry.size) existing.size = entry.size;
      if (entry.published === false) existing.published = false;
      else delete existing.published;
      restored.push(existing);
    } else {
      courses.push(entry);
      restored.push(entry);
    }
    changed = true;
  }
  if (changed) saveCourses();
  return restored;
}

export function saveCourses() {
  teeIndex = null;
  return writeLobbyJson(COURSES_KEY, courses);
}

/**
 * La map dont le premier départ est ce bloc, ou null.
 * C'est ce qui permet de lancer une partie en montant sur la plaque de départ,
 * sans commande.
 */
export function courseStartingAt(x, y, z, playerId) {
  if (!teeIndex) {
    teeIndex = new Map();
    for (let i = 0; i < courses.length; i++) {
      const first = courses[i].holes[0];
      if (!first || !Array.isArray(first.tee)) continue;
      teeIndex.set(teeKey(first.tee[0], first.tee[1], first.tee[2]), courses[i]);
    }
  }
  const found = teeIndex.get(teeKey(x, y, z)) || null;
  /* Marcher sur le départ d'un brouillon qui n'est pas le sien ne lance rien :
   * une map non publiée n'existe pas encore pour les autres. */
  if (found && !canPlay(found, playerId)) return null;
  return found;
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
    /* Un brouillon ne se publie pas tout seul en passant par la table. */
    if (!isPublished(course)) lines.push("    published: false,");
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
