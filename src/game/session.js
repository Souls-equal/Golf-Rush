/* La partie en cours, joueur par joueur.
 *
 * Une session, c'est : un joueur, une map, une balle, un carnet de score.
 * Tout le monde joue en même temps (c'est une course), donc chaque session
 * avance seule : personne n'attend personne, et un joueur qui s'arrête ne
 * bloque rien.
 *
 * La boucle par tick, et c'est tout le moteur :
 *   1. lire la position et la vitesse de la balle ;
 *   2. lire le bloc sous la balle et laisser `terrain.js` corriger la vitesse
 *      (sable, glace, slime) ou signaler un piège (eau, lave) ;
 *   3. arrêter la balle quand elle est assez lente pendant assez de ticks ;
 *   4. la faire tomber dans le trou si elle passe assez près, assez lentement.
 *
 * Aucune écriture de bloc : le terrain est celui que tu as construit.
 */

import { TERRAIN, WIND } from "../config.js";
import { addPenalty, addStroke, advanceHole, completeHole, createRound, currentHole, holeCount, parsFromStrokes, totals } from "../core/round.js";
import { applyScatter, clubTuning, launchVelocity, speedOf } from "../core/swing.js";
import { TICK_SECONDS, driftByWind } from "../core/wind.js";
import { materialOf, reactToTerrain, rollNext, rollPlan, rollsOn } from "../core/terrain.js";
import { clamp, distance3, distanceXZ, formatDuration } from "../utils/math.js";
import { say as sayChat, text as chatText } from "../utils/text.js";
import { afterTicks } from "../utils/scheduler.js";
import * as balls from "./ball.js";
import * as chunks from "./chunks.js";
import * as clubs from "./clubs.js";
import * as course from "./course.js";
import * as hud from "./hud.js";
import * as identity from "./identity.js";
import * as store from "./store.js";
import * as wind from "./wind.js";

const sessions = new Map();
let tokenCounter = 0;
let lastError = "";

function report(error) {
  const message = error && error.message ? error.message : String(error);
  if (message === lastError) return;
  lastError = message;
  try {
    api.log("[Golf Rush] " + message);
  } catch (_) {}
}

/* Le Shop s'inscrit ici : une manche de validation change le par de la map,
 * donc son article dans Play. `session` ne connaît pas `shop` (ce serait un
 * cycle d'imports) — c'est `shop` qui vient s'inscrire. */
let finishHook = null;
/* D'autres modules s'inscrivent aussi (la course, pour les arrivées et les
 * abandons). Un seul `finishHook` ne suffisait plus : une liste, appelée dans
 * l'ordre d'inscription. */
let finishListeners = [];
let stopListeners = [];
/* Des morceaux à ajouter au sous-titre de la balle (la course y met la place
 * du coureur : « Hole 3/14 · 2 strokes · 2/4 »). */
let labelHooks = [];
/* Le panneau de droite demande à la session ce que le joueur joue : `hud` ne
 * connaît pas les manches (ce serait un cycle d'imports), la session sait tout.
 * Hors partie, `null` — le panneau affiche alors son indication grise. */
hud.setRoundProvider(function (playerId) {
  const session = sessions.get(playerId);
  if (!session || session.state === "stopped") return null;
  const holes = holeCount(session.course);
  if (!holes) return null;
  const sum = totals(session.round, session.course, 0);
  /* La pratique n'a pas de parcours : le panneau n'affiche un trou que si le
   * joueur en a posé un (voir `placePracticeHole`). */
  const practice = !!session.tutorial;
  return {
    name: session.course.name,
    hole: (Number(session.round.holeIndex) || 0) + 1,
    holes: practice ? (session.practiceHole ? 1 : 0) : holes,
    strokes: sum.strokes,
    practice: practice,
  };
});

/* Une manche qui DÉMARRE : le Shop s'y inscrit, parce qu'une manche peut
 * commencer loin du clic qui l'a demandée (le terrain d'une map se reconstruit
 * d'abord). Sans ça, « Leave the round » resterait gris. */
let startListeners = [];

export function setFinishHook(fn) {
  finishHook = typeof fn === "function" ? fn : null;
}

/** S'inscrire aux arrivées (`fn(session, totaux)`). */
export function addFinishHook(fn) {
  if (typeof fn === "function" && finishListeners.indexOf(fn) < 0) finishListeners.push(fn);
}

/** S'inscrire aux départs (`fn(session)`), une fois la manche en place. */
export function addStartHook(fn) {
  if (typeof fn === "function" && startListeners.indexOf(fn) < 0) startListeners.push(fn);
}

/** S'inscrire aux abandons (`fn(session)`), avant que la balle ne parte. */
export function addStopHook(fn) {
  if (typeof fn === "function" && stopListeners.indexOf(fn) < 0) stopListeners.push(fn);
}

/** S'inscrire au sous-titre de la balle (`fn(session)` → texte ou ""). */
export function addLabelHook(fn) {
  if (typeof fn === "function" && labelHooks.indexOf(fn) < 0) labelHooks.push(fn);
}

export function settings() {
  return store.settings();
}

export function get(playerId) {
  return sessions.get(playerId) || null;
}

export function isPlaying(playerId) {
  const session = sessions.get(playerId);
  return !!session && session.state === "playing";
}

export function playerName(playerId) {
  try {
    const name = api.getEntityName(playerId);
    if (name) return name;
  } catch (_) {}
  return String(playerId);
}

/* ------------------------------------------------------------------ *
 * Démarrage et fin
 * ------------------------------------------------------------------ */

/**
 * Lance une partie sur une map.
 * @returns {{ok:boolean, reason?:string}}
 */
export function start(playerId, courseRef, nowMs, options) {
  const target = courseRef || store.firstCourse();
  if (!target) return { ok: false, reason: "no course defined" };
  if (!target.holes || !target.holes.length) {
    return { ok: false, reason: "course \"" + target.name + "\" has no holes" };
  }
  const firstHole = target.holes[0];
  if (!course.validHole(firstHole)) {
    return { ok: false, reason: "hole 1 of \"" + target.name + "\" has no valid tee or hole" };
  }

  stop(playerId);

  /* `holeIndex` : le bouton « Hole 7 » du Shop démarre au trou 7, et la partie
   * continue ensuite jusqu'au 14 comme d'habitude. */
  const round = createRound(target.id, nowMs, options && options.holeIndex);
  const session = {
    playerId,
    course: target,
    round,
    state: "playing",
    ballId: null,
    restTicks: 0,
    cruise: 0,
    /* Le roulement en cours : { floor, loss } tant que le club entretient la
     * vitesse de la balle après l'atterrissage (voir `rollPlan`), sinon null. */
    roll: null,
    /* Le club du dernier coup : c'est lui qui décide du roulement. */
    rollClub: null,
    /* Ticks de grâce après un coup (voir `strike`). */
    launchTicks: 0,
    moving: false,
    lastSafe: null,
    token: ++tokenCounter,
    holeToken: 0,
    spawnAttempts: 0,
    /* Practice mode: no capture, no score, no record. See `tutorial.js`. */
    tutorial: !!(options && options.tutorial),
    /* Manche de validation : elle fixe le par de la map en la jouant. */
    validation: !!(options && options.validation),
    /* La course dont cette manche fait partie (`race.js`), 0 sinon : c'est ce
     * qui permet de rattacher une arrivée à son classement. */
    race: options && options.raceId ? Number(options.raceId) : 0,
    /* La balle est-elle en vol ? Sert à repérer l'atterrissage (herbe). */
    airborne: true,
    startedAt: nowMs,
  };
  sessions.set(playerId, session);
  placeOnHole(session, nowMs);
  /* Les clubs n'existent QUE pendant une partie : ils arrivent au départ et
   * repartent à l'arrêt (voir `stop` et `finish`). */
  const bag = clubs.giveMissing(playerId);
  if (bag > 0) {
    hud.info(playerId, [
      chatText("Clubs: ", hud.COLOURS.good),
      chatText("Putter, Iron, Driver, Wedge", hud.COLOURS.stroke),
      chatText(" — hold one to swing.", hud.COLOURS.info),
    ]);
  }
  for (let i = 0; i < startListeners.length; i++) {
    try {
      startListeners[i](session);
    } catch (_) {}
  }
  refreshSidebar(session);
  return { ok: true, session };
}

/**
 * Réécrit le panneau de droite du joueur : le titre, sa manche (ou l'indication
 * grise hors partie) et le vent. Appelé quand ce qu'il affiche change — départ,
 * coup, trou, abandon — jamais à chaque tick.
 */
function refreshSidebar(session) {
  if (!session || !session.playerId) return;
  hud.showSidebar(session.playerId, wind.state());
}

/**
 * PRATIQUE : poser un trou là où le joueur se tient.
 *
 * La pratique n'a pas de départ : la balle naît aux pieds du joueur, et il
 * joue où il veut. Il lui manquait une FIN. Ce geste la donne — le bloc sous
 * ses pieds devient le trou, la flèche le montre, et la balle s'y rentre comme
 * sur une map. Il peut le déplacer autant de fois qu'il veut : le compte des
 * coups repart de zéro à chaque pose, et la balle reste où elle est.
 *
 * @returns {{ok:boolean, reason?:string, hole?:number[]}}
 */
export function placePracticeHole(playerId) {
  const session = sessions.get(playerId);
  if (!session || !session.tutorial) return { ok: false, reason: "not practice" };
  const hole = currentHole(session.round, session.course);
  if (!hole) return { ok: false, reason: "no hole" };
  const standing = course.standingSurface(playerId, 6);
  if (!standing) return { ok: false, reason: "no ground" };

  hole.hole = [standing[0], standing[1], standing[2]];
  session.practiceHole = true;
  /* Nouveau trou, nouveau compte : les coups d'avant visaient autre chose. */
  session.round.current = 0;
  session.lastSafe = null;

  const centre = course.holeCentre(hole);
  if (centre) {
    hud.directionArrow(playerId, hud.HOLE_ARROW_ID, centre, "Hole", identity.colourOf(playerId), false);
  }
  refreshArrow(session);
  refreshSidebar(session);
  /* Pas de ligne dans le chat : le clic vient du Shop, la réponse aussi (le
   * retour d'un bouton ne noie pas les coups). */
  return { ok: true, hole: hole.hole, distance: distanceToBall(session, centre || hole.hole) };
}

/**
 * La distance entre la BALLE et un point : c'est la seule qui compte pour un
 * trou de pratique (« 12 blocks from your ball »), pas celle du joueur.
 */
function distanceToBall(session, point) {
  if (!point || !session.ballId) return null;
  let pos = null;
  try {
    pos = api.getPosition(session.ballId);
  } catch (_) {}
  if (!pos) return null;
  return Math.round(distanceXZ(pos, point));
}

/** PRATIQUE : retirer le trou posé (la balle redevient une balle libre). */
export function clearPracticeHole(playerId) {
  const session = sessions.get(playerId);
  if (!session || !session.tutorial || !session.practiceHole) return { ok: false, reason: "no hole" };
  session.practiceHole = false;
  hud.clearDirectionArrow(playerId, hud.HOLE_ARROW_ID);
  refreshSidebar(session);
  return { ok: true };
}

/** Abandonne la partie (et supprime la balle). */
export function stop(playerId) {
  const session = sessions.get(playerId);
  if (!session) return false;
  sessions.delete(playerId);
  session.state = "stopped";
  /* La course apprend l'abandon avant que la balle ne disparaisse : elle a
   * encore besoin de savoir qui c'était. */
  for (let i = 0; i < stopListeners.length; i++) {
    try {
      stopListeners[i](session);
    } catch (_) {}
  }
  if (session.ballId) balls.despawn(session.ballId);
  session.ballId = null;
  /* Hors partie, pas de clubs : l'inventaire redevient celui du constructeur. */
  clubs.removeAll(playerId);
  hud.clearGroundArrow(playerId);
  hud.clearDirectionArrow(playerId, hud.HOLE_ARROW_ID);
  refreshSidebar(session);
  return true;
}

/** Les joueurs en cours de partie : seuls eux reçoivent les particules. */
export function playingPlayerIds() {
  const ids = [];
  sessions.forEach(function (session) {
    if (session.state === "playing") ids.push(session.playerId);
  });
  return ids;
}

/**
 * Le joueur qui joue cette map **seul**, ou null.
 *
 * Une map qu'un joueur joue seul n'est à personne d'autre : sa case disparaît
 * du Shop des autres (`shop.js`) et personne d'autre ne peut la lancer
 * (`actions.startCourse`, `race.open`). Une manche de compétition, elle, n'est
 * pas « seul » : elle a son `race`, et les autres coureurs sont chez eux.
 */
export function soloPlayerOn(courseId) {
  let found = null;
  sessions.forEach(function (current) {
    if (found || current.state !== "playing") return;
    if (current.race || current.tutorial) return;
    if (current.course && current.course.id === courseId) found = current.playerId;
  });
  return found;
}

export function activeCount() {
  let count = 0;
  sessions.forEach(function (session) {
    if (session.state === "playing") count++;
  });
  return count;
}

/* ------------------------------------------------------------------ *
 * Installation d'un trou
 * ------------------------------------------------------------------ */

function placeOnHole(session, nowMs) {
  const hole = currentHole(session.round, session.course);
  if (!course.validHole(hole)) {
    hud.plainError(session.playerId, chatText("Invalid hole: check the tee and hole coordinates.", "#ff5555"));
    stop(session.playerId);
    return;
  }

  session.round.holeStartedMs = nowMs;
  /* The HUD chevron persists on the client until cleared: a player who starts
   * another hole must not keep the previous one. It points at the HOLE of the
   * hole being played — the end of this parkour, never the next one. */
  hud.clearDirectionArrow(session.playerId, hud.HOLE_ARROW_ID);
  session.restTicks = 0;
  session.cruise = 0;
  session.roll = null;
  session.moving = false;
  session.spawnAttempts = 0;
  session.holeToken++;

  if (session.ballId) {
    balls.despawn(session.ballId);
    session.ballId = null;
  }

  const spawn = course.teeSpawn(hole);
  session.lastSafe = spawn.slice();
  /* Demander le chunk AVANT d'y déposer le joueur : un chunk non chargé fait
   * tomber le joueur dans le vide le temps qu'il arrive. */
  chunks.touch(spawn[0], spawn[1], spawn[2]);
  try {
    api.setPosition(session.playerId, spawn[0], spawn[1], spawn[2]);
  } catch (_) {}

  spawnBall(session);
  /* Hors pratique : une flèche vers le trou qu'on joue. C'est la seule chose
   * que la flèche indique — la fin de CE parcours. */
  if (!session.tutorial) {
    hud.directionArrow(session.playerId, hud.HOLE_ARROW_ID, course.holeCentre(hole), "Hole", identity.colourOf(session.playerId), false);
  }
  if (session.tutorial) {
    hud.tutorialStart(session.playerId);
    return;
  }
  hud.holeStart(
    session.playerId,
    hole,
    session.round.holeIndex,
    holeCount(session.course),
    session.course.name,
    distanceXZ(spawn, course.holeCentre(hole)),
  );
}

/** The name tag of a ball: owner, hole, strokes. It is the only identity a
 * white ball carries, so it is written on every change. */
function labelOf(session) {
  const hole = currentHole(session.round, session.course);
  const count = holeCount(session.course);
  const strokes = session.round.current;
  let subtitle = "Hole " + (session.round.holeIndex + 1) + "/" + count + " · " + strokes + " stroke" + (strokes === 1 ? "" : "s");
  /* Chaque module inscrit peut ajouter son morceau (une course y met la
   * place). Un hook qui casse ne casse pas l'étiquette. */
  for (let i = 0; i < labelHooks.length; i++) {
    let part = "";
    try {
      part = labelHooks[i](session) || "";
    } catch (_) {
      part = "";
    }
    if (part) subtitle += " · " + part;
  }
  return { name: playerName(session.playerId), subtitle };
}

/** Keep the ground arrow of the owner pointing at their ball. The arrow is a
 * client option: only that player sees it, in their own colour. */
export function refreshArrow(session) {
  if (!session || session.state !== "playing" || !session.ballId) {
    if (session) hud.clearGroundArrow(session.playerId);
    return false;
  }
  let pos = null;
  try {
    pos = api.getPosition(session.ballId);
  } catch (_) {}
  if (!pos) return false;
  return hud.groundArrow(session.playerId, balls.colourOf(session.ballId), pos);
}

function spawnBall(session) {
  const hole = currentHole(session.round, session.course);
  if (!hole) return;

  /* Un chunk non chargé ne renvoie pas « Air » mais « Unloaded » : la balle
   * refuserait de naître dans de l'air parfaitement vide. On demande le chunk
   * et on réessaie deux ticks plus tard, sans compter d'échec. */
  /* La balle naît autour du DÉPART, pas du trou : c'est ce chunk-là qu'il faut. */
  const anchor = hole.tee;
  if (anchor && !chunks.isLoaded(anchor[0], anchor[1], anchor[2])) {
    chunks.touch(anchor[0], anchor[1], anchor[2]);
    const token = session.token;
    afterTicks(function () {
      const current = sessions.get(session.playerId);
      if (!current || current.token !== token || current.state !== "playing") return;
      spawnBall(current);
    }, 2);
    return;
  }

  /* A random point in a circle around the tee, always in air (see
   * `course.randomBallSpawn`). The ball is never right under the player's
   * feet, so every hole starts with a walk — and with an arrow to follow. */
  const spawn = course.randomBallSpawn(hole, Number(settings().ballSpawnRadius) || 0);
  if (!spawn) return;

  const label = labelOf(session);
  const ballId = balls.spawn(spawn[0], spawn[1], spawn[2], session.playerId, label.name, label.subtitle);
  if (ballId) {
    session.ballId = ballId;
    session.cruise = 0;
    session.roll = null;
    session.restTicks = 0;
    session.moving = false;
    /* The last safe spot is where the BALL is, not where the player is: the
     * ball is scattered around the tee, and a penalty must not teleport it
     * back to the middle of the tee — that would be a free better lie. */
    session.lastSafe = [spawn[0], spawn[1], spawn[2]];
    refreshArrow(session);
    return;
  }

  session.spawnAttempts++;
  if (session.spawnAttempts > 4) {
    hud.plainError(session.playerId, chatText("Could not spawn the ball (lobby mob limit?).", "#ff5555"));
    stop(session.playerId);
    return;
  }
  const token = session.token;
  afterTicks(function () {
    const current = sessions.get(session.playerId);
    if (!current || current.token !== token || current.state !== "playing") return;
    spawnBall(current);
  }, 6);
}

/* ------------------------------------------------------------------ *
 * Frappe
 * ------------------------------------------------------------------ */

/**
 * La balle DU JOUEUR, si elle est à portée de frappe.
 *
 * C'est la porte du coup : on ne charge que debout près de sa propre balle.
 * Frapper la balle d'un adversaire reste possible (`nearestBall`), mais
 * seulement depuis sa balle — c'est ce qui oblige à courir après son coup au
 * lieu de taper celle du voisin depuis l'autre bout du green.
 *
 * @returns {{ballId:string, distance:number}|null}
 */
export function ownBallInReach(playerId) {
  const session = sessions.get(playerId);
  if (!session || session.state !== "playing" || !session.ballId) return null;
  if (!balls.exists(session.ballId)) return null;
  let playerPos = null;
  let ballPos = null;
  try {
    playerPos = api.getPosition(playerId);
    ballPos = api.getPosition(session.ballId);
  } catch (_) {
    return null;
  }
  if (!playerPos || !ballPos) return null;
  const range = Math.max(1, Number(settings().hitRange) || 5);
  const distance = distance3(playerPos, ballPos);
  if (distance > range) return null;
  return { ballId: session.ballId, distance };
}

/**
 * La balle la plus proche que ce joueur peut frapper.
 * Le sien compte, mais aussi celui des autres : c'est la règle du jeu — on
 * peut envoyer la balle d'un adversaire au fond d'un bunker.
 * @returns {{session:object, ballId:string, distance:number}|null}
 */
export function nearestBall(playerId) {
  let playerPos = null;
  try {
    playerPos = api.getPosition(playerId);
  } catch (_) {
    return null;
  }
  if (!playerPos) return null;

  const range = Math.max(1, Number(settings().hitRange) || 5);
  let best = null;
  sessions.forEach(function (session) {
    if (session.state !== "playing" || !session.ballId) return;
    if (!balls.exists(session.ballId)) return;
    let pos = null;
    try {
      pos = api.getPosition(session.ballId);
    } catch (_) {
      return;
    }
    if (!pos) return;
    const distance = distance3(playerPos, pos);
    if (distance > range) return;
    const own = session.playerId === playerId ? -0.5 : 0;
    if (!best || distance + own < best.sortKey) {
      best = { session, ballId: session.ballId, distance, sortKey: distance + own };
    }
  });
  return best;
}

/**
 * Frappe une balle.
 * Le coup est compté au PROPRIÉTAIRE de la balle, même si c'est un adversaire
 * qui l'a poussée : c'est sa balle, c'est son score.
 */
export function strike(playerId, target, power, nowMs, club) {
  if (!target) return { ok: false, reason: "no ball in reach" };
  const chosen = club || clubs.byId(null);
  const session = target.session;
  if (!session || session.state !== "playing") return { ok: false, reason: "that ball is not in play" };

  let velocity = [0, 0, 0];
  try {
    velocity = api.getVelocity(target.ballId) || [0, 0, 0];
  } catch (_) {
    velocity = [0, 0, 0];
  }
  if (speedOf(velocity) > Math.max(2, (Number(settings().restSpeed) || 0.6) * 3)) {
    return { ok: false, reason: "the ball is still moving" };
  }

  let dir = null;
  try {
    const info = api.getPlayerFacingInfo(playerId);
    dir = info && info.dir ? info.dir : null;
  } catch (_) {
    dir = null;
  }
  if (!dir) return { ok: false, reason: "aim unavailable" };

  /* Le club décide de tout : vitesse, arc, et dispersion. `clubTuning` part
   * des réglages du monde pour qu'un `/gr set maxSpeed` reste global. */
  const tuning = clubTuning(settings(), chosen);
  const aim = applyScatter(dir, chosen ? chosen.scatter : 0);
  const shot = launchVelocity(aim, clamp(power, 0, 1), tuning);
  try {
    api.setVelocity(target.ballId, shot.vx, shot.vy, shot.vz);
  } catch (error) {
    report(error);
    return { ok: false, reason: "the engine refused the velocity" };
  }

  addStroke(session.round);
  refreshSidebar(session);
  /* Le nom de la balle porte le score : les adversaires voient l'avancement
   * sans qu'aucun menu ne s'ouvre. */
  const label = labelOf(session);
  balls.setLabel(target.ballId, label.name, label.subtitle);
  refreshArrow(session);
  session.moving = true;
  session.restTicks = 0;
  session.cruise = 0;
  session.roll = null;
  session.rollClub = chosen;
  /* Deux ticks de grâce après le coup : le temps que la balle quitte vraiment
   * le sol (elle est encore posée au tick du coup, même pour un drive). Passé
   * ce délai, le premier contact est l'ATTERRISSAGE — et pour un putt, qui ne
   * décolle jamais d'un millimètre, c'est ce contact-là qui fait rouler la
   * balle (voir le roulement, plus bas). Sans ces deux ticks, un drive perdait
   * 60 % de sa vitesse au départ, dans l'herbe où il était encore posé. */
  session.launchTicks = 2;

  const hole = currentHole(session.round, session.course);
  let ballPos = null;
  try {
    ballPos = api.getPosition(target.ballId);
  } catch (_) {}

  hud.sound(playerId, "hit1", 1, 1.1);
  if (session.playerId !== playerId) {
    /* Coup sur la balle d'un autre : les deux joueurs doivent le savoir. */
    hud.shot(playerId, session.round.current, power, shot, course.distanceToHole(ballPos, hole), chosen && chosen.name);
    sayChat(session.playerId, [
      chatText("Your ball was hit by " + playerName(playerId) + " ", "#ffaa33"),
      chatText("· +1 stroke (" + session.round.current + ")", "#bbbbbb"),
    ]);
    refreshArrow(session);
    hud.sound(session.playerId, "beep", 0.6, 1.6);
  } else {
    hud.shot(playerId, session.round.current, power, shot, course.distanceToHole(ballPos, hole), chosen && chosen.name);
  }

  return { ok: true, session, shot };
}

/**
 * Ramène la balle aux pieds du joueur, avec un coup de pénalité.
 * Sert quand la balle est coincée dans un endroit d'où elle ne sortira pas
 * (sous un escalier, dans un trou de construction) : plutôt que de laisser un
 * joueur bloqué, il paie un coup et rejoue.
 */
/**
 * Ramène la balle aux pieds du joueur, pour un coup de pénalité.
 *
 * Refusé quand le joueur est **trop près du trou** : sinon on marche jusqu'au
 * drapeau, on presse le bouton, et la balle est à deux blocs du trou pour un
 * seul coup. La distance minimale est `bringMinHoleDistance` (2 blocs).
 *
 * @returns {{ok:boolean, reason?:"no-round"|"hole"}}
 */
export function bringBallToPlayer(playerId) {
  const session = sessions.get(playerId);
  if (!session || session.state !== "playing") return { ok: false, reason: "no-round" };
  let pos = null;
  try {
    pos = api.getPosition(playerId);
  } catch (_) {
    return { ok: false, reason: "no-round" };
  }
  if (!pos) return { ok: false, reason: "no-round" };

  const hole = currentHole(session.round, session.course);
  const minDistance = Math.max(0, Number(settings().bringMinHoleDistance) || 0);
  if (hole && minDistance > 0 && course.distanceToHole(pos, hole) < minDistance) {
    return { ok: false, reason: "hole" };
  }

  addPenalty(session.round);
  respawnAt(session, [pos[0], pos[1], pos[2]]);
  return { ok: true };
}

/* ------------------------------------------------------------------ *
 * La boucle
 * ------------------------------------------------------------------ */

let tickCounter = 0;

export function onTick(nowMs) {
  if (sessions.size === 0) return;
  /* Toutes les deux secondes : une session dont le joueur n'est plus dans le
   * lobby est supprimée. Sans ça, un départ brutal laisse une balle fantôme
   * que personne ne peut plus frapper. */
  tickCounter++;
  if (tickCounter % 10 === 0) rescueFallingPlayers();
  /* The arrow follows the ball, and the player walks: redraw it twice a
   * second so it does not lag behind a moving target. */
  if (tickCounter % 10 === 0) {
    sessions.forEach(function (session) {
      try {
        refreshArrow(session);
      } catch (_) {}
    });
  }
  if (tickCounter % 40 === 0) {
    sessions.forEach(function (session, playerId) {
      try {
        if (typeof api.playerIsInGame === "function" && !api.playerIsInGame(playerId)) stop(playerId);
      } catch (_) {}
    });
  }
  const list = Array.from(sessions.values());
  for (let i = 0; i < list.length; i++) {
    try {
      tickSession(list[i], nowMs);
    } catch (error) {
      report(error);
    }
  }
}

function tickSession(session, nowMs) {
  if (session.state !== "playing") return;
  if (!session.ballId) return;

  if (!balls.exists(session.ballId)) {
    /* Le moteur a retiré la balle (trop loin, nettoyage) : on la remet au
     * dernier point sûr, sans pénalité — ce n'est pas la faute du joueur. */
    hud.lostBall(session.playerId);
    respawnAt(session, session.lastSafe);
    return;
  }

  const hole = currentHole(session.round, session.course);
  const config = settings();
  let pos = null;
  let velocity = null;
  try {
    pos = api.getPosition(session.ballId);
    velocity = api.getVelocity(session.ballId) || [0, 0, 0];
  } catch (_) {
    return;
  }
  if (!pos) return;

  const speed = speedOf(velocity);
  const centre = course.holeCentre(hole);
  const ground = course.groundUnder(pos);
  const material = materialOf(ground, TERRAIN);

  /* Posée ou en vol ? `groundUnder` lit 0.4 bloc sous le centre de la balle :
   * en l'air, c'est de l'air. Le premier tick posé après un vol est un
   * ATTERRISSAGE — c'est le moment où l'herbe prend sa vitesse. */
  const grounded = !!ground && ground !== "Air" && ground !== "Unloaded";
  let landed = false;
  if (session.launchTicks > 0) {
    /* Juste après le coup : le sol sous la balle n'est pas un atterrissage,
     * c'est encore le départ — sauf si elle n'a jamais décollé (putt), et là
     * c'est bien le contact qui compte. */
    session.launchTicks--;
    landed = grounded && session.launchTicks === 0;
  } else {
    landed = grounded && session.airborne;
  }
  session.airborne = !grounded;

  /* Piège : eau ou lave sous la balle. */
  if (material && material.hazard) {
    penalise(session, material.hazard);
    return;
  }

  /* Chute sous le niveau du trou : la balle est perdue. */
  const floorY = hole && Array.isArray(hole.hole) ? hole.hole[1] : pos[1];
  if (pos[1] < floorY - Math.max(3, Number(config.fallDepth) || 12)) {
    penalise(session, "fall");
    return;
  }

  /* Le trou, avant tout le reste : une balle qui arrive doucement dedans ne
   * doit pas être déclarée « arrêtée » à côté.
   *
   * En PRATIQUE, il n'y a pas de trou… sauf si le joueur en a posé un
   * (`placePracticeHole`) : là, la balle se rentre exactement comme ailleurs,
   * sans départ et sans parcours — c'est le joueur qui a choisi la fin. */
  if (centre && (!session.tutorial || session.practiceHole)) {
    const distance = distance3(pos, centre);
    if (distance <= Math.max(0.5, Number(config.captureRadius) || 1.8) && speed <= Math.max(0.5, Number(config.captureSpeed) || 3.5)) {
      sink(session, nowMs);
      return;
    }
  }

  /* Une balle qui ROULE reste « en mouvement » même quand le moteur l'a déjà
   * presque arrêtée : c'est le roulement du club qui la fait avancer (voir
   * plus bas). Sans ça, une friction de serveur un peu vive coupait le
   * roulement au bout d'une seconde. */
  const restSpeed = Math.max(0.05, Number(config.restSpeed) || 0.6);
  const rollingOn = grounded && session.roll ? Number(session.roll.floor) || 0 : 0;
  if (speed > restSpeed || rollingOn > restSpeed) {
    session.moving = true;
    session.restTicks = 0;
    const reaction = reactToTerrain(
      { vx: velocity[0], vy: velocity[1], vz: velocity[2] },
      material,
      config,
      session.cruise,
      { impact: landed },
    );
    session.cruise = reaction.cruise;

    /* Le ROULEMENT : à l'atterrissage, le club décide de la vitesse que la
     * balle garde en continuant — le putter la fait rouler très loin, le wedge
     * presque pas (voir `CLUBS`). Le moteur freine ; on lui rend la vitesse
     * qu'il a ôtée, tick après tick, jusqu'à ce que le roulement s'éteigne. Le
     * sable et la glace ont leur propre physique : pas de roulement chez eux. */
    let rx = reaction.vx;
    let rz = reaction.vz;
    let rolled = false;
    if (landed) {
      const horizontal = Math.sqrt(reaction.vx * reaction.vx + reaction.vz * reaction.vz);
      session.roll = rollsOn(material) ? rollPlan(horizontal, session.rollClub, TICK_SECONDS) : null;
    } else if (!grounded) {
      session.roll = null;
    }
    /* Entrée dans un bunker (ou sur la glace) en roulant : le roulement
     * s'arrête là — le sable arrête la balle, il ne la pousse pas. */
    if (session.roll && !rollsOn(material)) session.roll = null;
    if (grounded && session.roll) {
      const next = rollNext(session.roll, TICK_SECONDS);
      session.roll = next;
      const floor = next ? next.floor : 0;
      const flat = Math.sqrt(rx * rx + rz * rz);
      const keep = Math.max(0.05, Number(config.restSpeed) || 0.6);
      if (floor > keep && flat > 0.01 && flat < floor) {
        const scale = floor / flat;
        rx *= scale;
        rz *= scale;
        rolled = true;
      }
    }

    /* Le vent ne pousse que la balle en l'air, et d'autant plus qu'elle est
     * haute : la hauteur est mesurée au-dessus de la dernière position de
     * repos (le sol local). Une balle qui roule ne dévie donc pas. */
    const reference = session.lastSafe && Number.isFinite(session.lastSafe[1]) ? session.lastSafe[1] : pos[1];
    const altitude = Math.max(0, pos[1] - reference);
    const drifted = driftByWind(
      { vx: rx, vy: reaction.vy, vz: rz },
      wind.vector(),
      WIND,
      altitude,
      TICK_SECONDS,
    );

    if (reaction.changed || rolled || drifted.changed) {
      try {
        api.setVelocity(session.ballId, drifted.vx, drifted.vy, drifted.vz);
      } catch (_) {}
    }
    return;
  }

  session.restTicks++;
  if (session.restTicks < Math.max(1, Number(config.restTicks) || 8)) return;
  if (!session.moving) return;

  session.moving = false;
  onRest(session, pos, hole, nowMs);
}

function onRest(session, pos, hole, nowMs) {
  /* Une balle arrêtée DANS un arbre (feuilles ou tronc) est reposée sur le sol
   * le plus proche : personne ne peut jouer depuis l'intérieur d'une cime, et
   * la balle y resterait coincée jusqu'à la fin du trou. */
  if (course.inTree(pos)) {
    const spot = course.freeBallSpot(pos);
    if (spot) {
      try {
        api.setVelocity(session.ballId, 0, 0, 0);
        api.setPosition(session.ballId, spot[0], spot[1], spot[2]);
      } catch (_) {}
      pos = spot;
      hud.info(session.playerId, chatText("Ball dropped out of the tree.", hud.COLOURS.info));
    }
  }
  session.lastSafe = [pos[0], pos[1], pos[2]];
  session.cruise = 0;
  session.roll = null;

  if (session.round.current > 0) {
    if (session.tutorial) hud.tutorialRest(session.playerId, session.round.current);
    else hud.ballResting(session.playerId, session.round.current, course.distanceToHole(pos, hole), hole && hole.par);
  }

  /* Et on ne téléporte PAS le joueur. Rejoindre sa balle à pied est une
   * partie du jeu : c'est ce qui fait qu'un coup trop long se paie, et ce qui
   * permet de gêner un adversaire en lui coupant la route. Le joueur sait où
   * aller : sa flèche au sol suit la balle. */
}

/**
 * Rattrape un joueur passé sous le parcours (chute dans le vide, trou dans le
 * sol, téléportation ratée). Sans ça, il reste à y = -400 à regarder sa balle.
 * Un appel toutes les 10 ticks : le coût est négligeable et la chute, elle,
 * dure moins d'une seconde.
 */
function rescueFallingPlayers() {
  const config = settings();
  sessions.forEach(function (session) {
    if (session.state !== "playing") return;
    /* En pratique, il n'y a pas de parcours dont on puisse tomber : le trou
     * posé par le joueur peut être très haut au-dessus de lui, ce qui ferait
     * croire à une chute. On ne le ramasse donc jamais en pratique. */
    if (session.tutorial) return;
    const hole = currentHole(session.round, session.course);
    if (!hole || !Array.isArray(hole.hole)) return;
    let pos = null;
    try {
      pos = api.getPosition(session.playerId);
    } catch (_) {
      return;
    }
    if (!pos) return;
    if (pos[1] > hole.hole[1] - Math.max(8, (Number(config.fallDepth) || 12) * 2)) return;
    const stand = course.safeStand(session.lastSafe) || course.teeSpawn(hole);
    if (!stand) return;
    try {
      api.setPosition(session.playerId, stand[0], stand[1] + 1, stand[2]);
      hud.info(session.playerId, chatText("You fell off the course: back to the last safe spot.", "#bbbbbb"));
    } catch (_) {}
  });
}

/* ------------------------------------------------------------------ *
 * Pénalités, trou, fin de parcours
 * ------------------------------------------------------------------ */

function respawnAt(session, position) {
  if (session.ballId) balls.despawn(session.ballId);
  session.ballId = null;
  session.moving = false;
  session.restTicks = 0;
  session.cruise = 0;
  session.roll = null;

  const hole = currentHole(session.round, session.course);
  const target = position || course.ballSpawn(hole) || [0, 64, 0];
  const label = labelOf(session);
  const ballId = balls.spawn(target[0], target[1] + 0.3, target[2], session.playerId, label.name, label.subtitle);
  if (ballId) {
    session.ballId = ballId;
    refreshArrow(session);
    return true;
  }
  session.spawnAttempts++;
  const token = session.token;
  afterTicks(function () {
    const current = sessions.get(session.playerId);
    if (!current || current.token !== token || current.state !== "playing") return;
    respawnAt(current, position);
  }, 6);
  return false;
}

function penalise(session, kind) {
  addPenalty(session.round);
  hud.hazard(session.playerId, kind, session.round.current);
  const target = session.lastSafe || course.ballSpawn(currentHole(session.round, session.course));
  respawnAt(session, target);
}

function sink(session, nowMs) {
  /* PRATIQUE : pas de parcours à avancer, pas de par à comparer — juste un
   * trou qui se rentre, un compte, et la balle qui revient aux pieds. */
  if (session.practiceHole) return sinkPractice(session);

  const hole = currentHole(session.round, session.course);
  session.state = "sinking";
  session.holeToken++;
  hud.clearGroundArrow(session.playerId);
  const token = session.holeToken;

  let pos = null;
  try {
    pos = session.ballId ? api.getPosition(session.ballId) : null;
  } catch (_) {}

  const centre = course.holeCentre(hole);
  if (session.ballId) {
    try {
      api.setVelocity(session.ballId, 0, 0, 0);
    } catch (_) {}
    if (centre) {
      try {
        api.setPosition(session.ballId, centre[0], centre[1], centre[2]);
      } catch (_) {}
    }
  }

  const result = completeHole(session.round, hole && hole.par);
  const sum = totals(session.round, session.course, nowMs);
  if (result) {
    hud.sunk(session.playerId, result, sum, session.round.holeIndex, holeCount(session.course));
  }

  /* Le trou suivant n'arrive pas dans le même tick : la balle doit être vue
   * dans le trou avant de disparaître. */
  afterTicks(function () {
    const current = sessions.get(session.playerId);
    /* `holeToken` et non `token` : c'est le trou qui change entre-temps, pas
     * la partie. Comparer au jeton de partie laissait le rappel se déclencher
     * pour un autre trou — ou jamais. */
    if (!current || current.holeToken !== token || current.state !== "sinking") return;
    nextHole(current);
  }, 34);
}

/**
 * PRATIQUE : la balle est dans le trou posé par le joueur.
 *
 * Rien à valider, rien à comparer : on annonce le nombre de coups, on laisse
 * voir la balle dans le trou (trente-quatre ticks, comme un vrai trou), puis
 * elle revient **aux pieds du joueur** — il n'y a pas de départ, donc c'est
 * d'ici qu'il repart, et le trou reste où il l'a mis. Le compte repart de zéro.
 */
function sinkPractice(session) {
  const hole = currentHole(session.round, session.course);
  const strokes = Math.max(0, Number(session.round.current) || 0);
  session.state = "sinking";
  session.holeToken++;
  hud.clearGroundArrow(session.playerId);
  const token = session.holeToken;

  const centre = course.holeCentre(hole);
  if (session.ballId) {
    try {
      api.setVelocity(session.ballId, 0, 0, 0);
      if (centre) api.setPosition(session.ballId, centre[0], centre[1], centre[2]);
    } catch (_) {}
  }
  hud.practiceSunk(session.playerId, strokes);

  afterTicks(function () {
    const current = sessions.get(session.playerId);
    if (!current || current.holeToken !== token || current.state !== "sinking") return;
    current.state = "playing";
    current.round.current = 0;
    current.moving = false;
    current.restTicks = 0;
    current.cruise = 0;
    current.roll = null;
    /* La balle revient aux pieds : en pratique, le joueur est son propre
     * départ, et il reste où il est. */
    const feet = ballAtFeet(current);
    if (feet) {
      respawnAt(current, feet);
      current.lastSafe = [feet[0], feet[1], feet[2]];
    } else {
      respawnAt(current, null);
    }
    refreshSidebar(current);
  }, 34);
}

/** Un point d'air autour des pieds du joueur : là où la balle de pratique naît. */
function ballAtFeet(session) {
  const standing = course.standingSurface(session.playerId, 6);
  if (!standing) return null;
  const fake = { tee: standing, hole: standing, par: 0 };
  return course.randomBallSpawn(fake, Number(settings().ballSpawnRadius) || 0);
}

function nextHole(session) {
  session.state = "playing";
  const hasNext = advanceHole(session.round, session.course);
  if (hasNext) {
    placeOnHole(session, Date.now());
    refreshSidebar(session);
  } else {
    finish(session);
  }
}

/**
 * La manche de validation d'une map : son par est celui qu'elle vient de coûter,
 * moins un coup. Le par de CHAQUE trou est recalé sur la manche, donc le total
 * de la map vaut bien `coups - 1` — et la carte de score affiche +1.
 *
 * Une manche qui n'a pas joué tous les trous ne dit rien du par des autres :
 * dans ce cas on ne touche à rien (les pars provisoires restent).
 *
 * @returns {boolean} vrai si les pars ont été écrits
 */
function validateRound(session) {
  const courseRef = store.findCourse(session.course.id);
  /* La map a pu être supprimée pendant la manche : on ne réécrit rien. */
  if (!courseRef || !Array.isArray(courseRef.holes) || !courseRef.holes.length) return false;
  if (!store.owns(courseRef, session.playerId)) return false;
  const played = session.round.strokes || [];
  if (played.length !== courseRef.holes.length) return false;
  const pars = parsFromStrokes(played.map(function (entry) { return entry.strokes; }));
  if (pars.length !== courseRef.holes.length) return false;
  if (!store.setCoursePars(courseRef, pars)) return false;
  /* La carte de score du joueur suit : chaque trou porte le par qu'il vient de
   * recevoir, donc l'écart affiché est le vrai. */
  for (let i = 0; i < played.length; i++) {
    played[i].par = pars[i];
    played[i].diff = played[i].strokes - pars[i];
  }
  store.saveOwnMaps(session.playerId);
  return true;
}

function finish(session) {
  const nowMs = Date.now();
  /* AVANT les totaux : le par de la map devient celui de la manche, et la carte
   * de score doit afficher le parcours tel qu'il est désormais. */
  const validated = session.validation ? validateRound(session) : false;
  const sum = totals(session.round, session.course, nowMs);
  session.state = "finished";
  /* Le parcours est fini : la partie est finie, donc les clubs rangés. */
  clubs.removeAll(session.playerId);
  hud.clearGroundArrow(session.playerId);
  if (session.ballId) {
    balls.despawn(session.ballId);
    session.ballId = null;
  }

  const name = playerName(session.playerId);
  const best = store.recordPersonalBest(session.playerId, session.course.id, name, sum.timeMs, sum.strokes);
  store.addResult({
    playerId: session.playerId,
    name,
    courseId: session.course.id,
    courseName: session.course.name,
    timeMs: sum.timeMs,
    strokes: sum.strokes,
    toPar: sum.toPar,
  });

  hud.finished(session.playerId, session.round, session.course, sum, best);
  hud.finishAnnounce(name, session.course.name, sum, best, identity.colourOf(session.playerId));

  /* Le parcours est fini, et c'est tout : on ne pousse personne vers le
   * parcours suivant. La flèche du trou qu'on vient de finir s'en va avec la
   * dernière balle (voir plus haut). */
  hud.clearDirectionArrow(session.playerId, hud.HOLE_ARROW_ID);

  /* Map validée : une ligne, le par qu'elle vient de prendre. */
  if (validated) {
    hud.info(session.playerId, chatText("Par set to " + sum.par + ".", hud.COLOURS.info));
  }
  /* Le Shop s'est inscrit ici : la case d'une map affiche son par, et il vient
   * de changer. */
  if (finishHook) {
    try {
      finishHook(session, sum);
    } catch (_) {}
  }
  for (let i = 0; i < finishListeners.length; i++) {
    try {
      finishListeners[i](session, sum);
    } catch (_) {}
  }
}

/* ------------------------------------------------------------------ *
 * Diagnostic
 * ------------------------------------------------------------------ */

/** Ligne d'état pour `/gr status`. */
export function describe(playerId, nowMs) {
  const session = sessions.get(playerId);
  if (!session) return null;
  const hole = currentHole(session.round, session.course);
  let distance = 0;
  if (session.ballId) {
    try {
      const ballPos = api.getPosition(session.ballId);
      if (session.tutorial && ballPos) {
        let playerPos = null;
        try {
          playerPos = api.getPosition(playerId);
        } catch (_) {}
        distance = playerPos ? distance3(playerPos, ballPos) : 0;
      } else {
        distance = course.distanceToHole(ballPos, hole);
      }
    } catch (_) {}
  }
  const sum = totals(session.round, session.course, nowMs);
  const club = clubs.held(playerId);
  const weather = wind.state();
  return {
    course: session.course.name,
    wind: weather,
    tutorial: !!session.tutorial,
    club: club ? club.name : null,
    clubItem: club ? club.item : null,
    holeIndex: session.round.holeIndex,
    holeCount: holeCount(session.course),
    strokes: session.round.current,
    par: hole ? hole.par : 0,
    distance,
    state: session.state,
    timeMs: sum.timeMs,
    time: formatDuration(sum.timeMs),
    total: sum,
  };
}
