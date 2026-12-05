/* La course entre joueurs : la salle d'attente, le départ groupé, le classement.
 *
 * Le golf est déjà joué en parallèle (chaque session avance seule), mais rien
 * ne faisait partir deux joueurs ENSEMBLE. C'est ce que ce module ajoute :
 *
 *   1. SALLE D'ATTENTE  un joueur lance une course (`Race` dans le Shop), les
 *      autres la rejoignent. La salle se referme toute seule au bout de
 *      `RACE.countdownMs` — personne n'attend indéfiniment, et un joueur seul
 *      part quand même (c'est alors un chrono).
 *   2. DÉPART GROUPÉ    tout le monde démarre au même tick, sur le même trou,
 *      avec son kit d'items (`items.giveKit`).
 *   3. COURSE           chacun joue sa balle ; on peut saboter celle du coureur
 *      juste devant soi (`useItem`). Le premier au dernier trou gagne.
 *   4. CLASSEMENT       chaque arrivée est annoncée avec sa place, et la
 *      dernière arrivée ferme la course : une table, et plus rien.
 *
 * Le module ne touche à aucune physique : il demande à `session` de démarrer,
 * à `items` d'appliquer un effet. Il ne décide que de QUI vise QUI — et c'est
 * décidé, pas tiré au sort : on vise le coureur juste devant, ou celui qui suit
 * quand on mène. Un item ne peut donc pas tomber sur un joueur à l'autre bout
 * du classement.
 */

import { RACE, RACE_ITEMS } from "../config.js";
import { formatDuration } from "../utils/math.js";
import { text } from "../utils/text.js";
import * as hud from "./hud.js";
import * as identity from "./identity.js";
import * as items from "./items.js";
import * as session from "./session.js";
import * as store from "./store.js";
import * as actions from "./actions.js";

/* La salle d'attente, ou null : { courseId, course, players:[], endsAt, lastSecond } */
let gate = null;
/* Les courses en cours : id → { id, courseId, course, startedAt, racers:[] } */
let races = new Map();
let counter = 0;
let changeHook = null;

function nowMs() {
  try {
    return Date.now();
  } catch (_) {
    return 0;
  }
}

function report(error) {
  const message = error && error.message ? error.message : String(error);
  try {
    api.log("[Golf Rush] race: " + message);
  } catch (_) {}
}

/* Le Shop s'inscrit ici : ses articles dépendent de la salle d'attente (le
 * compte à rebours, le nombre de joueurs) et de la course en cours. */
export function setChangeHook(fn) {
  changeHook = typeof fn === "function" ? fn : null;
}

/** Une ligne pour tout le monde : une course qui s'ouvre doit se voir. */
function broadcast(parts) {
  let ids = [];
  try {
    ids = api.getPlayerIds() || [];
  } catch (_) {
    return;
  }
  for (let i = 0; i < ids.length; i++) {
    hud.info(ids[i], parts);
    notify(ids[i]);
  }
}

function notify(playerId) {
  if (!changeHook) return;
  try {
    changeHook(playerId);
  } catch (error) {
    report(error);
  }
}

/* ------------------------------------------------------------------ *
 * État (ce que le Shop affiche)
 * ------------------------------------------------------------------ */

/** La salle d'attente vue par un joueur, ou null. */
export function gateState(playerId) {
  if (!gate) return null;
  return {
    courseId: gate.courseId,
    name: gate.course ? gate.course.name : "",
    players: gate.players.length,
    waiting: !!playerId && gate.players.indexOf(playerId) >= 0,
    seconds: Math.max(0, Math.ceil((gate.endsAt - nowMs()) / 1000)),
  };
}

export function isWaiting(playerId) {
  return !!gate && !!playerId && gate.players.indexOf(playerId) >= 0;
}

/** La course du joueur, ou null. */
export function raceOfPlayer(playerId) {
  const current = session.get(playerId);
  if (!current || !current.race) return null;
  return races.get(current.race) || null;
}

export function activeCount() {
  return races.size;
}

/* ------------------------------------------------------------------ *
 * Salle d'attente
 * ------------------------------------------------------------------ */

/**
 * Rejoindre (ou quitter) la course. Le premier joueur choisit la map ; les
 * suivants courent la même, même s'ils en demandaient une autre — une course
 * est une course, pas un départ éparpillé.
 *
 * @returns {{ok:boolean, reason?:string, left?:boolean, course?:object}}
 */
export function join(playerId, courseId) {
  if (!playerId) return { ok: false, reason: "none" };
  if (session.isPlaying(playerId)) return { ok: false, reason: "round" };
  const at = nowMs();

  if (gate && gate.players.indexOf(playerId) >= 0) {
    leave(playerId);
    return { ok: true, left: true, course: gate ? gate.course : null };
  }

  let courseRef = gate ? gate.course : store.findCourse(courseId) || store.findCourse("main") || store.firstCourse();
  /* Aucune map dans ce monde : la course s'ouvre sur une map générée, comme le
   * bouton Play. Une course qui ne peut pas partir n'est pas une course. */
  if ((!courseRef || !courseRef.holes || !courseRef.holes.length) && !gate) {
    const made = actions.generatedCourse(playerId);
    if (made.ok) courseRef = made.course;
  }
  if (!courseRef || !courseRef.holes || !courseRef.holes.length) {
    return { ok: false, reason: "map" };
  }
  let opened = false;
  if (!gate) {
    gate = {
      courseId: courseRef.id,
      course: courseRef,
      players: [],
      endsAt: at + Math.max(1000, Number(RACE.countdownMs) || 15000),
      lastSecond: 0,
    };
    opened = true;
  }
  courseRef = gate.course;
  gate.players.push(playerId);

  /* Une course que personne ne voit n'existe pas : la salle qui s'ouvre
   * s'annonce à tout le monde, une seule fois. */
  if (opened) {
    broadcast([
      text(session.playerName(playerId), identity.colourOf(playerId)),
      text(" opens a race · ", hud.COLOURS.good),
      text(courseRef.name, hud.COLOURS.title),
      text(" · join from the Shop.", hud.COLOURS.info),
    ]);
  }

  /* Le strict nécessaire : la map, combien de joueurs, combien de temps. */
  hud.overShop(
    playerId,
    text("Race · " + courseRef.name + " · " + gate.players.length + " player" + (gate.players.length > 1 ? "s" : "") + " · " + Math.ceil((gate.endsAt - at) / 1000) + "s", hud.COLOURS.info),
  );
  hud.sound(playerId, "beep", 0.5, 1.4);
  /* Les autres attendent aussi : ils doivent voir arriver du monde. */
  for (let i = 0; i < gate.players.length; i++) {
    const other = gate.players[i];
    if (other === playerId) continue;
    hud.info(other, [text(session.playerName(playerId) + " joins · " + gate.players.length + " players", hud.COLOURS.info)]);
  }
  notify(playerId);
  return { ok: true, course: courseRef };
}

/** Sortir de la salle d'attente. */
export function leave(playerId) {
  if (!gate || !playerId) return false;
  const index = gate.players.indexOf(playerId);
  if (index < 0) return false;
  gate.players.splice(index, 1);
  hud.overShop(playerId, text("Left the race gate.", hud.COLOURS.info));
  notify(playerId);
  if (!gate.players.length) gate = null;
  return true;
}

/* ------------------------------------------------------------------ *
 * Départ
 * ------------------------------------------------------------------ */

function startGate(at) {
  const waiting = gate.players.slice();
  const courseRef = gate.course;
  gate = null;
  if (!courseRef) return;

  counter++;
  const race = { id: counter, courseId: courseRef.id, course: courseRef, startedAt: at, racers: [] };
  for (let i = 0; i < waiting.length; i++) {
    race.racers.push({ playerId: waiting[i], name: session.playerName(waiting[i]), finishedAt: 0, timeMs: 0, strokes: 0, left: false });
  }
  /* La course existe AVANT de démarrer les manches : l'étiquette de chaque
   * balle y lit déjà sa place (voir `addLabelHook`). */
  races.set(race.id, race);
  for (let i = 0; i < race.racers.length; i++) {
    const entry = race.racers[i];
    const result = session.start(entry.playerId, courseRef, at, { raceId: race.id });
    if (!result.ok) {
      entry.left = true;
    } else {
      items.giveKit(entry.playerId, at);
    }
  }
  race.racers = race.racers.filter(function (entry) {
    return !entry.left;
  });
  if (!race.racers.length) {
    races.delete(race.id);
    hud.info(waiting[0], [text("Nobody could start: check the map's tee.", hud.COLOURS.bad)]);
    return;
  }

  const count = race.racers.length;
  for (let i = 0; i < race.racers.length; i++) {
    const entry = race.racers[i];
    hud.flying(entry.playerId, text("Go!", hud.COLOURS.good), 1200);
    hud.info(entry.playerId, [
      text("Race · ", hud.COLOURS.title),
      text(courseRef.name, hud.COLOURS.good),
      text(" · " + count + " player" + (count > 1 ? "s" : "") + " · first to the last hole wins.", hud.COLOURS.info),
    ]);
    hud.sound(entry.playerId, "hit1", 1, 1.2);
    notify(entry.playerId);
  }
}

/* ------------------------------------------------------------------ *
 * Classement
 * ------------------------------------------------------------------ */

/** Où en est un coureur : trous entamés, puis coups du trou en cours. */
function progressOf(entry) {
  const current = session.get(entry.playerId);
  if (!current) return -1;
  const round = current.round;
  return round.holeIndex * 1000 - Math.min(999, Math.max(0, round.current) * 20);
}

/**
 * Le classement d'une course : les arrivés d'abord (dans l'ordre d'arrivée),
 * puis les autres, du plus avancé au moins avancé, les sortis en dernier.
 */
export function standings(race) {
  const list = race && Array.isArray(race.racers) ? race.racers.slice() : [];
  list.sort(function (a, b) {
    if (!!a.finishedAt !== !!b.finishedAt) return a.finishedAt ? -1 : 1;
    if (a.finishedAt && b.finishedAt) return a.finishedAt - b.finishedAt;
    if (!!a.left !== !!b.left) return a.left ? 1 : -1;
    return progressOf(b) - progressOf(a);
  });
  return list;
}

/**
 * Qui vise un item : le coureur juste DEVANT soi, sinon celui qui suit quand on
 * mène. `null` quand on est seul (l'item n'est alors pas consommé).
 */
export function targetFor(playerId, race) {
  const board = standings(race).filter(function (entry) {
    return !entry.left && !entry.finishedAt;
  });
  let index = -1;
  for (let i = 0; i < board.length; i++) {
    if (board[i].playerId === playerId) index = i;
  }
  if (index < 0) return null;
  if (index > 0) return board[index - 1].playerId;
  if (board.length > 1) return board[1].playerId;
  return null;
}

/* ------------------------------------------------------------------ *
 * Les items
 * ------------------------------------------------------------------ */

/**
 * Utilise un item sur le coureur visé. C'est le Shop qui appelle ceci : un
 * article de la catégorie Race, un clic, un effet.
 *
 * @returns {{ok:boolean, reason?:string}}
 */
export function useItem(playerId, itemId) {
  const item = items.byId(itemId);
  if (!item) return { ok: false, reason: "unknown" };
  const race = raceOfPlayer(playerId);
  if (!race) {
    hud.shopError(playerId, [text("Join a race to use items.", hud.COLOURS.bad)]);
    return { ok: false, reason: "race" };
  }
  const target = item.effect === "lift" ? playerId : targetFor(playerId, race);
  if (!target) {
    hud.overShop(playerId, text("You are alone in this race.", hud.COLOURS.info));
    return { ok: false, reason: "alone" };
  }
  const result = items.use(playerId, itemId, target);
  if (!result.ok) {
    if (result.reason === "empty") hud.shopError(playerId, [text("No " + item.name + " left.", hud.COLOURS.bad)]);
    else if (result.reason === "round") hud.shopError(playerId, [text("You are not in a round.", hud.COLOURS.bad)]);
    else hud.shopError(playerId, [text("Nothing to hit.", hud.COLOURS.bad)]);
    return result;
  }
  const victimName = session.playerName(result.victim);
  if (result.victim === playerId) {
    hud.overShop(playerId, [text(item.name + " · your ball moves.", hud.COLOURS.info)]);
  } else {
    hud.overShop(playerId, [text(item.name + " on " + victimName + ".", hud.COLOURS.good)]);
    hud.info(result.victim, [
      text(session.playerName(playerId), identity.colourOf(playerId)),
      text(" " + item.verb + " your ball.", hud.COLOURS.warn),
    ]);
  }
  notify(playerId);
  return { ok: true };
}

/* ------------------------------------------------------------------ *
 * Arrivées
 * ------------------------------------------------------------------ */

/** Un coureur a fini son parcours (appelé par `session.js`). */
export function onFinish(current, sum) {
  const race = current ? races.get(current.race) : null;
  if (!race) return;
  let entry = null;
  for (let i = 0; i < race.racers.length; i++) {
    if (race.racers[i].playerId === current.playerId) entry = race.racers[i];
  }
  if (!entry || entry.finishedAt) return;

  entry.finishedAt = nowMs();
  entry.timeMs = Math.max(0, Math.round(Number(sum && sum.timeMs) || 0));
  entry.strokes = Math.max(0, Math.round(Number(sum && sum.strokes) || 0));
  const board = standings(race);
  let place = 0;
  for (let i = 0; i < board.length; i++) {
    if (board[i] === entry) place = i + 1;
  }

  /* Une ligne, à tout le monde : la place, le temps, les coups. */
  for (let i = 0; i < race.racers.length; i++) {
    const racer = race.racers[i];
    if (racer.left) continue;
    hud.info(racer.playerId, [
      text(entry.name, identity.colourOf(entry.playerId)),
      text(" finishes " + place + "/" + race.racers.length + " · ", hud.COLOURS.good),
      text(formatDuration(entry.timeMs) + " · " + entry.strokes + " stroke" + (entry.strokes === 1 ? "" : "s"), hud.COLOURS.info),
    ]);
  }
  if (allDone(race)) endRace(race);
}

function allDone(race) {
  for (let i = 0; i < race.racers.length; i++) {
    const entry = race.racers[i];
    if (!entry.finishedAt && !entry.left) return false;
  }
  return true;
}

/** La course est finie : une table, et les kits rangés. */
function endRace(race) {
  races.delete(race.id);
  const board = standings(race);
  const lines = ["Race over · " + (race.course ? race.course.name : "")];
  for (let i = 0; i < board.length; i++) {
    const entry = board[i];
    const tail = entry.left ? "out" : formatDuration(entry.timeMs) + " · " + entry.strokes + " stroke" + (entry.strokes === 1 ? "" : "s");
    lines.push("  " + (i + 1) + ". " + entry.name + " " + tail);
  }
  for (let i = 0; i < race.racers.length; i++) {
    const racer = race.racers[i];
    if (racer.left) continue;
    hud.info(racer.playerId, text(lines.join("\n"), hud.COLOURS.info));
    items.forget(racer.playerId);
    notify(racer.playerId);
  }
}

/* ------------------------------------------------------------------ *
 * La boucle
 * ------------------------------------------------------------------ */

export function onTick(atMs) {
  const at = Number(atMs) || nowMs();

  if (gate) {
    /* Un joueur qui quitte le lobby (ou démarre une partie tout seul) sort de
     * la salle : la course ne doit pas attendre un fantôme. */
    gate.players = gate.players.filter(function (playerId) {
      let inGame = true;
      try {
        inGame = typeof api.playerIsInGame !== "function" || api.playerIsInGame(playerId);
      } catch (_) {}
      return inGame && !session.isPlaying(playerId);
    });
    if (!gate.players.length) {
      gate = null;
    } else {
      const seconds = Math.max(0, Math.ceil((gate.endsAt - at) / 1000));
      if (seconds > 0 && seconds <= 3 && seconds !== gate.lastSecond) {
        gate.lastSecond = seconds;
        for (let i = 0; i < gate.players.length; i++) hud.flying(gate.players[i], text(String(seconds), hud.COLOURS.title), 700);
      }
      if (at >= gate.endsAt) startGate(at);
    }
  }

  if (!races.size) return;
  races.forEach(function (race) {
    for (let i = 0; i < race.racers.length; i++) {
      const entry = race.racers[i];
      if (entry.finishedAt || entry.left) continue;
      /* La session peut exister sans être « playing » : un trou qui se valide
       * passe par « sinking », une arrivée par « finished ». Un coureur n'est
       * SORTI que si sa session n'existe plus du tout. */
      if (!session.get(entry.playerId)) {
        entry.left = true;
        for (let j = 0; j < race.racers.length; j++) {
          const other = race.racers[j];
          if (other.left) continue;
          hud.info(other.playerId, [text(entry.name + " is out.", hud.COLOURS.warn)]);
        }
        continue;
      }
      items.refill(entry.playerId, at);
    }
    if (allDone(race)) endRace(race);
  });
}

/* ------------------------------------------------------------------ *
 * Départs
 * ------------------------------------------------------------------ */

/** Le joueur quitte le lobby : il ne court plus, il n'attend plus. */
export function forget(playerId) {
  if (!playerId) return;
  leave(playerId);
  const race = raceOfPlayer(playerId);
  if (!race) return;
  for (let i = 0; i < race.racers.length; i++) {
    if (race.racers[i].playerId === playerId) race.racers[i].left = true;
  }
  items.forget(playerId);
  if (allDone(race)) endRace(race);
}

/** Le joueur arrête sa partie sans finir : il sort de la course. */
export function onStop(current) {
  if (!current || !current.race) return;
  const race = races.get(current.race);
  if (!race) return;
  for (let i = 0; i < race.racers.length; i++) {
    if (race.racers[i].playerId !== current.playerId) continue;
    if (race.racers[i].finishedAt) continue;
    race.racers[i].left = true;
  }
  items.forget(current.playerId);
  if (allDone(race)) endRace(race);
  notify(current.playerId);
}

/** Remise à zéro (tests). */
export function reset() {
  gate = null;
  races = new Map();
  counter = 0;
  changeHook = null;
}

/* `RACE_ITEMS` est la table que le Shop parcourt ; on la ré-exporte pour que
 * les deux modules lisent la même (et pour que le bundle n'ait qu'un import). */
export { RACE_ITEMS };

session.addFinishHook(onFinish);
session.addStopHook(onStop);

/* La place du coureur, sur l'étiquette de sa balle : tout le monde la voit, et
 * c'est ce qui fait d'une partie parallèle une course. */
session.addLabelHook(function (current) {
  const race = current && current.race ? races.get(current.race) : null;
  if (!race) return "";
  const board = standings(race);
  for (let i = 0; i < board.length; i++) {
    if (board[i].playerId === current.playerId) return i + 1 + "/" + board.length;
  }
  return "";
});
