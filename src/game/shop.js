/* Le Shop : toute l'interface du joueur.
 *
 * Plus une commande à taper. Trois catégories :
 *
 *   Play     le bouton Play (une map ENTIÈREMENT générée, 256 × 256, jouée au
 *            clic), la pratique sur place et les maps des joueurs (une liste
 *            déroulante) ;
 *   Create   le seed, la génération d'une zone, le départ et le trou marqués en
 *            marchant, la publication de la map sous son nom, puis de quoi la
 *            supprimer. Un seul chantier, sans liste : la DERNIÈRE map du
 *            joueur, celle qu'il vient de créer.
 *
 * Une map n'a pas de bouton « New map » : générer une zone CRÉE la map, et y
 * téléporte le joueur. Le seed est le premier bouton de Create parce que c'est
 * lui qui définit le terrain.
 *
 * Une map naît en BROUILLON : son auteur seul la voit dans Play (il peut
 * essayer son parcours). « Publish the map » lui donne son nom et l'ouvre à
 * tout le monde ; le geste se répète pour la renommer.
 *
 * Un seul article vit hors de nos deux catégories : « Bring my ball », dans la
 * catégorie **par défaut** de Bloxd `classicGame:utilities` (on ne la configure
 * pas, elle garde son titre et son icône). Il n'apparaît que si le joueur a
 * vraiment une balle en jeu.
 *
 * Quatre gestes de maintenance ne sont plus dans le Shop et restent, en
 * cachette, au propriétaire par la console (`src/game/commands.js`) :
 *
 *   /gr dump      exporter la table des maps (à coller dans config.js) ;
 *   /gr reload    relire maps et réglages depuis la base du lobby ;
 *   /gr autopar   recalculer les pars depuis les distances réelles ;
 *   /gr undo      retirer le dernier trou de la map éditée.
 *
 * Un article de shop est un bouton : `cost` n'est pas renseigné, donc rien
 * n'est débité, et `onPlayerBoughtShopItem` reçoit la clé de l'article. Ses
 * articles qui dépendent du joueur (brouillon en cours, map choisie, vent)
 * sont réécrits pour ce joueur à l'ouverture du Shop — c'est le seul moment où
 * l'affichage peut mentir.
 *
 * SAISIES : tout bouton qui a besoin d'une valeur porte sa propre saisie
 * (`userInput`) et se valide avec son propre bouton (`buyButtonText`) :
 *
 *   - Play garde sa liste déroulante (il faut bien choisir la map qu'on joue) ;
 *     Create n'en a AUCUNE : le chantier est la dernière map du joueur, donc il
 *     n'y a rien à choisir — ni sélection invisible, ni état caché ;
 *   - `initialValue` reflète toujours la valeur courante (taille de zone, seed,
 *     nombre de coups), donc l'article dit ce qu'il va faire ;
 *   - JAMAIS d'`autoSubmit` : dérouler la liste ne doit pas déclencher
 *     l'action, sinon on ne peut plus choisir sans agir (et le rafraîchissement
 *     de l'article pourrait rejouer un clic). On choisit, puis on appuie sur
 *     « Generate » / « Mark » / « Add » / « Delete ».
 *
 * IMAGES : uniquement des noms de BLOCS ou d'ITEMS de Bloxd (`BLOCK_NAMES.txt`,
 * `ITEM_NAMES.txt`). Jamais une icône Font Awesome, jamais une icône d'effet :
 * une seule famille d'images pour tout le Shop, sinon la grille ressemble à un
 * patchwork. Les blocs et les items sont deux familles que Bloxd dessine de la
 * même façon, et c'est leur variété qui rend la lecture possible :
 *
 *   laine blanche = la balle · herbe = terrain · beacon = jouer · boussole =
 *   choisir · livre = publier · hache = club · clé = régler · bedrock =
 *   supprimer · bâton = le seed.
 *
 * `tests/shop.test.js` vérifie que chaque image existe vraiment dans ces listes.
 */

import { GEN, RACE_ITEMS } from "../config.js";
import { text } from "../utils/text.js";
import * as actions from "./actions.js";
import * as balls from "./ball.js";
import * as hud from "./hud.js";
import * as items from "./items.js";
import * as race from "./race.js";
import * as session from "./session.js";
import { DEFAULT_PATH_MODE, PATH_MODES, pathLabel, pathMode } from "../core/gen.js";
import * as store from "./store.js";

export const PLAY = "golf.play";
export const CREATE = "golf.create";
/* La catégorie « utilitaires » de Bloxd : on y pose un article, on ne la
 * configure pas — elle garde son titre, sa description et son icône. */
export const UTIL = "classicGame:utilities";
/* La catégorie de la course : la salle d'attente, puis les items de sabotage.
 * Une troisième catégorie, et c'est tout : Play et Create ne changent pas. */
export const RACE_CAT = "golf.race";
const RACE_ITEM_PREFIX = "race.item.";
/* Une case par map jouable : `play.map.<identifiant>`. L'identifiant est celui
 * de la map, donc la case d'une map ne change jamais de place dans le Shop. */
const COURSE_PREFIX = "play.map.";
/* Les deux choix du menu déroulant d'une case. */
const MODE_SOLO = "Play alone";
const MODE_RACE = "Start a competition";

const SIZES = [48, 64, 96, 128, 192, 256];
/* Le nombre de coups d'un trou se tape au clavier : on borne quand même. */

let built = false;
let lastError = "";

function report(error) {
  const message = error && error.message ? error.message : String(error);
  if (message === lastError) return;
  lastError = message;
  try {
    api.log("[Golf Rush] shop: " + message);
  } catch (_) {}
}

/* ------------------------------------------------------------------ *
 * Fabrique d'articles
 * ------------------------------------------------------------------ */

/**
 * Un article de shop. `cost` est volontairement absent : un article sans prix
 * est un bouton, rien n'est débité, et `onPlayerBoughtShopItem` est quand même
 * appelé.
 */
function item(spec) {
  const out = {
    image: spec.image,
    customTitle: spec.title,
    description: spec.description,
    buyButtonText: spec.buy || "Go",
    sortPriority: spec.priority || 0,
  };
  if (spec.amount) out.amount = spec.amount;
  if (spec.hidden) out.hidden = true;
  if (spec.canBuy === false) out.canBuy = false;
  if (spec.userInput) out.userInput = spec.userInput;
  if (spec.badge) out.badge = spec.badge;
  return out;
}

function put(categoryKey, itemKey, spec) {
  if (typeof api.createShopItem !== "function") return false;
  try {
    api.createShopItem(categoryKey, itemKey, item(spec));
    return true;
  } catch (error) {
    report(error);
    return false;
  }
}

function putFor(playerId, categoryKey, itemKey, spec) {
  if (typeof api.createShopItemForPlayer !== "function") return false;
  try {
    api.createShopItemForPlayer(playerId, categoryKey, itemKey, item(spec));
    return true;
  } catch (error) {
    report(error);
    return false;
  }
}

function category(key, title, description, priority) {
  if (typeof api.configureShopCategory !== "function") return;
  try {
    api.configureShopCategory(key, {
      customTitle: title,
      description: description,
      sortPriority: priority,
    });
  } catch (error) {
    report(error);
  }
}

/* ------------------------------------------------------------------ *
 * Ce qu'il faut savoir sur les maps
 * ------------------------------------------------------------------ */

/** Toutes les maps éditables (vides comprises). */
export function editableCourses() {
  return actions.editableCourses();
}

/**
 * Les maps jouables : celles qui ont au moins un trou — **toutes**, pour tout le
 * monde, dès qu'elles existent. Le joueur n'a rien à publier : sa map est dans
 * Play, et les autres peuvent l'essayer. `playerId` reste là pour les appels
 * existants (l'ancienne règle « brouillon privé » a disparu).
 */
export function playerCourses(playerId) {
  /* Les maps du bouton Play y sont : chacune a son nom (« Course 1 »,
   * « Course 2 »…) et se rejoue comme une autre. Une map sans trou n'y est pas
   * (`playableCourses`) — donc pas celle qu'on est en train de générer. */
  return store.playableCourses(playerId);
}

/** Une liste de nombres, avec la valeur courante déjà sélectionnée. */
function numberInput(values, current) {
  const options = values.map(String);
  const wanted = String(current);
  return {
    type: "dropdown",
    dropdownOptions: options,
    initialValue: options.indexOf(wanted) >= 0 ? wanted : options[0],
  };
}

/* ------------------------------------------------------------------ *
 * Construction du Shop
 * ------------------------------------------------------------------ */

/** Crée catégories et articles fixes. Appelé une fois, au premier tick. */
export function boot() {
  if (built) return;
  built = true;
  if (typeof api.createShopItem !== "function") return;

  category(PLAY, "Play", "Quick Create, Practice — then any map made here, alone or as a competition.", 400);
  category(CREATE, "Create", "You can build your own courses here.", 300);
  category(RACE_CAT, "Race", "Sabotage the player ahead of you. Items show up during a competition.", 350);

  buildPlay();
  buildCreate();
  buildRace();
  /* Global et caché : `refresh(joueur)` le montre à ceux qui ont une balle. */
  put(UTIL, "util.ball", ballSpec(false));
}

/**
 * Le seul article des utilitaires : ramener sa balle à ses pieds.
 * @param {boolean} show le joueur a-t-il une balle en jeu ?
 */
function ballSpec(show) {
  const spec = {
    image: "White Wool",
    title: "Bring my ball",
    description: "Costs one stroke.",
    buy: "Bring",
    priority: 100,
  };
  if (!show) spec.hidden = true;
  return spec;
}

/** Le joueur a-t-il une balle en jeu ? (seule condition pour voir l'article) */
function hasBall(playerId) {
  if (!session.isPlaying(playerId)) return false;
  const current = session.get(playerId);
  if (!current || !current.ballId) return false;
  return balls.exists(current.ballId);
}

/* ------------------------------------------------------------------ *
 * La course : les items de sabotage
 * ------------------------------------------------------------------ */

/** Un item de sabotage : un clic, un effet sur le coureur juste devant. */
function raceItemSpec(item, ammo, inRace) {
  const spec = {
    image: item.image,
    title: item.name,
    description: String(ammo) + " left · " + item.description,
    buy: item.buy,
    priority: 800 - RACE_ITEMS.indexOf(item),
    canBuy: ammo > 0,
  };
  /* Hors course, les items n'ont aucun sens : ils n'existent pas. */
  if (!inRace) spec.hidden = true;
  return spec;
}

/** Les six items, dans leur catégorie (version globale : tous cachés). */
function buildRace() {
  for (let i = 0; i < RACE_ITEMS.length; i++) {
    put(RACE_CAT, RACE_ITEM_PREFIX + RACE_ITEMS[i].id, raceItemSpec(RACE_ITEMS[i], 0, false));
  }
}

/* ------------------------------------------------------------------ *
 * Play : deux boutons fixes, puis une case par map
 * ------------------------------------------------------------------ */

/**
 * Les deux boutons qui ne changent jamais : **Quick Create** (une map générée
 * d'un clic) et **Practice** (une balle à ses pieds). Ils sont en haut du Shop,
 * toujours à la même place, toujours les mêmes mots.
 */
function generatedSpec() {
  return {
    image: "Snowdash",
    title: "Quick Create",
    description: "Play in a generated map, may take some time to generate.",
    buy: "Create",
    priority: 2000,
  };
}

function practiceSpec() {
  return {
    image: "Grass Block",
    title: "Practice",
    description: "Spawn a ball here, practice with it",
    buy: "Practice",
    priority: 1900,
  };
}

/** Le menu déroulant d'une case : jouer seul, ou lancer une compétition. */
function modeInput() {
  return {
    type: "dropdown",
    dropdownOptions: [MODE_SOLO, MODE_RACE],
    initialValue: MODE_SOLO,
  };
}

/** Le nombre de trous et le par total d'une map, pour la description. */
function courseSummary(courseRef) {
  const holes = Array.isArray(courseRef.holes) ? courseRef.holes.length : 0;
  if (!holes) return "no hole yet";
  let par = 0;
  for (let i = 0; i < courseRef.holes.length; i++) par += Number(courseRef.holes[i].par) || 0;
  return holes + " hole" + (holes > 1 ? "s" : "") + (par ? " · par " + par : "");
}

/**
 * La case d'une map : son nom, ce qu'elle contient, et le choix entre la jouer
 * **seul** ou d'y **lancer une compétition** (le bouton valide).
 *
 * Trois états changent la case, et rien d'autre :
 *   - une compétition est ouverte sur cette map : la case **monte en haut**
 *     (sous les deux boutons fixes) et dit qui la lance ; l'hôte y donne le
 *     départ, les autres la rejoignent (ou en sortent) ;
 *   - quelqu'un la joue **seul** : la case **disparaît** pour les autres — il y
 *     est seul, comme demandé ;
 *   - une compétition y est en cours : on le dit, et on n'y touche pas.
 *
 * @param {object} courseRef la map
 * @param {number} index son rang dans la liste (l'ordre des cases)
 * @param {{gate:object|null, soloOwner:string|null, racing:boolean, self:string}} state
 */
function courseSpec(courseRef, index, state, label) {
  const name = String(label || courseRef.name || courseRef.id);
  const spec = {
    image: "Compass",
    title: name,
    description: courseSummary(courseRef),
    buy: "Play",
    priority: 1000 - index,
    userInput: modeInput(),
  };

  const gate = state.gate;
  if (gate && gate.courseId === courseRef.id) {
    /* La compétition ouverte : la case est en haut, et elle parle. */
    const players = gate.players;
    const count = players + " player" + (players > 1 ? "s" : "");
    spec.priority = 1800;
    spec.title = name + " · competition";
    delete spec.userInput;
    if (gate.isHost) {
      spec.description = "A competition will be played here · " + count + " · you give the start.";
      spec.buy = "Start";
    } else if (gate.joined) {
      spec.description = "A competition will be played here · " + count + " · " + gate.hostName + " gives the start.";
      spec.buy = "Leave";
    } else {
      spec.description = "A competition will be played here · " + count + " · " + gate.hostName + " gives the start.";
      spec.buy = "Join";
    }
    return spec;
  }

  if (state.soloOwner && state.soloOwner !== state.self) {
    /* Jouée seule par quelqu'un d'autre : la case n'existe pas pour nous. */
    spec.hidden = true;
    return spec;
  }
  if (state.soloOwner === state.self) {
    spec.description = "You are playing this map alone.";
    return spec;
  }
  if (state.racing) {
    spec.description = "A competition is running here · " + courseSummary(courseRef);
    spec.buy = "—";
    spec.canBuy = false;
    delete spec.userInput;
    return spec;
  }
  return spec;
}

/**
 * Toutes les cases : une par map jouable, dans l'ordre de la liste.
 *
 * Deux maps qui portent le **même nom** sont numérotées (« Twin Links »,
 * « Twin Links (2) ») : deux cases identiques dans le Shop, et le joueur ne
 * saurait pas laquelle il clique.
 */
function courseSpecs(playerId) {
  const list = playerCourses(playerId);
  const gate = race.gateState(playerId);
  const seen = new Map();
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const entry = list[i];
    const base = String(entry.name || entry.id);
    const count = (seen.get(base) || 0) + 1;
    seen.set(base, count);
    out.push({
      key: COURSE_PREFIX + entry.id,
      spec: courseSpec(
        entry,
        i,
        {
          gate: gate,
          soloOwner: session.soloPlayerOn(entry.id),
          racing: !!race.raceOn(entry.id),
          self: playerId,
        },
        count === 1 ? base : base + " (" + count + ")",
      ),
    });
  }
  return out;
}

function buildPlay() {
  put(PLAY, "play.generated", generatedSpec());
  put(PLAY, "play.practice", practiceSpec());
  put(PLAY, "play.again", {
    image: "Iron Hoe",
    title: "Play again",
    description: "Restart the map you are playing.",
    buy: "Replay",
    priority: 300,
  });
  put(PLAY, "play.stop", {
    image: "Wrench",
    title: "Leave the round",
    description: "Drop your ball and stop the clock.",
    buy: "Leave",
    priority: 200,
  });
}

/**
 * Les articles de Create. Même table pour la version globale (le Shop n'a pas
 * encore de joueur) et pour la copie de chaque joueur.
 *
 * Aucun bouton ne propose de liste de maps : le chantier est TOUJOURS la
 * dernière map du joueur (`actions.editingCourse`), et un Generate la remplace
 * aussitôt. Un seul terrain à la fois, celui qu'on vient de créer — rien à
 * choisir avant d'agir, aucune liste à tenir à jour.
 *
 * @param {Array<object>} list les maps éditables du joueur
 * @param {object|null} editing la dernière map (pour rédiger la description)
 */
function createItems(list, editing, seed) {
  const none = list.length === 0;
  /* Une map est terminée quand elle a un trou : c'est le seul moment où la
   * publier a un sens (une map sans trou ne se joue pas). */
  const built = Boolean(editing && editing.holes && editing.holes.length > 0);
  const live = built && store.isPublished(editing);
  return {
    "create.seed": {
      image: "Stick",
      title: "Map seed",
      description: "The map number.",
      buy: "Set",
      priority: 900,
      userInput: { type: "number", placeholderText: "seed", initialValue: String(seed) },
    },
    "create.zone": {
      image: "Overgrown Grass Block",
      title: "Generate a zone",
      description: "You are teleported into a zone of the chosen size.",
      buy: "Generate",
      priority: 890,
      userInput: numberInput(SIZES, GEN.size),
    },
    "create.tee": {
      image: "Block of Gold",
      title: "Mark the tee",
      description: "Select the tee spot.",
      buy: "Mark",
      priority: 620,
      canBuy: !none,
    },
    "create.hole": {
      image: "Finish Block",
      title: "Mark the hole",
      description: "Select the hole spot.",
      buy: "Mark",
      priority: 610,
      canBuy: !none,
    },
    "create.mode": {
      image: "Iron Spade",
      title: "Path mode",
      description: "Shape and width of the path.",
      buy: "Apply",
      priority: 590,
      canBuy: !none,
      userInput: {
        type: "dropdown",
        dropdownOptions: PATH_MODES.map(function (mode) {
          return mode.label;
        }),
        initialValue: pathMode(editing && editing.mode) ? pathMode(editing.mode).label : pathLabel(DEFAULT_PATH_MODE),
      },
    },
    /* La map est déjà jouable par tout le monde (elle a un trou) : ce bouton lui
     * donne son nom, et joue une manche de validation pour en tirer le par. */
    "create.publish": {
      image: "Book",
      title: live ? "Rename the map" : "Name the map",
      description: live
        ? "Renames " + editing.name + "."
        : "Names " + (editing ? editing.name : "the map") + " · plays it.",
      buy: live ? "Rename" : "Name",
      priority: 580,
      canBuy: built,
      hidden: !built,
      userInput: {
        type: "text",
        placeholderText: "course name",
        initialValue: live ? String(editing.name) : "",
      },
    },
    "create.remove": {
      image: "Bedrock",
      title: "Delete a map",
      description: "Deletes your last map.",
      buy: "Delete",
      priority: 400,
      canBuy: !none,
    },
  };
}

/**
 * Écrit les articles de Create pour tout le monde (`playerId` null) ou pour un
 * joueur. La version globale sert de repli ; chaque joueur reçoit la sienne à
 * l'arrivée et à chaque ouverture du Shop.
 */
function writeCreate(playerId) {
  /* Chacun reçoit SON chantier : la dernière map qu'il a faite, sans liste. */
  const list = playerId ? actions.editableCourses(playerId) : editableCourses();
  const editing = playerId ? actions.editingCourse(playerId) : null;
  const seed = playerId ? actions.mapSeed(playerId) : actions.freeSeed();
  const specs = createItems(list, editing, seed);
  for (const key in specs) {
    if (playerId) putFor(playerId, CREATE, key, specs[key]);
    else put(CREATE, key, specs[key]);
  }
}

function buildCreate() {
  writeCreate(null);
}

/* ------------------------------------------------------------------ *
 * Ce qui dépend du joueur
 * ------------------------------------------------------------------ */

function playing(playerId) {
  return !!session.get(playerId);
}

/**
 * Réécrit les articles qui dépendent de l'état du joueur. Appelé à l'arrivée
 * et à chaque ouverture du Shop : c'est le seul moment où l'affichage peut
 * mentir sur la réalité.
 */
export function refresh(playerId) {
  if (typeof api.createShopItemForPlayer !== "function") return;
  if (!playerId) return;

  const draft = actions.draftOf(playerId);
  const inRound = playing(playerId);

  /* --- Play : les deux boutons fixes, puis une case par map --- */
  putFor(playerId, PLAY, "play.generated", generatedSpec());
  putFor(playerId, PLAY, "play.practice", practiceSpec());
  putCases(playerId);

  /* --- Practice : poser le trou, et le retirer ------------------------- *
   * La pratique n'a pas de départ : c'est le joueur qui choisit où elle
   * finit. Ces deux cases n'existent que pendant une manche de pratique —
   * ailleurs, le trou vient de la map. */
  const practising = inRound && !!session.get(playerId).tutorial;
  const practiceHole = practising && !!session.get(playerId).practiceHole;
  putFor(playerId, PLAY, "play.hole", {
    image: "Finish Block",
    title: practiceHole ? "Move the hole" : "Hole here",
    description: "Put the hole where you stand: practice ends there.",
    buy: "Place",
    priority: 1750,
    hidden: !practising,
  });
  putFor(playerId, PLAY, "play.nohole", {
    image: "Wrench",
    title: "Remove the hole",
    description: "Back to a free ball, with no place to end.",
    buy: "Remove",
    priority: 1740,
    hidden: !practiceHole,
  });

  putFor(playerId, PLAY, "play.again", {
    image: "Iron Hoe",
    title: "Play again",
    description: inRound ? "Restart " + session.get(playerId).course.name + "." : "Pick a hole first.",
    buy: "Replay",
    priority: 300,
    hidden: !inRound,
  });
  putFor(playerId, PLAY, "play.stop", {
    image: "Wrench",
    title: "Leave the round",
    description: "Drop your ball and stop the clock.",
    buy: "Leave",
    priority: 200,
    hidden: !inRound,
  });

  /* --- Race : les items de la manche (hors course, ils sont cachés) --- */
  const inRace = !!race.raceOfPlayer(playerId);
  const ammo = items.ammoOf(playerId);
  for (let i = 0; i < RACE_ITEMS.length; i++) {
    const entry = RACE_ITEMS[i];
    putFor(playerId, RACE_CAT, RACE_ITEM_PREFIX + entry.id, raceItemSpec(entry, Number(ammo[entry.id]) || 0, inRace));
  }

  /* --- Create : pour TOUT LE MONDE, chacun sur ses maps --- */
  writeCreate(playerId);

  /* --- Utilitaires (catégorie de Bloxd) : seulement avec une balle --- */
  putFor(playerId, UTIL, "util.ball", ballSpec(hasBall(playerId)));
}

/**
 * Écrit les cases des maps pour un joueur, et **cache celles qui ne sont plus
 * là** : une map supprimée, ou une map que quelqu'un joue seul, ne doit pas
 * laisser derrière elle un bouton fantôme (Bloxd n'a pas de « supprimer un
 * article » — `hidden` fait le travail).
 */
function putCases(playerId) {
  const specs = courseSpecs(playerId);
  const live = new Set();
  for (let i = 0; i < specs.length; i++) {
    live.add(specs[i].key);
    putFor(playerId, PLAY, specs[i].key, specs[i].spec);
  }
  if (written.has(playerId)) {
    written.get(playerId).forEach(function (key) {
      if (live.has(key)) return;
      putFor(playerId, PLAY, key, { image: "Compass", title: "—", description: "", buy: "—", hidden: true });
    });
  }
  written.set(playerId, live);
}

/* Les cases déjà écrites, par joueur : de quoi cacher celles qui s'en vont. */
const written = new Map();

/* ------------------------------------------------------------------ *
 * Le clic
 * ------------------------------------------------------------------ */

/**
 * Un article a été acheté (donc cliqué). Aucun prix : rien n'est débité.
 * @returns {boolean} true si l'article est à nous
 */
export function onBought(playerId, categoryKey, itemKey, purchaseInput) {
  const key = String(itemKey || "");
  const input = purchaseInput === undefined || purchaseInput === null ? "" : String(purchaseInput);

  /* Les items de la course : une clé par item, un effet par clic. */
  if (key.indexOf(RACE_ITEM_PREFIX) === 0) {
    race.useItem(playerId, key.slice(RACE_ITEM_PREFIX.length));
    refresh(playerId);
    return true;
  }

  /* Une case de map : le bouton valide le choix du menu déroulant. */
  if (key.indexOf(COURSE_PREFIX) === 0) {
    playCourse(playerId, key.slice(COURSE_PREFIX.length), input);
    refresh(playerId);
    return true;
  }

  switch (key) {
    case "play.generated":
      /* Un clic = un terrain neuf, et la manche démarre dessus. La map naît
       * dans le clic : sa case doit apparaître chez tout le monde. */
      actions.playGenerated(playerId);
      rebuild();
      break;
    case "play.practice":
      actions.practice(playerId);
      break;
    case "play.hole":
      actions.placeHoleHere(playerId);
      break;
    case "play.nohole":
      actions.removePracticeHole(playerId);
      break;
    case "util.ball":
      actions.bringBall(playerId);
      break;
    case "play.again":
      actions.again(playerId);
      break;
    case "play.stop":
      actions.stopRound(playerId);
      break;

    case "create.zone": {
      const size = Math.round(Number(input) || 0);
      if (!size) {
        hud.overShop(playerId, text("Pick a size.", hud.COLOURS.info));
        break;
      }
      actions.generateZone(playerId, size);
      break;
    }
    case "create.seed":
      actions.setSeed(playerId, input);
      break;
    case "create.tee":
      actions.markTee(playerId);
      break;
    case "create.hole":
      actions.markHole(playerId);
      /* Le premier trou rend la map jouable : sa case apparaît dans Play pour
       * tout le monde, pas seulement pour son auteur. */
      rebuild();
      break;
    case "create.mode": {
      actions.applyPathMode(playerId, input);
      break;
    }
    case "create.publish": {
      actions.publishCourse(playerId, input);
      /* La map entre (ou change) dans la liste publique de Play : elle doit
       * apparaître tout de suite pour tout le monde, pas au prochain
       * redémarrage. */
      rebuild();
      break;
    }
    case "create.remove":
      actions.deleteCourse(playerId);
      /* La map s'en va : sa case aussi, chez tout le monde. */
      rebuild();
      break;
    default:
      return false;
  }

  /* Un achat change presque toujours l'état : brouillon, partie en cours,
   * vent, valeur d'un réglage. On réécrit les articles du joueur tout de suite
   * pour que le Shop ne mente pas s'il le rouvre. */
  refresh(playerId);
  return true;
}

/**
 * Un clic sur la case d'une map. Trois cas, et un seul message chacun :
 *
 *   - une compétition est ouverte sur cette map : l'hôte donne le départ, les
 *     autres la rejoignent (ou en sortent) ;
 *   - le menu déroulant dit « Start a competition » : on ouvre la compétition,
 *     et l'hôte est téléporté sur le départ ;
 *   - sinon : on joue la map, seul.
 */
function playCourse(playerId, courseId, input) {
  if (!courseId) return;

  const open = race.gateState(playerId);
  if (open && open.courseId === courseId) {
    if (open.isHost) {
      race.startGateNow(playerId);
      return;
    }
    if (open.joined) {
      race.leaveGate(playerId);
      return;
    }
    const joined = race.joinGate(playerId);
    if (!joined.ok) sayRefused(playerId, joined);
    return;
  }

  if (String(input || "").trim() === MODE_RACE) {
    const opened = race.open(playerId, courseId);
    if (!opened.ok) sayRefused(playerId, opened);
    return;
  }

  actions.startCourse(playerId, courseId);
}

/** Pourquoi une compétition ne peut pas s'ouvrir (ou s'y rejoindre). */
function sayRefused(playerId, result) {
  const reason = result && result.reason;
  if (reason === "round") hud.shopError(playerId, [text("Finish or leave the round first.", hud.COLOURS.bad)]);
  else if (reason === "map") hud.shopError(playerId, [text("That map has no hole yet.", hud.COLOURS.bad)]);
  else if (reason === "solo") hud.shopError(playerId, [text("Someone is playing that map alone.", hud.COLOURS.bad)]);
  else if (reason === "racing") hud.shopError(playerId, [text("A competition is already running there.", hud.COLOURS.bad)]);
  else if (reason === "gate") hud.overShop(playerId, text("A competition is being prepared on " + (result.name || "another map") + ".", hud.COLOURS.info));
  else hud.overShop(playerId, text("That is not possible right now.", hud.COLOURS.info));
}

/* ------------------------------------------------------------------ *
 * Rechargement
 * ------------------------------------------------------------------ */

/** Reconstruit les articles qui suivent la liste des maps. */
/* Une génération qui se termine hors d'un clic (la zone met des centaines de
 * ticks à sortir de terre) doit réveiller les boutons de Create : `actions`
 * nous rappelle ici, sans dépendre de `shop`. */
actions.setChangeHook(refresh);

/**
 * Réécrit le Shop de **tout le monde**. Les cases des maps dépendent de qui
 * joue quoi : une partie qui démarre (ou s'arrête) change ce que les AUTRES
 * voient — la case d'une map jouée seule disparaît chez eux. Ce n'est pas un
 * calcul, juste quelques écritures d'articles, et ça n'arrive qu'aux moments
 * rares : départ, fin de manche, map créée ou supprimée.
 */
function refreshAll() {
  let ids = [];
  try {
    ids = api.getPlayerIds() || [];
  } catch (_) {
    ids = [];
  }
  for (let i = 0; i < ids.length; i++) refresh(ids[i]);
}

/* Une manche démarre — parfois loin du clic qui l'a demandée (le terrain d'une
 * map générée se construit d'abord) : le Shop se réécrit. */
session.addStartHook(function (started) {
  refresh(started.playerId);
  refreshAll();
});

/* Une manche s'arrête (bouton Leave, trou manqué, partie finie) : la map
 * redevient libre pour les autres. */
session.addStopHook(function (stopped) {
  refresh(stopped.playerId);
  refreshAll();
});

/* Une manche de validation vient de fixer le par d'une map : la case de Play
 * l'affiche, elle doit être réécrite. */
session.setFinishHook(function (finished) {
  refresh(finished.playerId);
  rebuild();
});

/* La salle d'attente et la course changent sans clic (le compte à rebours
 * tombe, un coureur sort) : le Shop se réécrit pour le joueur concerné. */
race.setChangeHook(refresh);

export function rebuild() {
  if (!built) return;
  if (typeof api.createShopItem !== "function") return;
  /* Les cases sont PAR JOUEUR (chacune peut être cachée pour l'un et pas pour
   * l'autre) : une map qui apparaît ou disparaît se réécrit chez tous ceux qui
   * sont là, pas seulement chez celui qui vient de la créer. */
  let ids = [];
  try {
    ids = api.getPlayerIds() || [];
  } catch (_) {
    ids = [];
  }
  for (let i = 0; i < ids.length; i++) refresh(ids[i]);
  /* Les listes de Create suivent les maps : une map créée ou supprimée doit
   * apparaître / disparaître de tous les boutons, pas seulement du Shop d'un
   * joueur. */
  buildCreate();
}

/** Remise à zéro (tests). */
export function reset() {
  built = false;
  lastError = "";
}
