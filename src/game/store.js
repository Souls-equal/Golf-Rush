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

import { DEFAULTS, COURSES, GEN } from "../config.js";
import { spotForMap, spotForSeed } from "../core/gen.js";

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

/* Les maps supprimées pour de bon dans ce monde, par identifiant : elles ne
 * reviennent pas dans la sauvegarde de leur auteur (voir `saveOwnMaps`). */
let forgotten = {};

/* Index des blocs de départ (premier trou de chaque map) → map. Reconstruit
 * à chaque changement de map : `onBlockStandStart` est un callback très
 * fréquent, il doit répondre par une simple recherche dans une Map. */
let teeIndex = null;

function teeKey(x, y, z) {
  return Math.floor(x) + "," + Math.floor(y) + "," + Math.floor(z);
}

/** Un triplet de coordonnées, ou null. */
function spotOf(value) {
  if (!Array.isArray(value) || value.length < 3) return null;
  const out = [];
  for (let i = 0; i < 3; i++) {
    const n = Math.round(Number(value[i]));
    if (!Number.isFinite(n)) return null;
    out.push(n);
  }
  return out;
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
    /* Une map entièrement générée (`kind: "generated"`) : ses trous sont reliés
     * par de vraies routes, pas par la bande droite d'un trou marqué à la main.
     * Le genre fait donc partie de la map, sinon elle changerait d'allure en
     * changeant de serveur. */
    if (course.kind) entry.kind = String(course.kind);
    /* L'endroit où CE lobby a construit la zone (`courseSpot`) : les trous sont
     * en coordonnées absolues de ce cadre-là. C'est lui qui permet de retrouver
     * le terrain après un redémarrage, et de déplacer la map dans un autre
     * lobby sans la déformer. */
    const spot = spotOf(course.spot);
    if (spot) entry.spot = spot;
    /* Une map attrapée au passage (elle vient de la base d'un joueur) : c'est
     * elle qu'un lobby oublie en premier quand il en garde trop. */
    if (course.imported) entry.imported = true;
    if (Number.isFinite(Number(course.seen))) entry.seen = Math.round(Number(course.seen));
    out.push(entry);
  }
  return out;
}

/* --- La base de Bloxd n'accepte pas les gros arguments ---------------------
 *
 * Une valeur trop longue passée à `api.setLobbyDbValue` (ou
 * `setPlayerDbValue`) lève `InternalError: Argument too large` — et celle-là ne
 * se rattrape pas : `try/catch` ne la voit pas venir, le tick est coupé, et le
 * clic qui l'a déclenchée meurt avec lui. Or la liste des maps n'arrête pas de
 * grossir : chaque « Play » ajoute la sienne, et chaque map bâtie à la main
 * aussi.
 *
 * D'où l'écriture **en morceaux** : jamais plus de `DB_CHUNK` caractères par
 * appel. Une valeur courte garde son JSON tel quel dans sa clé (c'est ce que
 * contiennent les bases déjà remplies, et elles se relisent sans rien changer) ;
 * au-delà, les morceaux vont dans des clés numérotées (`clé#1`, `clé#2`…) et la
 * clé d'origine ne porte plus qu'un en-tête, `chunks:<n>`.
 */
const DB_CHUNK = 800;
/* Plafond : 64 morceaux, ~51 000 caractères, de quoi tenir des centaines de
 * maps. Au-delà on n'écrit plus (et on le dit une fois) plutôt que de risquer
 * un argument trop long. */
const DB_CHUNK_MAX = 64;
let chunkWarned = false;

/** Le nombre de morceaux d'un en-tête `chunks:<n>`, ou 0. */
function chunkHeader(text) {
  const match = /^chunks:(\d+)$/.exec(String(text));
  return match ? Math.max(0, Math.min(DB_CHUNK_MAX, Number(match[1]))) : 0;
}

/** Lit une valeur écrite par `writeStored` (chunks compris). */
function readStored(get, key) {
  let raw = null;
  try {
    raw = get(key);
  } catch (_) {
    return null;
  }
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw === "object") return raw;
  const text = String(raw);
  const parts = chunkHeader(text);
  if (!parts) return text;
  let joined = "";
  for (let i = 1; i <= parts; i++) {
    let piece = null;
    try {
      piece = get(key + "#" + i);
    } catch (_) {
      piece = null;
    }
    if (piece === null || piece === undefined) return null;
    joined += String(piece);
  }
  return joined;
}

/** Écrit une valeur en morceaux : `set(clé, valeur)` / `get(clé)`, déjà liés. */
function writeStored(set, get, key, text) {
  const parts = [];
  for (let i = 0; i < text.length; i += DB_CHUNK) parts.push(text.slice(i, i + DB_CHUNK));
  if (!parts.length) parts.push(text);
  if (parts.length > DB_CHUNK_MAX) {
    if (!chunkWarned) {
      chunkWarned = true;
      try {
        api.log("[Golf Rush] too many maps to save — the oldest ones are not kept in this lobby.");
      } catch (_) {
        /* journaliser n'est jamais vital */
      }
    }
    return false;
  }
  let previous = 0;
  try {
    const raw = get(key);
    if (typeof raw === "string") previous = chunkHeader(raw);
  } catch (_) {
    previous = 0;
  }
  try {
    for (let i = 0; i < parts.length; i++) set(key + "#" + (i + 1), parts[i]);
    /* L'en-tête en dernier : un morceau perdu laissait une valeur incomplète,
     * pas une valeur qui pointe dans le vide. */
    set(key, parts.length === 1 ? parts[0] : "chunks:" + parts.length);
    for (let i = parts.length + 1; i <= previous; i++) set(key + "#" + i, "");
    return true;
  } catch (_) {
    return false;
  }
}

function readLobbyJson(key) {
  const raw = readStored(function (name) {
    return api.getLobbyDbValue(name);
  }, key);
  if (!raw) return null;
  if (typeof raw === "object") return raw;
  try {
    return JSON.parse(String(raw));
  } catch (_) {
    return null;
  }
}

function writeLobbyJson(key, value) {
  try {
    return writeStored(
      function (name, text) {
        api.setLobbyDbValue(name, text);
      },
      function (name) {
        return api.getLobbyDbValue(name);
      },
      key,
      JSON.stringify(value),
    );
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
 * La map a-t-elle reçu son nom (le drapeau `published`, écrit par `Name the
 * map`) ? Ce n'est plus une permission : **toute map qui a un trou se joue, par
 * tout le monde** — c'est ce qui permet aux autres de l'essayer tout de suite.
 * Le drapeau ne sert plus qu'à l'étiquette du bouton (Nommer / Renommer), et les
 * maps écrites à la main dans `config.js` ne l'ont pas : elles sont nommées.
 */
export function isPublished(course) {
  return !!course && course.published !== false;
}

/**
 * Tout le monde peut lancer cette map dès qu'elle a un trou. Le joueur n'a donc
 * rien à « publier » avant de la montrer : elle est dans Play à la sortie du
 * second bouton de Create.
 */
export function canPlay(course) {
  if (!course) return false;
  return Array.isArray(course.holes) && course.holes.length > 0;
}

/** Les maps jouables : toutes celles qui ont au moins un trou. */
export function playableCourses() {
  const out = [];
  for (let i = 0; i < courses.length; i++) {
    const course = courses[i];
    if (canPlay(course)) out.push(course);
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
  forgotten = {};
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
    /* L'endroit où la zone est posée dans ce lobby (voir `placeInLobby`). */
    const spot = spotOf(extra.spot);
    if (spot) course.spot = spot;
    /* Une map neuve est un brouillon : elle n'entre dans Play qu'une fois
     * publiée (`publishCourse`). */
    if (extra.published === false) course.published = false;
    /* Le genre de la map : `generated` = la carte du bouton Play, dont les
     * trous sont reliés par de longues routes. */
    if (extra.kind) course.kind = String(extra.kind);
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
  /* Supprimée pour de bon : sa sauvegarde personnelle ne doit pas la ramener au
   * prochain enregistrement (voir `saveOwnMaps`). */
  forgotten[String(course.id).toLowerCase()] = true;
  saveCourses();
  return true;
}

export function addHole(course, tee, hole, par, extra) {
  if (!course) return null;
  const record = {
    tee: tee ? tee.slice(0, 3) : null,
    hole: hole ? hole.slice(0, 3) : null,
    par: Math.max(1, Math.round(Number(par) || 3)),
  };
  /* Le SECTEUR du trou, une map générée : les angles des anneaux dont son tracé
   * est parti. Ce n'est pas un décor — c'est ce qui permet à la peinture de
   * retrouver la route du plan (`routesForCourse`) au lieu d'en recalculer une
   * autre, qui pourrait croiser la voisine. Translation de la map : les angles
   * ne bougent pas, seules les positions comptent. */
  if (extra && extra.angle0 !== undefined && Number.isFinite(Number(extra.angle0))) {
    record.angle0 = Math.round(Number(extra.angle0) * 1e6) / 1e6;
  }
  if (extra && extra.angle1 !== undefined && Number.isFinite(Number(extra.angle1))) {
    record.angle1 = Math.round(Number(extra.angle1) * 1e6) / 1e6;
  }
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
 * L'endroit où une map a été construite
 * ------------------------------------------------------------------ *
 * Un trou est deux blocs, en coordonnées absolues : une map n'a donc de sens
 * que dans le cadre de l'endroit où elle a été dessinée. Cet endroit — le
 * centre de sa zone — est ce que le lobby retient (`courses[].spot`, dans SA
 * base), et c'est ce qui lui permet de retrouver le terrain au redémarrage :
 * le seed refait les collines, l'emplacement dit où les poser.
 *
 * Une map qui arrive dans un lobby où elle n'a jamais été construite n'a pas
 * d'emplacement ici : on lui en donne un, tiré de ses propres données et au
 * large des zones déjà posées (`core/gen.js: spotForMap`), puis on déplace ses
 * trous de la même distance. C'est la prolifération : chaque lobby attrape les
 * maps des joueurs qui passent, chacune à sa place, et s'en souvient.
 */

/**
 * L'emplacement d'une map **dans ce lobby**.
 *
 * Une map d'avant cette version n'a pas d'emplacement enregistré : le seed
 * seul décidait de l'endroit, donc elle est là où le seed l'a posée, et ses
 * coordonnées restent valables.
 *
 * @returns {number[]|null} `[x, y, z]` (le centre de la zone)
 */
export function courseSpot(course) {
  if (!course) return null;
  const saved = spotOf(course.spot);
  if (saved) return saved;
  const seed = Number(course.seed);
  return seed >= 1 ? spotForSeed(seed) : null;
}

/** Écrit l'emplacement dans la base du lobby. */
export function rememberSpot(course, spot) {
  const value = spotOf(spot);
  if (!course || !value) return null;
  course.spot = value;
  saveCourses();
  return value;
}

/** Déplace les trous d'une map en bloc (aucune déformation : un décalage). */
function translateHoles(course, delta) {
  if (!course || !Array.isArray(delta)) return 0;
  if (!delta[0] && !delta[1] && !delta[2]) return 0;
  const holes = Array.isArray(course.holes) ? course.holes : [];
  let moved = 0;
  for (let i = 0; i < holes.length; i++) {
    const hole = holes[i];
    if (!hole || typeof hole !== "object") continue;
    for (const key of ["tee", "hole"]) {
      const point = hole[key];
      if (!Array.isArray(point) || point.length < 3) continue;
      hole[key] = [point[0] + delta[0], point[1] + delta[1], point[2] + delta[2]];
      moved++;
    }
  }
  return moved;
}

/** Les zones que ce lobby connaît, pour en poser une nouvelle au large. */
function lobbyZones() {
  const out = [];
  for (let i = 0; i < courses.length; i++) {
    const spot = courseSpot(courses[i]);
    if (!spot) continue;
    out.push({ spot: spot, size: Math.round(Number(courses[i].size) || Number(GEN.size) || 0) });
  }
  return out;
}

/**
 * Donne un endroit à une map qui arrive dans ce lobby : un point tiré de ses
 * données, loin des zones déjà posées, et ses trous suivent. Enregistré dans la
 * base du lobby, donc retrouvé tel quel au redémarrage suivant.
 *
 * @returns {number[]|null}
 */
export function placeInLobby(course) {
  if (!course) return null;
  const seed = Number(course.seed);
  if (!(seed >= 1)) return null;
  const spot = spotForMap(seed, course.id, lobbyZones(), { gap: Number(GEN.spotGap) || 0 });
  const frame = courseSpot(course);
  if (frame) translateHoles(course, [spot[0] - frame[0], spot[1] - frame[1], spot[2] - frame[2]]);
  course.spot = spot;
  saveCourses();
  return spot;
}

/** Le compteur d'ancienneté des maps attrapées au passage. */
function nextSeen() {
  let top = 0;
  for (let i = 0; i < courses.length; i++) {
    const seen = Number(courses[i].seen);
    if (Number.isFinite(seen) && seen > top) top = seen;
  }
  return top + 1;
}

/**
 * Un lobby ne garde pas tout : au-delà de `maxLobbyMaps` maps attrapées au
 * passage, il oublie les plus anciennes. Les maps créées sur place ne partent
 * jamais ; leurs collines, elles, restent dans le monde dans tous les cas.
 *
 * @returns {Array<object>} les maps oubliées
 */
export function pruneLobby() {
  const max = Math.max(1, Math.round(Number(settings().maxLobbyMaps) || 0));
  const imported = courses.filter(function (course) {
    return course.imported === true;
  });
  if (imported.length <= max) return [];
  imported.sort(function (a, b) {
    return (Number(a.seen) || 0) - (Number(b.seen) || 0);
  });
  const dropped = imported.slice(0, imported.length - max);
  for (let i = 0; i < dropped.length; i++) {
    courses = courses.filter(function (course) {
      return course !== dropped[i];
    });
  }
  if (dropped.length) saveCourses();
  return dropped;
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
  const raw = readStored(function (key) {
    return api.getPlayerDbValue(playerId, key);
  }, PLAYER_MAPS_KEY);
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
  const live = {};
  for (let i = 0; i < courses.length; i++) {
    if (courses[i].owner !== owner) continue;
    /* Les maps du bouton Play en font partie : chacune est nommée
     * (« Course 1 », « Course 2 »…) et vit dans le lobby comme une map bâtie à
     * la main. C'est ce qui les ramène, avec leurs trous, sur le serveur où
     * leur auteur revient. */
    mine.push(courses[i]);
    live[courses[i].id] = true;
  }
  /* Une map que CE monde ne connaît pas n'a pas à disparaître de la sauvegarde
   * de son auteur : un lobby peut l'avoir oubliée (`pruneLobby`), elle est
   * toujours à lui. Ce qu'il a supprimé ici, en revanche, s'en va
   * (`forgotten`, rempli par `removeCourse`). Et une map dont l'identifiant est
   * pris ici par quelqu'un d'autre n'est pas recopiée : ce serait un doublon à
   * son prochain retour. */
  const kept = readOwnMaps(playerId);
  for (let i = 0; i < kept.length; i++) {
    const entry = kept[i];
    if (live[entry.id]) continue;
    if (forgotten[String(entry.id).toLowerCase()]) continue;
    const taken = findCourse(entry.id);
    if (taken && taken.owner !== owner) continue;
    mine.push(entry);
  }
  try {
    return writeStored(
      function (key, text) {
        api.setPlayerDbValue(playerId, key, text);
      },
      function (key) {
        return api.getPlayerDbValue(playerId, key);
      },
      PLAYER_MAPS_KEY,
      JSON.stringify(mine),
    );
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
      /* La sauvegarde de l'auteur fait foi : c'est lui qui a construit. Mais
       * ses trous sont dans le cadre de SON emplacement, qui n'est pas
       * forcément celui de ce lobby : on les ramène ici avant de les adopter. */
      const frame = spotOf(existing.spot);
      const source = courseSpot(entry);
      if (frame && source) {
        translateHoles(entry, [frame[0] - source[0], frame[1] - source[1], frame[2] - source[2]]);
      }
      existing.name = entry.name;
      existing.holes = entry.holes;
      if (entry.seed) existing.seed = entry.seed;
      if (entry.size) existing.size = entry.size;
      if (entry.mode) existing.mode = entry.mode;
      /* Le lobby ne savait pas encore où il l'avait posée : il apprend le
       * cadre d'origine, qui est celui de ses trous. */
      if (!frame) {
        const saved = spotOf(entry.spot);
        if (saved) existing.spot = saved;
      }
      if (entry.published === false) existing.published = false;
      else delete existing.published;
      if (existing.imported) existing.seen = nextSeen();
      restored.push(existing);
    } else {
      /* Une map que ce lobby n'a jamais construite : il lui donne un endroit à
       * lui, tiré des données de la map, et s'en souvient (prolifération). */
      placeInLobby(entry);
      entry.imported = true;
      entry.seen = nextSeen();
      courses.push(entry);
      restored.push(entry);
    }
    changed = true;
  }
  if (changed) saveCourses();
  /* Il y a une limite à ce qu'un lobby retient de tous ces passants. */
  pruneLobby();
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
export function courseStartingAt(x, y, z) {
  if (!teeIndex) {
    teeIndex = new Map();
    for (let i = 0; i < courses.length; i++) {
      const first = courses[i].holes[0];
      if (!first || !Array.isArray(first.tee)) continue;
      teeIndex.set(teeKey(first.tee[0], first.tee[1], first.tee[2]), courses[i]);
    }
  }
  /* Marcher sur le départ d'une map lance la manche — pour n'importe qui : une
   * map qui a un trou se joue, elle n'a pas de permission à donner. */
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
    /* L'endroit où ce lobby l'a posée : sans lui, la map repartirait à
     * l'endroit que son seed impose (voir `courseSpot`). */
    const spot = spotOf(course.spot);
    if (spot) lines.push("    spot: [" + spot.join(", ") + "],");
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
