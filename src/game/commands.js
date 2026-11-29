/* The chat commands: `/gr …`.
 *
 * Two families, and that is on purpose:
 *   - PLAY: start, practice, stop, again, status, ball, top, pb;
 *   - BUILD: pos, new, use, tee, holepos, add, delhole, delmap, dump, autopar.
 *
 * The second family exists because a course is built by walking: stand on the
 * tee block, `/gr tee`, walk to the hole, `/gr holepos`, `/gr add 3`, and the
 * hole is in — no editor, no JSON. `/gr autopar` recomputes every par from the
 * real distances once the shot is calibrated, and `/gr dump` gives the table
 * to paste into `src/config.js` so it is versioned.
 *
 * Everything a player reads here is English; the game is for English-speaking
 * players.
 */

import { estimatePar, rank } from "../core/round.js";
import { formatDuration, formatToPar } from "../utils/math.js";
import { bold, say, text } from "../utils/text.js";
import * as clubs from "./clubs.js";
import * as course from "./course.js";
import * as generator from "./generator.js";
import * as hud from "./hud.js";
import * as session from "./session.js";
import * as store from "./store.js";
import * as wind from "./wind.js";
import * as tutorial from "./tutorial.js";

/* Per-player build draft: the last tee and hole blocks marked, waiting for
 * `/gr add`. */
const scratch = new Map();

function scratchFor(playerId) {
  let state = scratch.get(playerId);
  if (!state) {
    state = { courseId: null, tee: null, hole: null };
    scratch.set(playerId, state);
  }
  return state;
}

export function forgetPlayer(playerId) {
  scratch.delete(playerId);
}

function ownerOnly(playerId) {
  if (store.isOwner(playerId)) return true;
  hud.plainError(playerId, [text("Only the world owner can do that.", hud.COLOURS.bad)]);
  return false;
}

function editCourse(playerId) {
  const state = scratchFor(playerId);
  const selected = state.courseId ? store.findCourse(state.courseId) : null;
  if (selected) return selected;
  const list = store.allCourses();
  if (!list.length) return null;
  state.courseId = list[0].id;
  return list[0];
}

function showHelp(playerId) {
  const t = text;
  const c = hud.COLOURS;
  const rows = [
    [bold("Golf Rush — commands", c.title)],
    [t("/gr start [map]", c.stroke), t("  play a course (default: the first one)", c.info)],
    [t("/gr practice", c.stroke), t("  practice here, nothing is built, nothing is scored", c.info)],
    [t("/gr stop", c.stroke), t("  leave the round", c.info), t("   ·  ", c.info), t("/gr again", c.stroke), t("  replay the same course", c.info)],
    [t("/gr status", c.stroke), t("  hole, strokes, distance, time", c.info)],
    [t("/gr ball", c.stroke), t("  bring my ball to me (+1 stroke)", c.info), t("   ·  ", c.info), t("/gr clubs", c.stroke), t("  the clubs and their items", c.info)],
    [t("/gr wind", c.stroke), t("  current wind", c.info), t("   ·  ", c.info), t("/gr wind now", c.stroke), t("  force a gust (owner)", c.info), t("   ·  ", c.info), t("/gr wind off", c.stroke), t(" | ", c.info), t("on", c.stroke), t(" (owner)", c.info)],
    [t("/gr top", c.stroke), t("  session leaderboard", c.info), t("   ·  ", c.info), t("/gr pb", c.stroke), t("  my records", c.info)],
    [bold("Build a course", c.title)],
    [t("/gr new <id> [name]", c.stroke), t("  create a course", c.info), t("   ·  ", c.info), t("/gr use <id>", c.stroke), t("  select it", c.info)],
    [t("/gr pos", c.stroke), t("  my position and the block under me", c.info)],
    [t("/gr tee", c.stroke), t("  mark the tee here", c.info), t("   ·  ", c.info), t("/gr holepos", c.stroke), t("  mark the hole here", c.info)],
    [t("/gr add [par]", c.stroke), t("  add the marked hole", c.info), t("   ·  ", c.info), t("/gr delhole <n>", c.stroke), t("  remove it", c.info)],
    [t("/gr random [size]", c.stroke), t("  build a procedural zone far away and teleport there (owner)", c.info)],
    [t("/gr autopar", c.stroke), t("  recompute every par from the distances", c.info)],
    [t("/gr dump", c.stroke), t("  the table to paste into src/config.js", c.info)],
    [bold("Tuning", c.title), t("  /gr set <key> <value>", c.stroke), t("  (owner)", c.info), t("   ·  ", c.info), t("/gr settings", c.stroke), t("  current values", c.info)],
    [bold("Clubs", c.title), t("  hold ", c.info), t("Iron Hoe", c.stroke), t(" Putter · ", c.info), t("Iron Hammer", c.stroke), t(" Iron · ", c.info), t("Homing Beacon", c.stroke), t(" Driver · ", c.info), t("Wrench", c.stroke), t(" Wedge · ", c.info), t("/gr clubs", c.stroke), t(" (give / rename)", c.info)],
    [bold("Shot: ", c.info), t("club in hand + next to your ball", c.stroke), t(", then hold ", c.info), t("left click", c.stroke), t(" to charge, ", c.info), t("release", c.stroke), t(" to shoot. ", c.info), t("Aim with the camera: look up for a high arc, down for a flat putt.", c.info)],
  ];
  hud.help(playerId, rows);
}

function showSettings(playerId, values, title) {
  const keys = store.settingKeys();
  const rows = [[bold(title, hud.COLOURS.title)]];
  let line = [];
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    line.push(key + "=" + values[key]);
    if (line.length === 3) {
      rows.push([text("  " + line.join("  "), hud.COLOURS.info)]);
      line = [];
    }
  }
  if (line.length) rows.push([text("  " + line.join("  "), hud.COLOURS.info)]);
  hud.help(playerId, rows);
}

function showCourses(playerId) {
  const list = store.allCourses();
  if (!list.length) {
    hud.warn(playerId, text("No course yet. `/gr new <id>` to create one, `/gr practice` to test right away.", hud.COLOURS.warn));
    return;
  }
  const state = scratchFor(playerId);
  const rows = [[bold("Courses", hud.COLOURS.title)]];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    const selected = state.courseId === item.id ? " ←" : "";
    const par = item.holes.reduce(function (sum, hole) {
      return sum + (Number(hole.par) || 0);
    }, 0);
    rows.push([
      text("  " + item.id, hud.COLOURS.stroke),
      text("  " + item.name + " · " + item.holes.length + " hole(s) · par " + par + selected, hud.COLOURS.info),
    ]);
  }
  hud.help(playerId, rows);
}

function showPosition(playerId) {
  let pos = null;
  try {
    pos = api.getPosition(playerId);
  } catch (_) {}
  const standing = course.standingBlock(playerId);
  if (!pos || !standing) {
    hud.plainError(playerId, [text("Could not read your position.", hud.COLOURS.bad)]);
    return;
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
}

function startRound(playerId, mapId) {
  let target = mapId ? store.findCourse(mapId) : null;
  if (mapId && !target) {
    hud.plainError(playerId, [text("Unknown course: " + mapId + ". `/gr maps` lists them.", hud.COLOURS.bad)]);
    return;
  }
  if (!target) {
    const state = scratchFor(playerId);
    target = (state.courseId && store.findCourse(state.courseId)) || store.firstCourse();
  }
  if (!target) {
    hud.plainError(playerId, [text("No course defined. `/gr practice` to test, `/gr new <id>` to create one.", hud.COLOURS.bad)]);
    return;
  }
  const result = session.start(playerId, target, Date.now());
  if (!result.ok) hud.plainError(playerId, [text(result.reason + ".", hud.COLOURS.bad)]);
}

function addHole(playerId, parToken) {
  const target = editCourse(playerId);
  if (!target) {
    hud.plainError(playerId, [text("No course yet: `/gr new <id>` first.", hud.COLOURS.bad)]);
    return;
  }
  const state = scratchFor(playerId);
  if (!state.tee) {
    hud.plainError(playerId, [text("Stand on the tee and type `/gr tee` first.", hud.COLOURS.bad)]);
    return;
  }
  if (!state.hole) {
    hud.plainError(playerId, [text("Stand on the hole and type `/gr holepos` first.", hud.COLOURS.bad)]);
    return;
  }
  const par = Math.max(1, Math.round(Number(parToken) || 3));
  const hole = store.addHole(target, state.tee, state.hole, par);
  say(playerId, [
    text("Hole " + target.holes.length + " added to ", hud.COLOURS.good),
    bold(target.id, hud.COLOURS.stroke),
    text(" · " + target.holes.length + " hole(s) total · " + Math.round(course.holeDistance(hole)) + " blocks", hud.COLOURS.info),
  ]);
  say(playerId, [text("  " + course.pasteHole(hole.tee, hole.hole, hole.par), hud.COLOURS.stroke)]);
  state.tee = null;
  state.hole = null;
}

function practiceRound(playerId) {
  const result = tutorial.start(playerId, Date.now());
  if (!result.ok) hud.plainError(playerId, [text("Practice unavailable: " + result.reason + ".", hud.COLOURS.bad)]);
}

/** Recompute every par from the real tee → hole distance, then save. */
function recomputePars(playerId) {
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
      text("  " + item.id + " ", hud.COLOURS.stroke),
      text(item.holes.length + " holes · par " + total + " · " + changed + " changed", hud.COLOURS.info),
    ]);
  }
  store.saveCourses();
  rows.push([text("  Paste the result with `/gr dump` if you keep courses in config.js.", hud.COLOURS.info)]);
  hud.help(playerId, rows);
}

/**
 * The four clubs, their item and what they do. `give` hands the player any
 * club they are missing (`api.giveItem`), so a new player can play without an
 * admin opening an inventory.
 */
function showClubs(playerId, give, rename) {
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
  if (give) {
    const added = clubs.giveMissing(playerId);
    rows.push([
      text("  Clubs missing from your inventory: ", hud.COLOURS.info),
      bold(String(added), added > 0 ? hud.COLOURS.good : hud.COLOURS.info),
      text(added > 0 ? " added (named and described)." : " none (or the inventory API is unavailable).", hud.COLOURS.info),
    ]);
  }
  if (rename) {
    const renamed = clubs.reissue(playerId);
    rows.push([
      text("  Clubs renamed in your inventory: ", hud.COLOURS.info),
      bold(String(renamed), renamed > 0 ? hud.COLOURS.good : hud.COLOURS.info),
      text(renamed > 0 ? " — the plain items were replaced by named clubs." : " none (the inventory API is unavailable).", hud.COLOURS.info),
    ]);
  }
  hud.help(playerId, rows);
}

/**
 * `/gr wind` : l'état du vent. `/gr wind on|off` le coupe (propriétaire),
 * `/gr wind now` provoque une rafale immédiate (propriétaire) — pratique pour
 * vérifier la déviation sans attendre 45 s.
 */
function showWind(playerId, argument) {
  const verb = String(argument || "").toLowerCase();
  if (verb === "on" || verb === "off") {
    if (!ownerOnly(playerId)) return;
    wind.setEnabled(verb === "on", Date.now());
    hud.info(playerId, [
      text("Wind ", hud.COLOURS.info),
      bold(verb === "on" ? "on" : "off", verb === "on" ? hud.COLOURS.good : hud.COLOURS.warn),
      text(verb === "on" ? " — shots in the air will drift again." : " — shots fly straight and particles stop.", hud.COLOURS.info),
    ]);
    return;
  }
  if (verb === "now") {
    if (!ownerOnly(playerId)) return;
    const fresh = wind.gust(Date.now());
    hud.info(playerId, [
      text("Gust forced: ", hud.COLOURS.info),
      bold("toward the " + fresh.direction, hud.COLOURS.stroke),
      text(" · " + Math.round(fresh.speed * 10) / 10 + " b/s", hud.COLOURS.info),
    ]);
    return;
  }

  const info = wind.state();
  hud.info(playerId, [
    bold("Wind ", hud.COLOURS.title),
    text(info.enabled ? "toward the " + info.direction : "off", info.enabled ? hud.COLOURS.stroke : hud.COLOURS.warn),
    text(info.enabled ? " · " + Math.round(info.speed * 10) / 10 + " b/s · higher shots drift more" : " · shots fly straight", hud.COLOURS.info),
  ]);
  say(playerId, [text("  /gr wind now", hud.COLOURS.stroke), text("  force a gust (owner)   ·  ", hud.COLOURS.info), text("/gr wind off", hud.COLOURS.stroke), text(" | ", hud.COLOURS.info), text("on", hud.COLOURS.stroke), text(" (owner)", hud.COLOURS.info)]);
}

function showRanking(playerId) {
  const state = scratchFor(playerId);
  const active = session.get(playerId);
  const courseId = active ? active.course.id : state.courseId;
  const entries = rank(store.resultsFor(courseId || null));
  say(playerId, hud.ranking(entries.slice(0, 12)));
}

function showRecords(playerId) {
  const list = store.allCourses();
  const rows = [[bold("Personal bests", hud.COLOURS.title)]];
  let found = false;
  for (let i = 0; i < list.length; i++) {
    const best = store.personalBest(playerId, list[i].id);
    if (!best) continue;
    found = true;
    rows.push([
      text("  " + list[i].id + " ", hud.COLOURS.stroke),
      text(formatDuration(best.timeMs) + " · " + best.strokes + " strokes", hud.COLOURS.info),
    ]);
  }
  if (!found) rows.push([text("  No record yet: finish a course.", hud.COLOURS.info)]);
  hud.help(playerId, rows);
}

/**
 * Entry point: called by `playerCommand`.
 * @returns {boolean} true if the command was ours (the chat is then consumed).
 */
export function handle(playerId, raw) {
  const input = String(raw === undefined || raw === null ? "" : raw).trim();
  if (!input) return false;
  const cleaned = input.replace(/^[!/]/, "").trim();
  const parts = cleaned.split(/\s+/);
  const head = (parts.shift() || "").toLowerCase();
  if (head !== "gr" && head !== "golf" && head !== "golfrush") return false;

  const verb = (parts.shift() || "help").toLowerCase();
  const argument = parts[0];

  switch (verb) {
    case "help":
    case "?":
      showHelp(playerId);
      return true;

    case "start":
    case "play":
    case "go":
      startRound(playerId, argument);
      return true;

    case "practice":
    case "tutorial":
    case "train":
      practiceRound(playerId);
      return true;

    case "again":
    case "restart": {
      const active = session.get(playerId);
      /* Replay the course OBJECT, not its id: practice mode is not in the
       * table and would not be found by id. */
      if (active && active.course) {
        const result = session.start(playerId, active.course, Date.now(), { tutorial: active.tutorial });
        if (!result.ok) hud.plainError(playerId, [text(result.reason + ".", hud.COLOURS.bad)]);
        return true;
      }
      startRound(playerId, argument);
      return true;
    }

    case "stop":
    case "quit":
    case "leave":
      if (session.stop(playerId)) hud.info(playerId, text("Round left.", hud.COLOURS.info));
      else hud.info(playerId, text("You are not in a round.", hud.COLOURS.info));
      return true;

    case "status":
    case "score": {
      const info = session.describe(playerId, Date.now());
      if (!info) {
        hud.info(playerId, text("No round in progress. `/gr start` or `/gr practice`.", hud.COLOURS.info));
        return true;
      }
      if (info.tutorial) {
        hud.info(playerId, [
          bold(info.course, hud.COLOURS.title),
          text(" · practice · " + info.strokes + " stroke(s) this ball", hud.COLOURS.stroke),
          text(" · " + (info.club ? info.club + " in hand" : "no club in hand"), info.club ? hud.COLOURS.good : hud.COLOURS.warn),
        text(info.wind && info.wind.enabled ? " · wind " + Math.round(info.wind.speed * 10) / 10 + " b/s " + info.wind.direction : " · no wind", hud.COLOURS.info),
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
        text(info.wind && info.wind.enabled ? " · wind " + Math.round(info.wind.speed * 10) / 10 + " b/s " + info.wind.direction : " · no wind", hud.COLOURS.info),
      ]);
      return true;
    }

    case "ball":
      if (session.bringBallToPlayer(playerId)) {
        hud.info(playerId, text("Ball brought to your feet · +1 stroke.", hud.COLOURS.info));
      } else {
        hud.info(playerId, text("You are not in a round.", hud.COLOURS.info));
      }
      return true;

    case "top":
    case "leaderboard":
      showRanking(playerId);
      return true;

    case "pb":
    case "records":
      showRecords(playerId);
      return true;

    case "maps":
    case "courses":
      showCourses(playerId);
      return true;

    case "wind":
    case "vent":
      showWind(playerId, argument);
      return true;

    case "clubs":
    case "club":
      showClubs(playerId, (argument || "").toLowerCase() === "give", (argument || "").toLowerCase() === "rename");
      return true;

    case "new": {
      if (!ownerOnly(playerId)) return true;
      if (!argument) {
        hud.plainError(playerId, [text("Usage: /gr new <id> [name]", hud.COLOURS.bad)]);
        return true;
      }
      const name = parts.slice(1).join(" ") || argument;
      const created = store.addCourse(argument, name);
      if (!created) {
        hud.plainError(playerId, [text("That course already exists: " + argument, hud.COLOURS.bad)]);
        return true;
      }
      scratchFor(playerId).courseId = created.id;
      hud.info(playerId, text("Course \"" + created.name + "\" created. Mark the tee: `/gr tee`.", hud.COLOURS.good));
      return true;
    }

    case "use":
    case "edit": {
      if (!argument) {
        hud.plainError(playerId, [text("Usage: /gr use <id>", hud.COLOURS.bad)]);
        return true;
      }
      const target = store.findCourse(argument);
      if (!target) {
        hud.plainError(playerId, [text("Unknown course: " + argument, hud.COLOURS.bad)]);
        return true;
      }
      scratchFor(playerId).courseId = target.id;
      hud.info(playerId, text("Editing " + target.name + " (" + target.holes.length + " hole(s)).", hud.COLOURS.info));
      return true;
    }

    case "pos":
    case "where":
      showPosition(playerId);
      return true;

    case "tee": {
      const standing = course.standingBlock(playerId);
      if (!standing) {
        hud.plainError(playerId, [text("Could not read your position.", hud.COLOURS.bad)]);
        return true;
      }
      const state = scratchFor(playerId);
      state.tee = standing;
      const target = editCourse(playerId);
      hud.info(playerId, [
        text("Tee marked ", hud.COLOURS.good),
        bold("[" + standing.join(", ") + "]", hud.COLOURS.stroke),
        text(" · course " + (target ? target.id : "none (run `/gr new`)") + " · now mark the hole: `/gr holepos`", hud.COLOURS.info),
      ]);
      return true;
    }

    case "holepos":
    case "pin": {
      const standing = course.standingBlock(playerId);
      if (!standing) {
        hud.plainError(playerId, [text("Could not read your position.", hud.COLOURS.bad)]);
        return true;
      }
      const state = scratchFor(playerId);
      state.hole = standing;
      hud.info(playerId, [
        text("Hole marked ", hud.COLOURS.good),
        bold("[" + standing.join(", ") + "]", hud.COLOURS.stroke),
        text(" · `/gr add 3` to add the hole (par 3).", hud.COLOURS.info),
      ]);
      return true;
    }

    case "add":
      if (!ownerOnly(playerId)) return true;
      addHole(playerId, argument);
      return true;

    case "delhole": {
      if (!ownerOnly(playerId)) return true;
      const target = editCourse(playerId);
      const index = Math.round(Number(argument));
      if (!target || !Number.isFinite(index)) {
        hud.plainError(playerId, [text("Usage: /gr delhole <number>", hud.COLOURS.bad)]);
        return true;
      }
      if (!store.removeHole(target, index - 1)) {
        hud.plainError(playerId, [text("Invalid hole number (1 → " + target.holes.length + ").", hud.COLOURS.bad)]);
        return true;
      }
      hud.info(playerId, text("Hole " + index + " removed from " + target.id + ".", hud.COLOURS.info));
      return true;
    }

    case "delmap": {
      if (!ownerOnly(playerId)) return true;
      if (!argument || !store.removeCourse(argument)) {
        hud.plainError(playerId, [text("Usage: /gr delmap <id>", hud.COLOURS.bad)]);
        return true;
      }
      if (scratchFor(playerId).courseId === argument) scratchFor(playerId).courseId = null;
      hud.info(playerId, text("Course \"" + argument + "\" removed.", hud.COLOURS.info));
      return true;
    }

    case "random":
    case "gen":
    case "generate": {
      if (!ownerOnly(playerId)) return true;
      const result = generator.start(playerId, { size: Number(argument) || undefined });
      if (!result.ok) hud.plainError(playerId, [text(result.reason + ".", hud.COLOURS.bad)]);
      return true;
    }

    case "autopar": {
      if (!ownerOnly(playerId)) return true;
      recomputePars(playerId);
      return true;
    }

    case "dump": {
      if (!ownerOnly(playerId)) return true;
      hud.info(playerId, text("Course table (paste it into src/config.js):", hud.COLOURS.info));
      hud.help(playerId, store.coursesAsCode().split("\n"));
      return true;
    }

    case "set": {
      if (!ownerOnly(playerId)) return true;
      const key = argument;
      const value = parts[1];
      if (!key || value === undefined) {
        hud.plainError(playerId, [text("Usage: /gr set <key> <value> · `/gr settings` lists the keys.", hud.COLOURS.bad)]);
        return true;
      }
      if (!store.setSetting(key, value)) {
        hud.plainError(playerId, [text("Unknown key or bad value: " + key + " = " + value, hud.COLOURS.bad)]);
        return true;
      }
      store.saveSettings();
      hud.info(playerId, [
        text(key + " = ", hud.COLOURS.info),
        bold(String(store.settings()[key]), hud.COLOURS.good),
        text(" (saved)", hud.COLOURS.info),
      ]);
      return true;
    }

    case "settings":
      showSettings(playerId, store.settings(), "Current tuning");
      return true;

    case "defaults":
      showSettings(playerId, store.defaultSettings(), "Defaults (config.js)");
      return true;

    case "reset": {
      if (!ownerOnly(playerId)) return true;
      store.resetSettings();
      hud.info(playerId, text("Tuning reset to the config.js values.", hud.COLOURS.info));
      return true;
    }

    case "reload":
      if (!ownerOnly(playerId)) return true;
      store.reload();
      hud.info(playerId, text("Courses and tuning reloaded from the lobby database.", hud.COLOURS.info));
      return true;

    case "clear":
      if (!ownerOnly(playerId)) return true;
      store.clearResults();
      hud.info(playerId, text("Session leaderboard cleared.", hud.COLOURS.info));
      return true;

    default:
      hud.plainError(playerId, [text("Unknown command: " + verb + ". `/gr help`.", hud.COLOURS.bad)]);
      return true;
  }
}
