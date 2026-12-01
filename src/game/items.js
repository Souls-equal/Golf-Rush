/* Les items de sabotage d'une course.
 *
 * Une course entre joueurs n'a d'intérêt que si l'on peut se gêner : ce module
 * est la boîte à malice. Il ne décide RIEN de la course (qui est devant, qui
 * vise qui : c'est `src/game/race.js`) et n'applique que l'effet, sur la balle
 * du joueur visé.
 *
 * Deux familles d'items (`RACE_ITEMS` / `RACE_NATIVES` dans `config.js`) :
 *
 *   - les NATIFS de Bloxd — la potion jetable qui bouscule ce qu'elle touche,
 *     et le `Snowdash` qui fait bondir le joueur. Le moteur fait le travail :
 *     on les donne (renommés, avec leur description), et on les redonne quand
 *     le joueur les a utilisés ;
 *   - les NÔTRES — de simples articles de Shop, sans item dans l'inventaire :
 *     un clic, un effet sur la balle du coureur visé. C'est ce qui marche
 *     toujours, même quand l'API ne dit pas qu'un item a été lancé.
 *
 * Aucune de ces opérations n'écrit un bloc : on ne touche qu'à des positions et
 * des vitesses (comme `session.js` sur la balle qu'on frappe).
 */

import { RACE, RACE_ITEMS, RACE_NATIVES } from "../config.js";
import * as course from "./course.js";
import * as hud from "./hud.js";
import * as identity from "./identity.js";
import * as session from "./session.js";

/* playerId → { ammo:{id:n}, nextRefill, frozenUntil, tarredUntil, fogUntil,
 *              natives:{itemName:true} } */
const kits = new Map();

let lastError = "";

function report(error) {
  const message = error && error.message ? error.message : String(error);
  if (message === lastError) return;
  lastError = message;
  try {
    api.log("[Golf Rush] items: " + message);
  } catch (_) {}
}

function now() {
  try {
    return Date.now();
  } catch (_) {
    return 0;
  }
}

function kitOf(playerId) {
  let kit = kits.get(playerId);
  if (!kit) {
    kit = {
      ammo: {},
      nextRefill: 0,
      frozenUntil: 0,
      tarredUntil: 0,
      fogUntil: 0,
      natives: {},
    };
    kits.set(playerId, kit);
  }
  return kit;
}

export function byId(itemId) {
  for (let i = 0; i < RACE_ITEMS.length; i++) {
    if (RACE_ITEMS[i].id === itemId) return RACE_ITEMS[i];
  }
  return null;
}

export function all() {
  return RACE_ITEMS;
}

/** Ce qu'il reste au joueur, par item (`{ push: 2, … }`). */
export function ammoOf(playerId) {
  const kit = kits.get(playerId);
  return kit ? Object.assign({}, kit.ammo) : {};
}

/** La balle d'un joueur en course, ou null. */
function ballOf(playerId) {
  const current = session.get(playerId);
  if (!current || current.state !== "playing" || !current.ballId) return null;
  return current.ballId;
}

function positionOf(ballId) {
  try {
    const pos = api.getPosition(ballId);
    return Array.isArray(pos) ? pos : null;
  } catch (_) {
    return null;
  }
}

function setVelocity(ballId, velocity) {
  try {
    api.setVelocity(ballId, velocity[0], velocity[1], velocity[2]);
    return true;
  } catch (error) {
    report(error);
    return false;
  }
}

function setPosition(ballId, pos) {
  try {
    api.setPosition(ballId, pos[0], pos[1], pos[2]);
    return true;
  } catch (error) {
    report(error);
    return false;
  }
}

/* ------------------------------------------------------------------ *
 * Le kit
 * ------------------------------------------------------------------ */

/**
 * Donne (ou redonne) les items NATIFS que le joueur n'a plus. On ne remplit
 * pas au-delà de un : ce sont des objets à usage unique, et le moteur retire
 * celui qu'on lance.
 *
 * `giveItem` accepte un objet `attributes` (`customDisplayName`,
 * `customDescription`) : c'est ce qui fait qu'on tient une « Splash Knockback
 * Potion » et pas une potion anonyme, comme pour les clubs.
 */
function grantNatives(playerId, kit) {
  if (typeof api.giveItem !== "function") return 0;
  let given = 0;
  for (let i = 0; i < RACE_NATIVES.length; i++) {
    const native = RACE_NATIVES[i];
    try {
      if (typeof api.findItem === "function" && api.findItem(playerId, native.item) !== null) continue;
      const added = api.giveItem(playerId, native.item, 1, {
        customDisplayName: native.name,
        customDescription: native.description,
      });
      if (added > 0) {
        kit.natives[native.item] = true;
        given++;
      }
    } catch (error) {
      report(error);
    }
  }
  return given;
}

/** Le kit complet, au départ d'une course. */
export function giveKit(playerId, atMs) {
  if (!playerId) return 0;
  const kit = kitOf(playerId);
  let given = 0;
  for (let i = 0; i < RACE_ITEMS.length; i++) {
    const item = RACE_ITEMS[i];
    kit.ammo[item.id] = Math.max(0, RACE.maxPerItem);
    given++;
  }
  kit.nextRefill = (Number(atMs) || now()) + RACE.refillMs;
  grantNatives(playerId, kit);
  return given;
}

/**
 * Recharge : un exemplaire de chaque item rendu toutes les `refillMs`, et les
 * items natifs redonnés dès qu'ils ont servi. Appelé par `race.js` pour ses
 * coureurs seulement.
 */
export function refill(playerId, atMs) {
  const kit = kits.get(playerId);
  if (!kit) return 0;
  const at = Number(atMs) || now();
  if (at < kit.nextRefill) return 0;
  kit.nextRefill = at + RACE.refillMs;
  let given = 0;
  for (let i = 0; i < RACE_ITEMS.length; i++) {
    const item = RACE_ITEMS[i];
    const have = Number(kit.ammo[item.id]) || 0;
    if (have >= RACE.maxPerItem) continue;
    kit.ammo[item.id] = have + 1;
    given++;
  }
  grantNatives(playerId, kit);
  return given;
}

/* ------------------------------------------------------------------ *
 * Les effets
 * ------------------------------------------------------------------ */

/** Le centre du trou que joue un joueur, ou null. */
function holeCentreOf(playerId) {
  const current = session.get(playerId);
  if (!current) return null;
  const hole = current.course && current.course.holes ? current.course.holes[current.round.holeIndex] : null;
  return hole ? course.holeCentre(hole) : null;
}

/** Une case libre près d'un point, sans jamais poser la balle dans un arbre. */
function freeSpot(pos) {
  const spot = course.freeBallSpot(pos);
  if (spot) return spot;
  return pos;
}

/** Déplace une balle vers un point, en la posant sur le sol trouvé. */
function moveBall(ballId, fromPos, unitX, unitZ, blocks) {
  const target = [fromPos[0] + unitX * blocks, fromPos[1], fromPos[2] + unitZ * blocks];
  const spot = freeSpot(target);
  if (!setPosition(ballId, spot)) return false;
  setVelocity(ballId, [0, 0, 0]);
  return true;
}

/** Le vecteur unitaire horizontal qui va de `from` vers `to`. */
function unitBetween(from, to) {
  const dx = Number(to[0]) - Number(from[0]);
  const dz = Number(to[2]) - Number(from[2]);
  const length = Math.sqrt(dx * dx + dz * dz);
  if (!length) return [1, 0];
  return [dx / length, dz / length];
}

/**
 * Applique un effet. `victimId` = le joueur visé (ou l'auteur lui-même pour un
 * item personnel).
 *
 * @returns {boolean} faux quand il n'y a rien à toucher (pas de balle)
 */
function applyEffect(item, playerId, victimId) {
  const ball = ballOf(victimId);
  if (!ball) return false;
  const pos = positionOf(ball);
  if (!pos) return false;
  const centre = holeCentreOf(victimId);
  const kit = kitOf(victimId);

  switch (item.effect) {
    case "push": {
      /* Un coup de vent qui pousse la balle À L'ÉCART du trou. */
      if (!centre) return false;
      const away = unitBetween(centre, pos);
      return setVelocity(ball, [away[0] * RACE.pushSpeed, RACE.pushLift, away[1] * RACE.pushSpeed]);
    }
    case "pull": {
      /* Le gopher ramène la balle de quelques blocs vers SON départ. */
      const current = session.get(victimId);
      const hole = current && current.course && current.course.holes ? current.course.holes[current.round.holeIndex] : null;
      if (!hole || !hole.tee) return false;
      const tee = course.teeSpawn(hole);
      const back = unitBetween(pos, tee);
      return moveBall(ball, pos, back[0], back[1], RACE.pullBlocks);
    }
    case "freeze": {
      kit.frozenUntil = now() + RACE.freezeMs;
      return setVelocity(ball, [0, 0, 0]);
    }
    case "tar": {
      kit.tarredUntil = now() + RACE.tarMs;
      return true;
    }
    case "fog": {
      kit.fogUntil = now() + RACE.fogMs;
      hud.clearDirectionArrow(victimId, hud.HOLE_ARROW_ID);
      return true;
    }
    case "lift": {
      /* Sur SA propre balle : un nuage qui la porte vers le trou. */
      if (!centre) return false;
      const towards = unitBetween(pos, centre);
      return moveBall(ball, pos, towards[0], towards[1], RACE.liftBlocks);
    }
    default:
      return false;
  }
}

/**
 * Utilise un item.
 *
 * @param {string} playerId l'auteur
 * @param {string} itemId `RACE_ITEMS[].id`
 * @param {string|null} targetId le joueur visé (calculé par `race.js`)
 * @returns {{ok:boolean, reason?:string, item?:object, victim?:string}}
 */
export function use(playerId, itemId, targetId) {
  const item = byId(itemId);
  if (!item) return { ok: false, reason: "unknown" };
  const current = session.get(playerId);
  if (!current || current.state !== "playing") return { ok: false, reason: "round" };
  const kit = kitOf(playerId);
  if (!(Number(kit.ammo[item.id]) > 0)) return { ok: false, reason: "empty" };

  const victim = item.effect === "lift" ? playerId : targetId;
  if (!victim) return { ok: false, reason: "target" };
  if (!applyEffect(item, playerId, victim)) return { ok: false, reason: "blocked" };

  kit.ammo[item.id] = Math.max(0, (Number(kit.ammo[item.id]) || 1) - 1);
  hud.sound(playerId, "cloth2", 0.6, 1.2);
  if (victim !== playerId) hud.sound(victim, "beep", 0.9, 0.8);
  return { ok: true, item, victim };
}

/* ------------------------------------------------------------------ *
 * La boucle : les effets qui durent
 * ------------------------------------------------------------------ */

/**
 * Le gel et le goudron s'appliquent à chaque tick, pas une fois pour toutes :
 * la balle est libre, elle reprendrait sa course au tick suivant.
 *
 *   gel      la vitesse retombe à zéro : la balle est clouée sur place ;
 *   goudron  la vitesse horizontale perd 14 % par tick, mais SEULEMENT sur le
 *            sol : un coup en l'air n'est pas ralenti, il colle à l'atterrissage.
 *
 * Le brouillard, lui, se lève tout seul : on redessine la flèche du trou.
 */
export function onTick(atMs) {
  if (!kits.size) return;
  const at = Number(atMs) || now();
  kits.forEach(function (kit, playerId) {
    try {
      if (kit.frozenUntil > at) {
        const ball = ballOf(playerId);
        if (ball) setVelocity(ball, [0, 0, 0]);
      }
      if (kit.tarredUntil > at) {
        const ball = ballOf(playerId);
        const pos = ball ? positionOf(ball) : null;
        if (ball && pos) {
          const ground = course.groundUnder(pos);
          if (ground && ground !== "Air" && ground !== "Unloaded") {
            let velocity = null;
            try {
              velocity = api.getVelocity(ball);
            } catch (_) {}
            if (velocity) {
              const keep = Number(RACE.tarDrag) || 0.86;
              setVelocity(ball, [velocity[0] * keep, velocity[1], velocity[2] * keep]);
            }
          }
        }
      }
      if (kit.fogUntil && kit.fogUntil <= at) {
        kit.fogUntil = 0;
        const centre = holeCentreOf(playerId);
        if (centre) hud.directionArrow(playerId, hud.HOLE_ARROW_ID, centre, "Hole", identity.colourOf(playerId), false);
      }
      /* Le goudron et le gel se terminent sans rien à réparer : le prochain
       * tick ne les applique simplement plus. */
      if (kit.frozenUntil && kit.frozenUntil <= at) kit.frozenUntil = 0;
      if (kit.tarredUntil && kit.tarredUntil <= at) kit.tarredUntil = 0;
    } catch (error) {
      report(error);
    }
  });
}

/** Le joueur est-il gelé / goudronné / aveuglé ? (diagnostic et tests) */
export function effectOf(playerId) {
  const kit = kits.get(playerId);
  if (!kit) return { frozen: false, tarred: false, fogged: false };
  const at = now();
  return {
    frozen: kit.frozenUntil > at,
    tarred: kit.tarredUntil > at,
    fogged: kit.fogUntil > at,
  };
}

/**
 * Le joueur quitte la course (ou la partie) : on range tout. On ne retire que
 * les items NATIFS qu'on a donnés (`natives`) : une potion que le joueur avait
 * déjà dans son inventaire n'est pas à nous.
 */
export function forget(playerId) {
  const kit = kits.get(playerId);
  kits.delete(playerId);
  if (!kit) return;
  if (typeof api.removeItemName !== "function") return;
  for (const name in kit.natives) {
    try {
      if (typeof api.findItem === "function" && api.findItem(playerId, name) === null) continue;
      api.removeItemName(playerId, name, 1);
    } catch (_) {}
  }
}

/** Remise à zéro (tests, ou redémarrage). */
export function reset() {
  kits.clear();
  lastError = "";
}
