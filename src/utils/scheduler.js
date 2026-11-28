/* Ordonnanceur en ticks.
 *
 * Bloxd n'offre pas de minuterie fiable pour du code de monde : `setTimeout`
 * et `setInterval` natifs ne sont pas garantis dans tous les contextes
 * d'exécution. Tout ce qui doit arriver « dans un moment » ici est donc une
 * liste de rappels avancés par `step()`, appelé une fois par tick (20 ticks
 * par seconde). Même approche que `src/utils/scheduler.js` de Dungeon Break.
 *
 * Un rappel qui lève une exception n'arrête pas les autres : il est compté et
 * désactivé après plusieurs échecs consécutifs, pour ne pas inonder le chat.
 */

const MAX_CONSECUTIVE_FAILURES = 4;
const MAX_ERROR_LOGS = 3;

let currentTick = 0;
let timers = [];
let loggedErrors = 0;

function reportError(error) {
  if (loggedErrors >= MAX_ERROR_LOGS) return;
  loggedErrors++;
  try {
    api.log("[Golf Rush] rappel planifié en échec : " + (error && error.message ? error.message : error));
  } catch (_) {
    /* Rien à faire de plus : un log impossible ne doit pas relancer l'erreur. */
  }
}

function push(callback, delayTicks, intervalTicks) {
  const timer = {
    callback,
    nextTick: currentTick + Math.max(0, Math.ceil(delayTicks)),
    interval: intervalTicks || 0,
    active: true,
    failures: 0,
  };
  timers.push(timer);
  return {
    stop() {
      timer.active = false;
    },
  };
}

/** Exécute `callback` au tick courant + `delayTicks`. */
export function afterTicks(callback, delayTicks) {
  return push(callback, Number(delayTicks) || 0, 0);
}

/** Exécute `callback` tous les `intervalTicks`, indéfiniment. */
export function everyTicks(callback, intervalTicks) {
  return push(callback, Number(intervalTicks) || 1, Math.max(1, Math.ceil(Number(intervalTicks) || 1)));
}

/** Avance d'un tick et exécute ce qui est dû. Appelé depuis `tick`. */
export function step() {
  currentTick++;
  if (timers.length === 0) return;
  const due = [];
  const kept = [];
  for (let i = 0; i < timers.length; i++) {
    const timer = timers[i];
    if (!timer.active) continue;
    if (timer.nextTick <= currentTick) due.push(timer);
    kept.push(timer);
  }
  timers = kept;
  for (let i = 0; i < due.length; i++) {
    const timer = due[i];
    try {
      timer.callback();
      timer.failures = 0;
    } catch (error) {
      timer.failures++;
      reportError(error);
      if (timer.failures >= MAX_CONSECUTIVE_FAILURES) timer.active = false;
    }
    if (!timer.active) continue;
    if (timer.interval > 0) timer.nextTick = currentTick + timer.interval;
    else timer.active = false;
  }
}

/** Nombre de rappels encore actifs (diagnostic `/gr status`). */
export function pending() {
  let count = 0;
  for (let i = 0; i < timers.length; i++) if (timers[i].active) count++;
  return count;
}

/** Vide la liste et remet l'horloge à zéro. Réservé aux tests. */
export function reset() {
  currentTick = 0;
  timers = [];
  loggedErrors = 0;
}
