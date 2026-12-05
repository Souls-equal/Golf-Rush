/* Golf Rush — World Code (point d'entrée).
 *
 * C'est le seul fichier qui parle à Bloxd : tout le reste (`src/core`,
 * `src/game`) est du code ordinaire, testable hors du jeu. Ici on se contente
 * de recevoir les callbacks et de les router.
 *
 * Deux principes, appris en jeu :
 *   - un callback ne lève JAMAIS : le moteur n'affiche pas d'erreur utile, il
 *     arrête simplement d'appeler la suite. Chaque callback est donc enveloppé.
 *   - la balle ne prend pas de dégâts et ne se fait pas pousser au clic : le
 *     coup est une charge, pas un coup de poing.
 */

import { BALL } from "./config.js";
import * as balls from "./game/ball.js";
import * as charge from "./game/charge.js";
import * as actions from "./game/actions.js";
import * as commands from "./game/commands.js";
import * as hud from "./game/hud.js";
import * as identity from "./game/identity.js";
import * as items from "./game/items.js";
import * as race from "./game/race.js";
import * as session from "./game/session.js";
import * as shop from "./game/shop.js";
import * as store from "./game/store.js";
import * as wind from "./game/wind.js";
import * as scheduler from "./utils/scheduler.js";
import { text } from "./utils/text.js";

let bootstrapped = false;
let lastError = "";

/** Journalise une erreur une seule fois : une erreur par tick noierait le chat. */
function reportError(where, error) {
  const message = where + " : " + (error && error.message ? error.message : String(error));
  if (message === lastError) return;
  lastError = message;
  try {
    api.log("[Golf Rush] " + message);
  } catch (_) {}
}

/** Lecture de la base + réglages des mobs. Une seule fois par démarrage. */
function bootstrap() {
  if (bootstrapped) return;
  bootstrapped = true;
  try {
    store.load();
  } catch (error) {
    reportError("lecture de la base", error);
  }
  /* Le Shop est l'interface : il est construit dès le premier tick, avant le
   * premier joueur, pour que personne ne voie un menu vide. */
  try {
    shop.boot();
  } catch (error) {
    reportError("shop", error);
  }
  applyMobDefaults();
}

/**
 * Les PNJ du monde ne doivent ni marcher, ni attaquer, ni sauter : une balle
 * qui trottine n'est plus une balle. Réglé au niveau du TYPE, pour qu'une
 * balle apparaisse déjà inerte (les réglages par mob arrivent après le spawn).
 */
function applyMobDefaults() {
  const wanted = [
    ["runningSpeedMultiplier", 0],
    ["walkingSpeedMultiplier", 0],
    ["attackDamage", 0],
    ["secondaryAttackDamage", 0],
    ["jumpCount", 0],
    ["hostilityRadius", 0],
    ["territoryRadius", 0],
    ["maxHealth", 20],
  ];
  for (let i = 0; i < wanted.length; i++) {
    try {
      api.setDefaultMobSetting(BALL.mobType, wanted[i][0], wanted[i][1]);
    } catch (_) {
      /* Réglage absent de cette version de l'API : la balle reste jouable. */
    }
  }
}

/* ------------------------------------------------------------------ *
 * Boucle
 * ------------------------------------------------------------------ */

tick = () => {
  try {
    bootstrap();
    scheduler.step();
    const now = Date.now();
    /* Le vent tourne même sans joueur en course : il doit exister avant le
     * premier coup. Les particules, elles, ne concernent que les joueurs en
     * partie (autour d'un spectateur, ce serait du bruit). */
    wind.onTick(now, session.playingPlayerIds());
    session.onTick(now);
    /* Les items passent APRÈS la physique : un gel qui remet la vitesse à zéro
     * doit tenir jusqu'au tick suivant, pas être annulé par lui. */
    items.onTick(now);
    /* La salle d'attente qui se referme, les recharges d'items, les coureurs
     * qui sortent (voir `src/game/race.js`). */
    race.onTick(now);
    charge.onTick(now);
  } catch (error) {
    reportError("tick", error);
  }
};

/* ------------------------------------------------------------------ *
 * Joueurs
 * ------------------------------------------------------------------ */

onPlayerJoin = (playerId) => {
  try {
    bootstrap();
    session.stop(playerId);
    /* Ses maps le suivent : celles qu'il a créées sur un autre serveur
     * reviennent dans ce monde, donc dans Play pour tout le monde. Leur
     * terrain se refera à la première partie (`src/game/rebuild.js`). */
    actions.restoreMaps(playerId);
    charge.cancel(playerId);
    hud.welcome(playerId);
    /* Le vent vit dans le panneau de droite, pas dans le chat : le joueur
     * l'a sous les yeux en permanence, et il suit les changements tout seul. */
    hud.showSidebar(playerId, wind.state());
    /* Les articles du Shop qui dépendent de ce joueur (sa partie, son
     * brouillon de map, son vent) sont réécrits pour lui. */
    shop.refresh(playerId);
    /* Pas de clubs à l'arrivée : ils n'existent que pendant une partie. Ils
     * sont donnés par `session.start` et retirés par `session.stop` /
     * `session.finish` (voir `src/game/clubs.js`). */
  } catch (error) {
    reportError("onPlayerJoin", error);
  }
};

onPlayerLeave = (playerId) => {
  try {
    charge.forget(playerId);
    /* La course d'abord : elle a besoin de la session encore vivante pour
     * savoir qui abandonne. */
    race.forget(playerId);
    items.forget(playerId);
    hud.clearRightInfo(playerId);
    hud.setShopOpen(playerId, false);
    session.stop(playerId);
    commands.forgetPlayer(playerId);
    identity.forget(playerId);
  } catch (error) {
    reportError("onPlayerLeave", error);
  }
};

/**
 * Monter sur le bloc de départ d'une map lance la partie.
 * Même geste que les pads de difficulté de Dungeon Break : on marche sur une
 * plaque, ça démarre. La commande `/gr start` reste disponible.
 */
onBlockStandStart = (playerId, x, y, z) => {
  try {
    bootstrap();
    if (session.isPlaying(playerId)) return;
    /* Un joueur qui attend une compétition est posé SUR la plaque de départ de
     * la map (l'hôte y est téléporté à l'ouverture) : c'est le départ groupé
     * qui le lance, pas la plaque. Sans cette garde, l'hôte téléporté sur sa
     * propre plaque démarrait une manche solo, et la compétition se fermait au
     * tick suivant (« its host left »). */
    if (race.isWaiting(playerId)) return;
    /* N'importe quelle map qui a un trou se lance en marchant sur son départ :
     * elle n'a pas de permission à donner (voir `store.canPlay`). */
    const target = store.courseStartingAt(x, y, z);
    if (!target) return;
    const result = session.start(playerId, target, Date.now());
    if (result.ok) {
      hud.info(playerId, [text("Starting \"" + target.name + "\" · hold left click to charge, release to shoot.", hud.COLOURS.good)]);
      shop.refresh(playerId);
    }
  } catch (error) {
    reportError("onBlockStandStart", error);
  }
};

/* ------------------------------------------------------------------ *
 * Le coup
 * ------------------------------------------------------------------ */

onPlayerClick = (playerId, wasAltClick) => {
  try {
    bootstrap();
    /* Le clic droit est laissé au jeu (poser, utiliser) : un seul geste arme
     * un coup, et c'est le gauche, celui que tout le monde a sous la main. */
    if (wasAltClick) return;
    charge.begin(playerId, Date.now());
  } catch (error) {
    reportError("onPlayerClick", error);
  }
};

onPlayerClickUp = (playerId) => {
  try {
    charge.release(playerId, Date.now());
  } catch (error) {
    reportError("onPlayerClickUp", error);
  }
};

/* ------------------------------------------------------------------ *
 * Dégâts : rien ne meurt dans un golf
 * ------------------------------------------------------------------ */

onPlayerDamagingMob = (playerId, mobId) => {
  try {
    if (balls.isBall(mobId)) return "preventDamage";
  } catch (_) {}
  return "preventDamage";
};

onPlayerDamagingOtherPlayer = () => {
  /* Pas de PvP : les joueurs se gênent (on peut frapper la balle d'un autre),
   * ils ne se tuent pas. */
  return "preventDamage";
};

onAttemptKillPlayer = (playerId) => {
  try {
    api.setHealth(playerId, 20);
  } catch (_) {}
  return "preventDeath";
};

/* ------------------------------------------------------------------ *
 * Protection du parcours
 * ------------------------------------------------------------------ */

onPlayerAttemptChangeBlock = (playerId) => {
  try {
    if (!store.settings().protectBlocks) return;
    if (store.isOwner(playerId)) return;
    return "preventChange";
  } catch (_) {}
};

onPlayerDropItem = (playerId) => {
  try {
    if (!store.settings().protectBlocks) return;
    if (store.isOwner(playerId)) return;
    return "preventDrop";
  } catch (_) {}
};

/* ------------------------------------------------------------------ *
 * Rien ne pousse tout seul
 * ------------------------------------------------------------------ */

/* Ni animaux, ni monstres, ni rien qui sorte du sol : le monde ne contient que
 * ce que Golf Rush y met. La balle est un mob « NPC » (`BALL.mobType`), le seul
 * type autorisé — sans cette exception, plus une seule balle. */
onWorldAttemptSpawnMob = (type) => {
  try {
    if (type === BALL.mobType) return;
    return "preventSpawn";
  } catch (_) {}
};

/* ------------------------------------------------------------------ *
 * Entités
 * ------------------------------------------------------------------ */

onMobDespawned = (mobId) => {
  try {
    balls.forget(mobId);
  } catch (error) {
    reportError("onMobDespawned", error);
  }
};

/* ------------------------------------------------------------------ *
 * Le Shop : toute l'interface du joueur
 * ------------------------------------------------------------------ */

onPlayerBoughtShopItem = (playerId, categoryKey, itemKey, item, userInput) => {
  try {
    bootstrap();
    /* 5e argument = la saisie du joueur (liste déroulante, texte). Le 4e est
     * l'article résolu, on n'en a pas besoin : nos articles ne coûtent rien. */
    shop.onBought(playerId, categoryKey, itemKey, userInput);
  } catch (error) {
    reportError("onPlayerBoughtShopItem", error);
  }
};

/** Le Shop vient de s'ouvrir (ou de se fermer) : les articles du joueur sont
 * rafraîchis à l'ouverture, pour ne jamais afficher un état périmé. */
onPlayerToggledShopMenu = (playerId, isOpen) => {
  try {
    /* Le retour des boutons va dans le Shop (`api.sendOverShopInfo`) tant
     * qu'il est ouvert. */
    hud.setShopOpen(playerId, isOpen);
    if (!isOpen) return;
    bootstrap();
    shop.refresh(playerId);
  } catch (error) {
    reportError("onPlayerToggledShopMenu", error);
  }
};

/* ------------------------------------------------------------------ *
 * Console du propriétaire (le reste est dans le Shop)
 * ------------------------------------------------------------------ */

playerCommand = (playerId, command) => {
  try {
    bootstrap();
    return commands.handle(playerId, command);
  } catch (error) {
    reportError("playerCommand", error);
    return false;
  }
};
