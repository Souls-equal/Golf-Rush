/* Les actions du jeu, une par geste.
 *
 * Ce module ne lit aucun texte : il reçoit `(playerId, …)` et fait. Le Shop
 * (`src/game/shop.js`) est la seule interface du joueur, et il appelle ces
 * fonctions une par une ; il n'y a plus de commande à taper.
 *
 * Trois familles :
 *   - PLAY   : jouer un trou, pratiquer sur place, rejouer, quitter ;
 *   - BUILD  : créer un parcours en marchant (départ, trou, ajout), générer
 *              une zone, publier la map sous son nom, supprimer, exporter ;
 *   - SYSTEM : vent, clubs, réglages, classements.
 *
 * Tout ce qu'un joueur lit ici est en anglais ; les commentaires restent en
 * français comme le reste du projet.
 */

import { GEN } from "../config.js";
import { DEFAULT_PATH_MODE, PATH_MODES, heightAt, layoutForPlan, layoutSteps, normalizeSeed, pathMode, planForSeed, seedFromText } from "../core/gen.js";
import { estimatePar, rank } from "../core/round.js";
import { formatDuration, formatToPar } from "../utils/math.js";
import { bold, say, text } from "../utils/text.js";
import { afterTicks, everyTicks } from "../utils/scheduler.js";
import * as clubs from "./clubs.js";
import * as course from "./course.js";
import * as forest from "./forest.js";
import * as generator from "./generator.js";
import * as hud from "./hud.js";
import * as marks from "./marks.js";
import * as paint from "./paint.js";
import * as pathmode from "./pathmode.js";
import * as rebuild from "./rebuild.js";
import * as session from "./session.js";
import * as standby from "./standby.js";
import * as store from "./store.js";
import * as tutorial from "./tutorial.js";
import * as wind from "./wind.js";
import * as zones from "./zones.js";

/* Brouillon de construction, joueur par joueur : le dernier départ et le
 * dernier trou marqués, en attendant « Add hole ». */
const drafts = new Map();

/* Un travail qui se termine APRÈS le clic (une génération de zone) change
 * l'état du joueur alors que le Shop est déjà rouvert : les boutons de Create
 * (Mark the tee, Mark the hole, Path mode, Publish) resteraient gris sur une
 * map qui existe. `shop.js` installe ici sa réécriture d'articles, ce qui évite
 * de faire dépendre `actions` de `shop`. */
let changeHook = null;

export function setChangeHook(fn) {
  changeHook = fn;
}

function notifyChange(playerId) {
  if (!changeHook || !playerId) return;
  try {
    changeHook(playerId);
  } catch (_) {}
}

export function draftOf(playerId) {
  let state = drafts.get(playerId);
  if (!state) {
    state = { courseId: null, tee: null, hole: null, seed: null, seedChosen: false };
    drafts.set(playerId, state);
  }
  return state;
}

export function forgetPlayer(playerId) {
  drafts.delete(playerId);
  /* Parti pendant qu'une map se construisait : plus personne à tenir sur une
   * plaque temporaire. */
  standby.release(playerId);
}

/* ------------------------------------------------------------------ *
 * Seeds : le terrain et les marques ne tirent plus rien au sort
 * ------------------------------------------------------------------ */

/**
 * Le seed d'une map : celui enregistré à la génération, sinon un nombre dérivé
 * de son nom (les maps écrites à la main dans `config.js` en ont donc un
 * aussi). Sert de base à TOUTE la peinture : mêmes blocs aux mêmes endroits.
 */
export function seedOf(target) {
  if (!target) return 1;
  const stored = Number(target.seed);
  if (Number.isFinite(stored) && stored >= 1) return normalizeSeed(stored);
  return seedFromText(target.id);
}

/** Le premier seed libre : 1, 2, 3… Aucun tirage, juste un compte. */
export function freeSeed() {
  const taken = new Set();
  const list = store.allCourses();
  for (let i = 0; i < list.length; i++) {
    if (Number.isFinite(Number(list[i].seed)) && Number(list[i].seed) >= 1) taken.add(Number(list[i].seed));
  }
  let seed = 1;
  while (taken.has(seed)) seed++;
  return seed;
}

/**
 * Le seed que la prochaine zone utilisera : celui que le joueur a TAPÉ, sinon
 * le premier seed libre — recalculé à chaque fois.
 *
 * Ne jamais mémoriser un seed libre « pour plus tard » : deux joueurs qui
 * construisent en même temps se retrouveraient sur le même terrain, au même
 * endroit du monde. Un seed tapé à la main, lui, est respecté (c'est ainsi
 * qu'on refait une map connue).
 */
export function mapSeed(playerId) {
  const state = draftOf(playerId);
  if (state.seedChosen) return normalizeSeed(state.seed);
  state.seed = freeSeed();
  return state.seed;
}

/**
 * Change le seed de la prochaine zone. **Des chiffres, rien d'autre** : c'est
 * un numéro de map. Rien n'est tiré au hasard.
 */
export function setSeed(playerId, token) {
  const raw = String(token === undefined || token === null ? "" : token).trim();
  if (!/^\d+$/.test(raw)) {
    hud.shopError(playerId, [text("Digits only.", hud.COLOURS.bad)]);
    return false;
  }
  const seed = normalizeSeed(raw);
  draftOf(playerId).seed = seed;
  draftOf(playerId).seedChosen = true;
  hud.overShop(playerId, text("Seed " + seed, hud.COLOURS.info));
  return true;
}

/* ------------------------------------------------------------------ *
 * Choix du parcours
 * ------------------------------------------------------------------ */

/**
 * Les maps qu'un joueur peut éditer : les SIENNES, jamais le parcours
 * principal (il vient de `src/config.js` et ne se marque qu'à la main).
 *
 * Tout le monde construit : chaque joueur génère sa zone, la marque et la
 * publie. Ce que la publication partage, c'est le droit de JOUER la map, pas
 * celui de la modifier — une map ne se marque et ne se supprime que par son
 * auteur (`store.owns`).
 *
 * @param {string} [playerId] sans joueur, on ne filtre pas (liste par défaut
 *   du Shop, écrite avant qu'un joueur l'ouvre)
 */
export function editableCourses(playerId) {
  return store.allCourses().filter(function (entry) {
    if (!entry || entry.id === "main") return false;
    /* Une map générée ne s'édite pas : elle se rejoue (`Play` en taille une
     * autre). Create reste pour les maps qu'un joueur taille lui-même. */
    if (entry.kind === "generated") return false;
    if (playerId && !store.owns(entry, playerId)) return false;
    return true;
  });
}

/**
 * La map en cours d'édition : la DERNIÈRE que le joueur a faite. Il n'y a plus
 * de liste de maps dans les boutons — un joueur construit sur son chantier
 * courant, celui qu'il vient de générer, et un nouveau Generate le remplace.
 *
 * On ne retombe JAMAIS sur une map générée : elle se rejoue, elle ne s'édite
 * pas (`Play` en taille une autre).
 */
export function editingCourse(playerId) {
  const state = draftOf(playerId);
  const selected = state.courseId ? store.findCourse(state.courseId) : null;
  /* La map éditée est forcément la sienne : un brouillon qui pointerait sur la
   * map d'un autre joueur (brouillon restauré, ancien clic) est abandonné. */
  if (selected && store.owns(selected, playerId)) return selected;
  const list = editableCourses(playerId);
  if (!list.length) return null;
  const latest = list[list.length - 1];
  state.courseId = latest.id;
  return latest;
}

export function selectCourse(playerId, courseId) {
  const target = store.findCourse(courseId);
  if (!target) {
    hud.plainError(playerId, [text("Unknown map: " + courseId + ".", hud.COLOURS.bad)]);
    return false;
  }
  draftOf(playerId).courseId = target.id;
  hud.info(playerId, [
    text("Editing ", hud.COLOURS.info),
    bold(target.name, hud.COLOURS.title),
    text(" · " + target.holes.length + " hole(s)", hud.COLOURS.info),
  ]);
  return true;
}

/**
 * Choisit la map éditée en silence, pour un bouton du Shop qui porte lui-même
 * sa liste (« Mark the tee », « Delete a map »…). Pas de message : le bouton
 * affichait déjà la map, il n'y a rien à confirmer.
 *
 * @returns {object|null} la map, ou null si elle n'est pas éditable (une map
 *   générée, ou celle d'un autre joueur)
 */
export function focusCourse(playerId, courseId) {
  const target = courseId ? store.findCourse(courseId) : null;
  if (!target || target.id === "main") return null;
  /* La map d'un autre joueur se joue, elle ne se modifie pas. */
  if (!store.owns(target, playerId)) return null;
  draftOf(playerId).courseId = target.id;
  return target;
}

/* ------------------------------------------------------------------ *
 * Jouer
 * ------------------------------------------------------------------ */

/**
 * Lance une partie.
 * @param {string} playerId
 * @param {string|null} courseId null → le parcours sélectionné, sinon le premier
 * @param {{holeIndex?:number}} [options] démarrer à un trou précis
 */
export function startCourse(playerId, courseId, options) {
  let target = courseId ? store.findCourse(courseId) : null;
  if (courseId && !target) {
    hud.shopError(playerId, [text("That map is gone.", hud.COLOURS.bad)]);
    return { ok: false };
  }
  if (!target) {
    const state = draftOf(playerId);
    target = (state.courseId && store.findCourse(state.courseId)) || store.firstCourse();
  }
  if (!target) {
    hud.shopError(playerId, [text("No map yet.", hud.COLOURS.bad)]);
    return { ok: false };
  }
  /* La map vient peut-être d'un autre monde — un serveur où ses blocs
   * n'existent pas (arrivée d'un joueur, redémarrage). Le terrain se refait à
   * partir du seed, l'herbe des trous à partir des marques, et la partie
   * démarre seulement quand c'est prêt. */
  const holeIndex = options && options.holeIndex;
  /* `validation` : la manche qui fixe le par de la map (voir `publishCourse`). */
  const validation = !!(options && options.validation);
  /* La map n'est pas prête (sol à tailler, herbe à peindre, parcours en cours
   * de calcul) : on prépare, et la manche démarrera d'elle-même. C'est AVANT le
   * test des trous : une map du bouton Play n'a pas encore ses trous quand son
   * terrain commence à sortir de terre. */
  if (rebuild.missing(target)) {
    rebuild.ensure(target, {
      playerId: playerId,
      onDone: function () {
        startCourse(playerId, target.id, { holeIndex: holeIndex, validation: validation });
      },
    });
    return { ok: true, pending: true };
  }
  if (!Array.isArray(target.holes) || !target.holes.length) {
    hud.shopError(playerId, [
      text(target.name + " has no hole yet.", hud.COLOURS.bad),
    ]);
    return { ok: false };
  }
  /* Une map que quelqu'un joue SEUL est à lui : on n'y entre pas. C'est la
   * contrepartie du bouton « Play alone » — la case disparaît du Shop des
   * autres, et ce test-là ferme la porte si elle était déjà ouverte. */
  const alone = session.soloPlayerOn(target.id);
  if (alone && alone !== playerId) {
    hud.shopError(playerId, [text("Someone is playing that map alone.", hud.COLOURS.bad)]);
    return { ok: false, reason: "solo" };
  }

  const result = session.start(playerId, target, Date.now(), { holeIndex: holeIndex, validation: validation });
  if (result.ok) {
    /* La manche a pris le joueur : il n'a plus besoin de sa plaque de chantier,
     * et la map qu'il regardait se construire n'est plus « en cours ». C'est ici
     * que la garde tombe, exactement quand la partie démarre — pas au prochain
     * passage d'une minuterie. */
    standby.release(playerId);
    if (!validation && target.kind === GENERATED_KIND && building.get(store.ownerKey(playerId) || String(playerId || "guest")) === target) {
      building.delete(store.ownerKey(playerId) || String(playerId || "guest"));
    }
  }
  if (!result.ok) {
    hud.shopError(playerId, [text(result.reason + ".", hud.COLOURS.bad)]);
    return result;
  }
  return result;
}

/* Le genre des maps du bouton Play. */
const GENERATED_KIND = "generated";

/**
 * Le numéro de la prochaine map : « Course 1 », « Course 2 »…
 *
 * C'est le plus grand numéro déjà porté par une map de ce lobby, plus un — donc
 * 1 tant que personne n'a généré de map, et jamais deux maps du même nom dans
 * la liste, même après une suppression (le numéro 2 supprimé ne sera pas
 * réattribué à une autre map). Aucun plafond : chaque clic Play pose une map de
 * plus (`pruneLobby` est le seul à trancher, et seulement quand le lobby
 * déborde).
 */
function courseNumber() {
  let highest = 0;
  const list = store.allCourses();
  for (let i = 0; i < list.length; i++) {
    const match = /^Course (\d+)$/.exec(String(list[i].name || ""));
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  return highest + 1;
}

/**
 * La map du bouton Play, en deux temps.
 *
 * **Temps 1 — ici, dans le clic** : le seed, un nom, un emplacement dans le
 * lobby. Quelques millisecondes : la map existe, on sait où elle est, et le
 * joueur peut y être emmené tout de suite (voir `playGenerated`).
 *
 * **Temps 2 — `layOutGenerated`** : les trois tracés, les tabliers, les greens,
 * les bunkers — une centaine de millisecondes, programmées au tick suivant.
 *
 * Rien n'est supprimé : chaque map générée reste dans le lobby sous son nom
 * (« Course 1 », « Course 2 »…), se rejoue comme n'importe quelle map, et
 * repart avec son auteur dans sa sauvegarde (`store.saveOwnMaps`).
 *
 * @returns {{ok:boolean, reason?:string, course?:object, seed?:number,
 *   size?:number, plan?:object, point?:Array<number>}}
 */
export function newGeneratedCourse(playerId) {
  const size = Math.max(
    Number(GEN.minSize) || 48,
    Math.min(Number(GEN.maxSize) || 256, Math.round(Number(GEN.playSize) || 256)),
  );
  const seed = mapSeed(playerId);
  const owner = store.ownerKey(playerId);

  /* Un nom et un identifiant libres : « Course 3 » pour la troisième map. */
  let num = courseNumber();
  let id = "course-" + num;
  while (store.findCourse(id)) {
    num += 1;
    id = "course-" + num;
  }

  const courseRef = store.addCourse(id, "Course " + num, {
    seed: seed,
    size: size,
    owner: owner,
    mode: DEFAULT_PATH_MODE,
    kind: GENERATED_KIND,
    /* Nommée d'office : elle entre donc dans la liste des maps, comme une map
     * que son auteur aurait nommée à la main. */
  });
  if (!courseRef) {
    hud.shopError(playerId, [text("The map could not be created.", hud.COLOURS.bad)]);
    return { ok: false, reason: "create" };
  }

  /* L'emplacement : au large des autres zones du lobby, comme toute map. */
  store.placeInLobby(courseRef);
  const spot = store.courseSpot(courseRef);
  const plan = planForSeed(seed, size, spot);
  /* Le point du chantier : le milieu de la zone, à la hauteur de sol que le
   * plan annonce — c'est là que le joueur attend, sur sa plaque temporaire. */
  const cx = plan.centre[0];
  const cz = plan.centre[2];
  return { ok: true, course: courseRef, seed: seed, size: size, plan: plan, point: [cx, heightAt(plan, cx, cz), cz] };
}

/**
 * Temps 2 : les trois trous de la map générée (départs, greens, tabliers,
 * bunkers, pars estimés), puis sa sauvegarde chez son auteur.
 *
 * Une map sans trou (`layout` vide : un seed sans terre ferme) est retirée du
 * lobby plutôt que laissée là, injouable.
 */
export function layOutGenerated(playerId, made, computed) {
  if (!made || !made.ok) return made || { ok: false };
  /* `computed` : le parcours déjà calculé en morceaux (`layoutSteps`). Sans lui
   * (tests, course), il se calcule d'un coup. */
  const layout = computed || layoutForPlan(made.plan);
  if (!layout.length) {
    store.removeCourse(made.course.id);
    return { ok: false, reason: "layout" };
  }
  for (let i = 0; i < layout.length; i++) {
    /* Les angles des anneaux partent avec le trou : la peinture retrouve ainsi
     * exactement la route du plan, au lieu d'en recalculer une autre. */
    store.addHole(made.course, layout[i].tee, layout[i].hole, layout[i].par, {
      angle0: layout[i].angle0,
      angle1: layout[i].angle1,
    });
  }
  /* Elle est à lui, et elle est nommée : elle part dans sa base avec ses maps
   * bâties à la main (`store.saveOwnMaps`). */
  store.saveOwnMaps(playerId);
  /* Le seed servi : le prochain Play prendra le suivant, sans rien retaper. */
  draftOf(playerId).seedChosen = false;
  return { ok: true, course: made.course, seed: made.seed };
}

/**
 * La map générée d'un joueur, d'un bout à l'autre : le nom, l'emplacement, les
 * trois trous. C'est la version synchrone de `newGeneratedCourse` +
 * `layOutGenerated` — `playGenerated` les sépare pour rendre la main au clic.
 *
 * @returns {{ok:boolean, reason?:string, course?:object, seed?:number, plan?:object}}
 */
export function generatedCourse(playerId) {
  const made = newGeneratedCourse(playerId);
  if (!made.ok) return made;
  const laid = layOutGenerated(playerId, made);
  if (!laid.ok) {
    if (laid.reason === "layout") {
      hud.shopError(playerId, [text("This seed has no dry ground to play on — try again.", hud.COLOURS.bad)]);
    }
    return laid;
  }
  return { ok: true, course: laid.course, seed: laid.seed, plan: made.plan, point: made.point };
}

/* Les générations en cours, par propriétaire : un clic pendant qu'une map se
 * construit ne relance rien (deux générations se marcheraient dessus). Une
 * seule map se construit à la fois, dans tout le lobby — c'est `rebuild.js` qui
 * fait la queue. */
const building = new Map();

/**
 * Le bouton `Play` : une map entièrement générée, jouée tout de suite.
 *
 * Le clic ne calcule pas le parcours (une centaine de millisecondes : dans le
 * rappel du Shop, ça finissait en « InternalError: interrupted »). Il fait le
 * strict nécessaire, et surtout il **emmène le joueur sur place tout de suite** :
 * une plaque temporaire au milieu de la zone, et il voit sa map se tailler
 * autour de lui. Rester dans le Shop devant un message, c'est ce qui donnait
 * envie d'aller cliquer ailleurs.
 *
 * La suite arrive au tick suivant : les trous, puis la manche, qui le
 * téléporte à son départ (même s'il est tombé entre-temps).
 *
 * @returns {{ok:boolean, pending?:boolean, reason?:string, course?:object, seed?:number}}
 */
export function playGenerated(playerId) {
  const key = store.ownerKey(playerId) || String(playerId || "guest");
  if (building.has(key)) {
    hud.info(playerId, [text("Your map is being built — one moment.", hud.COLOURS.info)]);
    return { ok: false, reason: "pending" };
  }

  const made = newGeneratedCourse(playerId);
  if (!made.ok) return made;
  building.set(key, made.course);

  /* Debout sur le chantier : la plaque tombe à la hauteur du futur sol, et le
   * joueur avec. `until` la rend dès que la map est jouable — c'est la manche
   * qui le téléporte ensuite, à son départ. C'est aussi ce qui lève la garde :
   * une seule map se génère à la fois, tant que celle-ci n'est pas jouable. */
  const done = function () {
    if (building.get(key) === made.course) building.delete(key);
  };
  /* « La map est-elle jouable ? » se demande cher (le plan d'une zone de 256 se
   * recalcule) : une fois toutes les cinq passes de la tenue, pas à chaque
   * tick. La manche, elle, démarre dès que `rebuild` a fini. */
  let checks = 0;
  let ready = false;
  standby.hold(playerId, made.point, {
    until: function () {
      if (ready) return true;
      if (checks++ % 5) return false;
      ready = !rebuild.missing(made.course);
      return ready;
    },
    onReady: done,
    onGiveUp: done,
  });
  hud.info(playerId, [
    text(made.course.name + " ", hud.COLOURS.title),
    text("· cutting the ground… stand by, you will be taken to the tee.", hud.COLOURS.info),
  ]);

  /* Le tracé du parcours se calcule **en morceaux** : de 15 à 150 ms pour une
   * zone de 256 × 256, selon le seed — trois fois le budget d'un tick du
   * moteur, qui coupe alors le code du monde (« World code tick:
   * internalError: Interrupted ») juste après le téléport. `layoutSteps` donne
   * un pas par tick (~6 ms), et ce calcul se fait **pendant** que le sol se
   * construit : `zones.markPendingLayout` dit à `rebuild` de ne pas peindre
   * l'herbe tant que les trous n'existent pas. Le joueur, lui, voit sa map
   * sortir de terre tout de suite. */
  afterTicks(function () {
    /* Le sol d'abord : `startCourse` trouve une map pas prête et lance la
     * génération tout de suite (le joueur voit son terrain sortir de terre),
     * pendant que le parcours se calcule à côté. */
    zones.markPendingLayout(made.course);
    const started = startCourse(playerId, made.course.id);
    if (!started || !started.ok) {
      zones.clearPendingLayout(made.course);
      done();
      standby.release(playerId, { restore: true });
      return;
    }

    let timer = null;
    /* Tout ce qui ne doit pas rester en plan : la map s'en va, l'attente de
     * reconstruction aussi, et le joueur retourne là où il était (il est debout
     * sur une plaque au-dessus d'un chantier qui n'aura pas lieu). */
    const abandon = function (message) {
      if (timer) timer.stop();
      rebuild.cancel(made.course);
      zones.clearPendingLayout(made.course);
      store.removeCourse(made.course.id);
      done();
      standby.release(playerId, { restore: true });
      hud.shopError(playerId, [text(message, hud.COLOURS.bad)]);
    };

    const job = layoutSteps(made.plan);
    let ticks = 0;
    let gone = false;
    timer = everyTicks(function () {
      ticks++;
      let state = null;
      try {
        state = job.tick();
      } catch (error) {
        abandon("The map could not be generated — try again.");
        return;
      }
      if (!state.done) {
        /* Parti pendant le calcul : la map se finit (elle est à lui, elle
         * l'attendra), mais personne ne sera téléporté à son départ. */
        if (!gone && typeof api.playerIsInGame === "function" && !api.playerIsInGame(playerId)) gone = true;
        /* Un parcours se trouve en une centaine de pas ; au-delà, quelque chose
         * ne vient pas comme prévu et il vaut mieux le dire que tourner en
         * rond. */
        if (ticks < 1200) return;
        abandon("The map could not be generated — try again.");
        return;
      }
      timer.stop();
      let laid = null;
      try {
        laid = layOutGenerated(playerId, made, state.layout);
      } catch (error) {
        laid = { ok: false };
      }
      if (!laid.ok) {
        abandon("This seed has no dry ground to play on — try again.");
        return;
      }
      /* Les trous sont là : l'herbe peut y aller. `rebuild` repasse de
       * lui-même (`wait` → `grass` → la manche), rien à pousser d'ici. */
      zones.clearPendingLayout(made.course);
      if (gone) done();
    }, 1);
  }, 1);
  return { ok: true, pending: true, course: made.course, seed: made.seed };
}

/** Pratique sur place : rien n'est construit, rien n'est compté. */
/**
 * À l'arrivée d'un joueur : ses maps, sauvegardées dans sa propre base
 * (`store.restoreOwnMaps`), reviennent dans le monde — donc dans Play pour tout
 * le monde. Leur terrain n'est pas reconstruit ici : il le sera à la première
 * partie (`rebuild.js`), pour ne pas faire attendre tout le monde à l'entrée.
 *
 * @returns {Array<object>} les maps restaurées
 */
export function restoreMaps(playerId) {
  const restored = store.restoreOwnMaps(playerId);
  if (!restored.length) return [];
  const names = restored.map(function (entry) {
    return entry.name;
  });
  hud.info(playerId, [
    text("Your maps are back: ", hud.COLOURS.good),
    bold(names.join(", "), hud.COLOURS.title),
    text(" · everyone can play them; the ground is rebuilt when a round starts.", hud.COLOURS.info),
  ]);
  return restored;
}

export function practice(playerId) {
  const result = tutorial.start(playerId, Date.now());
  if (!result.ok) {
    hud.shopError(playerId, [text("Practice unavailable.", hud.COLOURS.bad)]);
    return result;
  }
  return result;
}

/**
 * PRATIQUE : le trou se pose là où le joueur se tient.
 *
 * La pratique n'a pas de départ, donc pas de parcours : c'est le joueur qui
 * choisit où elle finit. Le bouton se clique autant de fois qu'il veut — le
 * trou se déplace, et le compte des coups repart de zéro.
 */
export function placeHoleHere(playerId) {
  const result = session.placePracticeHole(playerId);
  if (!result.ok) {
    const reasons = {
      "not practice": "Practice first: the hole is placed where you stand.",
      "no ground": "Stand on the ground to place the hole.",
      "no hole": "Practice first.",
    };
    hud.shopError(playerId, [text(reasons[result.reason] || "That is not possible right now.", hud.COLOURS.bad)]);
    return result;
  }
  const ball = Number(result.distance);
  const where = Number.isFinite(ball) && ball > 0 ? " · " + ball + " blocks from your ball" : "";
  hud.overShop(playerId, text("Hole placed" + where + ".", hud.COLOURS.good));
  return result;
}

/** PRATIQUE : retirer le trou posé (la balle redevient une balle libre). */
export function removePracticeHole(playerId) {
  const result = session.clearPracticeHole(playerId);
  if (!result.ok) hud.shopError(playerId, [text("There is no hole to remove.", hud.COLOURS.bad)]);
  else hud.overShop(playerId, text("Hole removed.", hud.COLOURS.info));
  return result;
}

export function stopRound(playerId) {
  if (session.stop(playerId)) hud.overShop(playerId, text("Round left.", hud.COLOURS.info));
  else hud.overShop(playerId, text("You were not in a round.", hud.COLOURS.info));
  return true;
}

export function again(playerId) {
  const active = session.get(playerId);
  if (active && active.course) {
    /* Le parcours lui-même, pas son id : le mode pratique n'est pas dans la
     * table et serait introuvable par id. */
    const result = session.start(playerId, active.course, Date.now(), {
      tutorial: active.tutorial,
      holeIndex: 0,
    });
    if (!result.ok) hud.shopError(playerId, [text(result.reason + ".", hud.COLOURS.bad)]);
    return result;
  }
  return startCourse(playerId, null);
}

export function status(playerId) {
  const info = session.describe(playerId, Date.now());
  if (!info) {
    hud.info(playerId, [text("No round in progress. Open the Shop and pick a hole.", hud.COLOURS.info)]);
    return false;
  }
  const weather =
    info.wind && info.wind.enabled
      ? "wind " + Math.round(info.wind.speed * 10) / 10 + " b/s " + info.wind.direction
      : "no wind";
  if (info.tutorial) {
    hud.info(playerId, [
      bold(info.course, hud.COLOURS.title),
      text(" · practice · " + info.strokes + " stroke(s) this ball", hud.COLOURS.stroke),
      text(" · " + (info.club ? info.club + " in hand" : "no club in hand"), info.club ? hud.COLOURS.good : hud.COLOURS.warn),
      text(" · " + weather, hud.COLOURS.info),
      text(" · " + Math.round(info.distance) + " blocks to the ball", hud.COLOURS.info),
      text(" · " + info.time, hud.COLOURS.info),
    ]);
    return true;
  }
  hud.info(playerId, [
    bold(info.course, hud.COLOURS.title),
    text(" · hole " + (info.holeIndex + 1) + "/" + info.holeCount, hud.COLOURS.info),
    text(" · par " + info.par, hud.COLOURS.info),
    text(" · " + info.strokes + " stroke(s)", hud.COLOURS.stroke),
    text(" · " + Math.round(info.distance) + " blocks to the hole", hud.COLOURS.info),
    text(" · " + info.time, hud.COLOURS.info),
    text(" · total " + info.total.strokes + " (" + formatToPar(info.total.toPar) + ")", hud.COLOURS.info),
    text(" · " + (info.club ? info.club + " in hand" : "no club in hand"), info.club ? hud.COLOURS.good : hud.COLOURS.warn),
    text(" · " + weather, hud.COLOURS.info),
  ]);
  return true;
}

export function bringBall(playerId) {
  const result = session.bringBallToPlayer(playerId);
  if (result.ok) {
    hud.overShop(playerId, text("Ball brought to your feet · +1 stroke.", hud.COLOURS.info));
    return true;
  }
  /* Trop près du trou : le bouton serait un téléport gratuit vers le drapeau. */
  if (result.reason === "hole") {
    hud.shopError(playerId, [text("Too close to the hole.", hud.COLOURS.bad)]);
    return false;
  }
  hud.overShop(playerId, text("You are not in a round.", hud.COLOURS.info));
  return false;
}

export function ranking(playerId) {
  const state = draftOf(playerId);
  const active = session.get(playerId);
  const courseId = active ? active.course.id : state.courseId;
  const entries = rank(store.resultsFor(courseId || null));
  say(playerId, hud.ranking(entries.slice(0, 12)));
  return true;
}

export function records(playerId) {
  const list = store.allCourses();
  const rows = [[bold("Personal bests", hud.COLOURS.title)]];
  let found = false;
  for (let i = 0; i < list.length; i++) {
    const best = store.personalBest(playerId, list[i].id);
    if (!best) continue;
    found = true;
    rows.push([
      text("  " + list[i].name + " ", hud.COLOURS.stroke),
      text(formatDuration(best.timeMs) + " · " + best.strokes + " strokes", hud.COLOURS.info),
    ]);
  }
  if (!found) rows.push([text("  No record yet: finish a course.", hud.COLOURS.info)]);
  hud.help(playerId, rows);
  return true;
}

export function listCourses(playerId) {
  const list = store.allCourses();
  const rows = [[bold("Maps", hud.COLOURS.title)]];
  if (!list.length) rows.push([text("  None yet.", hud.COLOURS.info)]);
  const state = draftOf(playerId);
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    const par = item.holes.reduce(function (sum, hole) {
      return sum + (Number(hole.par) || 0);
    }, 0);
    rows.push([
      text("  " + item.name, hud.COLOURS.stroke),
      text("  · " + item.holes.length + " hole(s) · par " + par, hud.COLOURS.info),
      text(state.courseId === item.id ? "  ← editing" : "", hud.COLOURS.good),
    ]);
  }
  hud.help(playerId, rows);
  return true;
}

/* ------------------------------------------------------------------ *
 * Construire
 * ------------------------------------------------------------------ */

export function createCourse(playerId, id, name) {
  const clean = String(id || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .slice(0, 24);
  if (!clean) {
    hud.plainError(playerId, [text("Give the map a name (letters and digits).", hud.COLOURS.bad)]);
    return null;
  }
  const created = store.addCourse(clean, name || clean, {
    owner: store.ownerKey(playerId),
    published: false,
  });
  if (!created) {
    hud.plainError(playerId, [text("A map named \"" + clean + "\" already exists — delete it first, or pick another name.", hud.COLOURS.bad)]);
    return null;
  }
  draftOf(playerId).courseId = created.id;
  hud.info(playerId, [
    text("Map ", hud.COLOURS.good),
    bold(created.name, hud.COLOURS.title),
    text(" created · stand on the tee block and buy ", hud.COLOURS.info),
    text("Mark the tee", hud.COLOURS.stroke),
    text(".", hud.COLOURS.info),
  ]);
  return created;
}

/**
 * Le plan d'une map : c'est lui qui porte la forêt (`planForSeed`), et la même
 * map redonne toujours la même. `null` pour une map sans zone (`/gr new`) :
 * aucune forêt à planter dans le vide.
 */
function planOf(target) {
  const size = Math.round(Number(target.size) || 0);
  const seed = Number(target.seed);
  if (!(size > 0) || !(seed >= 1)) return null;
  return planForSeed(seed, size, store.courseSpot(target));
}



export function markTee(playerId) {
  const standing = course.standingSurface(playerId);
  if (!standing) {
    hud.shopError(playerId, [text("Stand on the ground first.", hud.COLOURS.bad)]);
    return false;
  }
  const target = editingCourse(playerId);
  if (!target) {
    hud.shopError(playerId, [text("No map yet.", hud.COLOURS.bad)]);
    return false;
  }
  const state = draftOf(playerId);
  state.tee = standing;
  const seed = seedOf(target);

  /* Le chemin d'abord (s'il y a déjà une fin), puis le tablier, puis le bloc
   * d'or : dans l'autre ordre, l'herbe recouvrirait la marque. Rien ne bouge en
   * Y : on échange des surfaces. Tous les rayons organiques viennent du seed de
   * la map et de la position : rien n'est tiré au sort. */
  /* Une map entièrement générée garde ses longues routes : un trou marqué à la
   * main dessus est relié de la même façon. */
  const look = {
    size: target.size,
    generated: target.kind === "generated",
    plan: planOf(target),
    /* Les trous déjà posés : le tracé du nouveau ne peut pas les croiser. */
    holes: target.holes,
  };
  const link = marks.linkOperations(standing, state.hole, seed, target.mode, look);
  paint.enqueue(
    link
      .concat(marks.teePad(seed, standing, look))
      .concat([
        /* Les marques passent EN DERNIER, toujours : une marque déjà posée est
         * reposée si le tablier ou la bande pouvait la recouvrir. */
        marks.markerOf(state.hole, GEN.blocks.finish),
        marks.markerOf(standing, GEN.blocks.tee),
      ].filter(Boolean)),
    {
      playerId,
      label: "Tee",
      /* Le tablier est posé : les arbres qui s'y trouvaient sont débités. On ne
       * replante PAS encore, l'herbe n'est pas finie (ce sera `Mark the hole`). */
      then: function () {
        const plan = planOf(target);
        /* Les colonnes tondues : le rough et le fairway sont le même bloc, donc
         * c'est cette liste qui dit à la forêt où ne pas pousser. */
        if (plan) forest.refresh(plan, { playerId, plant: false, mowed: marks.mowedColumns(target, seedOf(target), plan) });
      },
    },
  );

  /* Le trou était déjà marqué (marques faites dans l'autre ordre) : les deux
   * points existent, le trou se pose — et c'est la seule ligne du retour. */
  const placed = placeDraftHole(playerId, PROVISIONAL_PAR);
  hud.overShop(
    playerId,
    placed
      ? text("Hole " + placed.target.holes.length + " added.", hud.COLOURS.info)
      : text("Tee marked.", hud.COLOURS.info),
  );
  return true;
}

export function markHole(playerId) {
  const standing = course.standingSurface(playerId);
  if (!standing) {
    hud.shopError(playerId, [text("Stand on the ground first.", hud.COLOURS.bad)]);
    return false;
  }
  const target = editingCourse(playerId);
  if (!target) {
    hud.shopError(playerId, [text("No map yet.", hud.COLOURS.bad)]);
    return false;
  }
  const state = draftOf(playerId);
  state.hole = standing;
  const seed = seedOf(target);

  /* Le chemin, puis le grand tablier d'herbe, puis le green plus petit, puis
   * la marque : chaque étape recouvre la précédente, la marque recouvre tout.
   * Même seed + mêmes positions = mêmes blocs, au bloc près. */
  const look = {
    size: target.size,
    generated: target.kind === "generated",
    plan: planOf(target),
    holes: target.holes,
  };
  const link = marks.linkOperations(state.tee, standing, seed, target.mode, look);
  paint.enqueue(
    link
      .concat(marks.finishPads(seed, standing, look))
      .concat([marks.markerOf(state.tee, GEN.blocks.tee), marks.markerOf(standing, GEN.blocks.finish)].filter(Boolean)),
    {
      playerId,
      label: "Finish",
      /* L'herbe est posée : c'est SEULEMENT maintenant que la forêt du rough
       * pousse, et elle contourne tout ce que le joueur vient de peindre
       * (tablier, chemin, anneau, green). Voir `src/game/forest.js`. */
      then: function () {
        /* Retirer sous la nouvelle herbe, puis replacer les arbres manquants. */
        const plan = planOf(target);
        if (plan) forest.refresh(plan, { playerId, plant: true, mowed: marks.mowedColumns(target, seed, plan) });
      },
    },
  );

  /* Départ + trou marqués : le trou est posé, sans bouton. Son par viendra de
   * la manche de validation — marquer un trou ne demande plus de le chiffrer. */
  const placed = placeDraftHole(playerId, PROVISIONAL_PAR);
  hud.overShop(
    playerId,
    placed
      ? text("Hole " + placed.target.holes.length + " added.", hud.COLOURS.info)
      : text("Finish marked.", hud.COLOURS.info),
  );
  return true;
}

/**
 * Le mode d'un parcours, à partir de ce que le joueur a choisi dans la liste —
 * un libellé (« Large Whirl ») ou l'identifiant (« large-whirl »).
 *
 * @returns {object|null} une entrée de `PATH_MODES`
 */
function modeFrom(token) {
  const raw = String(token === undefined || token === null ? "" : token).trim().toLowerCase();
  if (!raw) return null;
  if (pathMode(raw)) return pathMode(raw);
  for (let i = 0; i < PATH_MODES.length; i++) {
    if (PATH_MODES[i].label.toLowerCase() === raw) return PATH_MODES[i];
  }
  return null;
}

/**
 * Choisir la forme et la largeur du parcours.
 *
 * C'est un choix d'AVANT : pris avant de marquer, il décide du tracé du premier
 * trou et de tous les suivants. Pris sur une map qui a déjà des trous, il les
 * refait tous — l'ancien tracé est effacé avant que le nouveau soit peint,
 * sinon la map garderait les deux (voir `src/game/pathmode.js`).
 *
 * @param {string} playerId
 * @param {string} token le libellé choisi dans la liste du Shop
 */
export function applyPathMode(playerId, token) {
  const target = editingCourse(playerId);
  if (!target) {
    hud.shopError(playerId, [text("No map yet.", hud.COLOURS.bad)]);
    return false;
  }
  const mode = modeFrom(token);
  if (!mode) {
    hud.shopError(playerId, [text("Pick a mode.", hud.COLOURS.bad)]);
    return false;
  }

  /* Aucun trou encore : le mode est retenu pour la construction qui commence.
   * Il n'y a rien à redessiner, donc rien à attendre. */
  if (!target.holes || !target.holes.length) {
    target.mode = mode.id;
    store.saveCourses();
    store.saveOwnMaps(playerId);
    hud.overShop(playerId, text("Path mode · " + mode.label, hud.COLOURS.info));
    return true;
  }

  if (paint.isRunning()) {
    hud.shopError(playerId, [text("Painting — try again in a moment.", hud.COLOURS.bad)]);
    return false;
  }

  const previous = target.mode || "";
  target.mode = mode.id;
  const result = pathmode.apply(target, {
    playerId: playerId,
    previousMode: previous,
    onDone: function () {
      /* La map a changé : on la réécrit dans la base du lobby et dans celle de
       * son auteur, comme n'importe quelle autre modification. */
      store.saveCourses();
      store.saveOwnMaps(playerId);
    },
  });
  if (!result.ok) {
    target.mode = previous;
    return false;
  }
  return true;
}


/* Le par d'attente d'un trou, avant sa manche de validation : le par définitif
 * vient de ce que le joueur joue (voir `session.finish`). */
const PROVISIONAL_PAR = 3;

/**
 * Le trou en attente (départ marqué + trou marqué) devient un vrai trou. Appelé
 * par les DEUX marques : dès que les deux points existent, le trou est posé —
 * il n'y a pas de bouton « Add the hole ».
 *
 * @returns {{hole:object, target:object}|null} null s'il manque une marque
 */
function placeDraftHole(playerId, par) {
  const target = editingCourse(playerId);
  if (!target) return null;
  const state = draftOf(playerId);
  if (!state.tee || !state.hole) return null;
  const hole = store.addHole(target, state.tee, state.hole, par);
  /* Ses tabliers, son chemin et ses marques sont posés : la map est habillée
   * pour ce monde-ci (voir `rebuild.js`). */
  zones.markDressed(target);
  store.saveOwnMaps(playerId);
  state.tee = null;
  state.hole = null;
  return { hole, target };
}

/**
 * Pose le trou en attente avec un par donné — la console du propriétaire
 * (`/gr add <par>`). Le Shop, lui, n'a plus de bouton : marquer suffit.
 */
export function addHole(playerId, parToken) {
  const target = editingCourse(playerId);
  if (!target) {
    hud.shopError(playerId, [text("No map yet.", hud.COLOURS.bad)]);
    return false;
  }
  const state = draftOf(playerId);
  if (!state.tee) {
    hud.shopError(playerId, [text("Mark the tee first.", hud.COLOURS.bad)]);
    return false;
  }
  if (!state.hole) {
    hud.shopError(playerId, [text("Mark the hole first.", hud.COLOURS.bad)]);
    return false;
  }
  const placed = placeDraftHole(playerId, Math.max(1, Math.round(Number(parToken) || PROVISIONAL_PAR)));
  hud.overShop(
    playerId,
    text("Hole " + placed.target.holes.length + " added · par " + placed.hole.par + " · " + placed.target.name, hud.COLOURS.info),
  );
  return true;
}

/* Le nom d'une course se tape : on garde les caractères lisibles et on borne
 * la longueur, sinon un nom de 200 caractères casse la liste de Play. */
const MAX_NAME = 24;

function cleanName(token) {
  const raw = String(token === undefined || token === null ? "" : token)
    /* Tout ce qui n'est pas imprimable devient une espace : le nom finit
     * dans une liste du Shop et dans le chat. */
    .replace(/[^\x20-\x7e]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return raw.slice(0, MAX_NAME).trim();
}

/**
 * Publie la map en cours d'édition sous un nom : c'est le geste qui la rend
 * jouable par TOUT LE MONDE (sa case apparaît dans Play). Tant qu'elle n'est pas
 * publiée, elle reste un brouillon : son auteur seul la voit dans Play, donc il
 * peut essayer son parcours avant de le montrer.
 *
 * Republiable : publier une map déjà publiée la renomme.
 */
export function publishCourse(playerId, nameToken) {
  const target = editingCourse(playerId);
  if (!target) {
    hud.shopError(playerId, [text("No map yet.", hud.COLOURS.bad)]);
    return false;
  }
  if (!target.holes.length) {
    hud.shopError(playerId, [
      text("Add a hole first. ", hud.COLOURS.bad),
    ]);
    return false;
  }
  const name = cleanName(nameToken);
  if (!name) {
    hud.shopError(playerId, [text("Type a name first.", hud.COLOURS.bad)]);
    return false;
  }
  const first = !store.isPublished(target);
  if (!store.publishCourse(target, name)) {
    hud.shopError(playerId, [text("Could not save the course.", hud.COLOURS.bad)]);
    return false;
  }
  /* La sauvegarde personnelle suit : c'est elle qui ramènera la map dans un
   * autre serveur (voir `store.saveOwnMaps`). */
  store.saveOwnMaps(playerId);
  const holes = target.holes.length;
  if (!first) {
    hud.overShop(playerId, text("Renamed to " + name, hud.COLOURS.info));
    return true;
  }
  /* Tout le monde l'apprend : c'est le moment où la map devient publique. */
  hud.published(name, holes, session.playerName(playerId));
  /* Valider, c'est jouer : la map vient d'être publiée, le joueur part de son
   * départ et son par se déduit de SA manche — le total joué moins un coup
   * (voir `session.finish`). Rien à taper, rien à estimer. */
  startCourse(playerId, target.id, { validation: true });
  return true;
}

export function removeLastHole(playerId) {
  const target = editingCourse(playerId);
  if (!target || !target.holes.length) {
    hud.plainError(playerId, [text("That map has no hole to remove.", hud.COLOURS.bad)]);
    return false;
  }
  const index = target.holes.length;
  store.removeHole(target, index - 1);
  hud.info(playerId, text("Hole " + index + " removed from " + target.name + " · " + target.holes.length + " left.", hud.COLOURS.info));
  return true;
}

/**
 * Supprime une map : la dernière du joueur pour le bouton du Shop (aucun
 * identifiant), celle qu'il nomme pour la console du propriétaire.
 */
export function deleteCourse(playerId, courseId) {
  const doomed = courseId ? store.findCourse(courseId) : editingCourse(playerId);
  if (!doomed) {
    hud.shopError(playerId, [text("No map to delete.", hud.COLOURS.bad)]);
    return false;
  }
  if (!store.owns(doomed, playerId)) {
    hud.shopError(playerId, [text("That map is not yours.", hud.COLOURS.bad)]);
    return false;
  }
  const name = doomed.name;
  if (!store.removeCourse(doomed.id)) {
    hud.shopError(playerId, [text("Unknown map.", hud.COLOURS.bad)]);
    return false;
  }
  if (draftOf(playerId).courseId === doomed.id) draftOf(playerId).courseId = null;
  store.saveOwnMaps(playerId);
  hud.overShop(playerId, text(name + " deleted.", hud.COLOURS.info));
  return true;
}

export function generateZone(playerId, size) {
  const state = draftOf(playerId);
  const seed = mapSeed(playerId);
  const result = generator.start(playerId, {
    seed,
    size: Number(size) || undefined,
    /* La zone devient la map éditée : Mark the tee / Mark the hole tombent
     * directement dessus. Le seed du brouillon avance d'un cran : le prochain
     * Generate fera un autre terrain sans rien retaper, et le seed utilisé
     * reste lisible dans la map (`course.seed`). */
    onCourse(courseRef) {
      state.courseId = courseRef.id;
      /* Le seed servi : le prochain Generate prendra le libre suivant (un seed
       * tapé à la main ne resservira pas pour une deuxième zone). */
      state.seedChosen = false;
      if (Number(courseRef.seed) === seed) state.seed = seed + 1;
      /* La map naît dans la base du lobby ET dans la sauvegarde de son auteur :
       * elle pourra être rejouée ailleurs (voir `store.saveOwnMaps`). */
      store.saveOwnMaps(playerId);
      /* Les boutons de Create étaient gris (aucune map) : la zone existe
       * maintenant, ils doivent s'allumer sans rouvrir le Shop. */
      notifyChange(playerId);
    },
  });
  if (!result.ok) hud.shopError(playerId, [text(result.reason, hud.COLOURS.bad)]);
  return result;
}

/** Recalcule chaque par depuis la distance réelle départ → trou, puis sauve. */
export function recomputePars(playerId) {
  const reach = Number(store.settings().shotEstimate) || 90;
  const rows = [[bold("Pars from a " + reach + "-block shot", hud.COLOURS.title)]];
  const courses = store.allCourses();
  for (let i = 0; i < courses.length; i++) {
    const item = courses[i];
    let total = 0;
    let changed = 0;
    for (let j = 0; j < item.holes.length; j++) {
      const hole = item.holes[j];
      const par = estimatePar(course.holeDistance(hole), reach);
      if (hole.par !== par) changed++;
      hole.par = par;
      total += par;
    }
    rows.push([
      text("  " + item.name + " ", hud.COLOURS.stroke),
      text(item.holes.length + " holes · par " + total + " · " + changed + " changed", hud.COLOURS.info),
    ]);
  }
  store.saveCourses();
  rows.push([text("  Saved.", hud.COLOURS.good)]);
  hud.help(playerId, rows);
  return true;
}

export function dumpCourses(playerId) {
  hud.info(playerId, text("Map table (paste it into src/config.js):", hud.COLOURS.info));
  hud.help(playerId, store.coursesAsCode().split("\n"));
  return true;
}

export function reloadStore(playerId) {
  store.reload();
  /* Ce qui existe dans le monde est relu sur place (voir `zones.groundAt`) :
   * on repart de zéro plutôt que de croire l'ancienne table. */
  zones.reset();
  hud.info(playerId, text("Maps and tuning reloaded from the lobby database.", hud.COLOURS.info));
  return true;
}

export function clearResults(playerId) {
  store.clearResults();
  hud.info(playerId, text("Session leaderboard cleared.", hud.COLOURS.info));
  return true;
}

/* ------------------------------------------------------------------ *
 * Vent, clubs, réglages
 * ------------------------------------------------------------------ */

export function windInfo(playerId) {
  const info = wind.state();
  if (!info.enabled) {
    hud.info(playerId, [text("Wind is off", hud.COLOURS.warn), text(" · shots fly straight.", hud.COLOURS.info)]);
    return info;
  }
  hud.info(playerId, [
    text("Wind ", hud.COLOURS.title),
    text(info.direction, hud.COLOURS.stroke),
    text(info.enabled ? " · " + Math.round(info.speed * 10) / 10 + " b/s · higher shots drift more" : " · shots fly straight", hud.COLOURS.info),
  ]);
  return info;
}

export function windToggle(playerId) {
  const info = wind.state();
  wind.setEnabled(!info.enabled, Date.now());
  hud.info(playerId, text("Wind " + (info.enabled ? "off" : "on") + ".", hud.COLOURS.info));
  return true;
}

export function windGust(playerId) {
  wind.gust(Date.now());
  const info = wind.state();
  hud.info(playerId, [
    text("Gust: ", hud.COLOURS.good),
    text(info.direction + " · " + Math.round(info.speed * 10) / 10 + " b/s", hud.COLOURS.stroke),
  ]);
  return true;
}

export function clubsInfo(playerId) {
  const list = clubs.all();
  const held = clubs.held(playerId);
  const rows = [[bold("Clubs — hold the item to swing", hud.COLOURS.title)]];
  for (let i = 0; i < list.length; i++) {
    const club = list[i];
    const current = held && held.id === club.id;
    rows.push([
      text("  " + club.name + (current ? " (in hand)" : ""), current ? hud.COLOURS.good : hud.COLOURS.stroke),
      text("  " + club.item, hud.COLOURS.title),
      text("  · " + club.description, hud.COLOURS.info),
    ]);
  }
  rows.push([text("  Each club sets the power and the arc; aim with the camera. No club in hand, no swing.", hud.COLOURS.info)]);
  hud.help(playerId, rows);
  return true;
}

export function giveClubs(playerId) {
  const added = clubs.giveMissing(playerId);
  hud.info(playerId, [
    text("Clubs missing from your inventory: ", hud.COLOURS.info),
    bold(String(added), added > 0 ? hud.COLOURS.good : hud.COLOURS.info),
    text(added > 0 ? " added (named and described)." : " none left to add.", hud.COLOURS.info),
  ]);
  return true;
}

export function renameClubs(playerId) {
  const renamed = clubs.reissue(playerId);
  hud.info(playerId, [
    text("Clubs renamed in your inventory: ", hud.COLOURS.info),
    bold(String(renamed), renamed > 0 ? hud.COLOURS.good : hud.COLOURS.info),
    text(renamed > 0 ? " — the plain items were replaced by named clubs." : " nothing to rename.", hud.COLOURS.info),
  ]);
  return true;
}

export function setSetting(playerId, key, value) {
  if (!key || value === undefined || value === null || value === "") {
    hud.plainError(playerId, [text("Missing value for " + key + ".", hud.COLOURS.bad)]);
    return false;
  }
  if (!store.setSetting(key, value)) {
    hud.plainError(playerId, [text("Bad value: " + key + " = " + value, hud.COLOURS.bad)]);
    return false;
  }
  store.saveSettings();
  hud.info(playerId, [
    text(key + " = ", hud.COLOURS.info),
    bold(String(store.settings()[key]), hud.COLOURS.good),
    text(" (saved)", hud.COLOURS.info),
  ]);
  return true;
}

export function resetSettings(playerId) {
  store.resetSettings();
  hud.info(playerId, text("Tuning reset to the config.js values.", hud.COLOURS.info));
  return true;
}

export function settingsInfo(playerId, which) {
  const values = which === "defaults" ? store.defaultSettings() : store.settings();
  const keys = store.settingKeys();
  const rows = [[bold(which === "defaults" ? "Defaults (config.js)" : "Current tuning", hud.COLOURS.title)]];
  let line = [];
  for (let i = 0; i < keys.length; i++) {
    line.push(keys[i] + "=" + values[keys[i]]);
    if (line.length === 3) {
      rows.push([text("  " + line.join("  "), hud.COLOURS.info)]);
      line = [];
    }
  }
  if (line.length) rows.push([text("  " + line.join("  "), hud.COLOURS.info)]);
  hud.help(playerId, rows);
  return true;
}

export function showPosition(playerId) {
  let pos = null;
  try {
    pos = api.getPosition(playerId);
  } catch (_) {}
  const standing = course.standingBlock(playerId);
  if (!pos || !standing) {
    hud.plainError(playerId, [text("Could not read your position.", hud.COLOURS.bad)]);
    return false;
  }
  const under = course.blockName(standing[0], standing[1], standing[2]);
  const facing = course.facingHorizontal(playerId);
  const front = [
    Math.floor(pos[0] + facing[0] * 2),
    Math.floor(pos[1] - 0.5),
    Math.floor(pos[2] + facing[1] * 2),
  ];
  const frontBlock = course.blockName(front[0], front[1], front[2]);
  hud.info(playerId, [
    text("standing on ", hud.COLOURS.info),
    bold("[" + standing.join(", ") + "]", hud.COLOURS.stroke),
    text(" " + (under || "?"), hud.COLOURS.info),
    text(" · ahead: " + (frontBlock || "?") + " [" + front.join(", ") + "]", hud.COLOURS.info),
  ]);
  say(playerId, [text(course.pasteHole(standing, null, 3), hud.COLOURS.stroke)]);
  return true;
}

/** Les règles, en chat : le Shop n'a pas de place pour un paragraphe. */
export function howToPlay(playerId) {
  hud.help(playerId, [
    [bold("Golf Rush", hud.COLOURS.title)],
    [text("  1. Open the Shop and pick a hole, or Practice where you stand.", hud.COLOURS.info)],
    [text("  2. Your ball appears nearby — follow the arrow to it.", hud.COLOURS.info)],
    [text("  3. Hold a club (Putter, Iron, Driver, Wedge) and stand next to the ball.", hud.COLOURS.info)],
    [text("  4. Hold left click to charge, release to shoot. Aim with the camera:", hud.COLOURS.info)],
    [text("     look up for a high arc, down for a flat putt.", hud.COLOURS.info)],
    [text("  5. Wind pushes high shots further than low ones.", hud.COLOURS.info)],
    [text("  Lowest total time wins; strokes break ties.", hud.COLOURS.stroke)],
  ]);
  return true;
}
