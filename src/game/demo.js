/* Le trou d'essai de `/gr demo`.
 *
 * Sert à deux choses, et la seconde est la plus importante :
 *   - jouer tout de suite, sans avoir construit une map ;
 *   - RÉGLER la physique. C'est le seul endroit où l'on voit si `maxSpeed`
 *     envoie la balle trop loin, si la glace glisse trop, si le trou est trop
 *     facile à rater. Un trou plat, une cible noire, et `/gr set` pour
 *     ajuster jusqu'à ce que ce soit juste.
 *
 * La plateforme est écrite en plusieurs ticks (`DEMO.blocksPerTick`) pour ne
 * pas demander 3 000 écritures d'un coup au serveur : même précaution que le
 * générateur de donjon, à une autre échelle.
 */

import { DEMO } from "../config.js";
import { afterTicks } from "../utils/scheduler.js";
import * as course from "./course.js";
import * as hud from "./hud.js";

/**
 * Bâtit un trou plat devant le joueur.
 * @returns {{course:object}|{error:string}}
 */
export function build(playerId, onReady) {
  let pos = null;
  try {
    pos = api.getPosition(playerId);
  } catch (_) {
    return { error: "position illisible" };
  }
  if (!pos) return { error: "position illisible" };

  const standing = course.standingBlock(playerId);
  if (!standing) return { error: "impossible de trouver le bloc sous tes pieds" };

  const size = Math.max(9, Number(DEMO.size) || 31);
  const half = Math.floor(size / 2);
  const teeX = standing[0];
  const teeZ = standing[2];
  const floorY = standing[1];

  /* Le trou droit devant, à la distance demandée, sans sortir de la
   * plateforme : un trou au bord ferait tomber la balle à côté. */
  const facing = course.facingHorizontal(playerId);
  const reach = Math.min(Number(DEMO.holeDistance) || 14, half - 3);
  const holeX = teeX + Math.round(facing[0] * reach);
  const holeZ = teeZ + Math.round(facing[1] * reach);

  const courseRef = {
    id: "demo",
    name: "Terrain d'essai",
    holes: [{ tee: [teeX, floorY, teeZ], hole: [holeX, floorY, holeZ], par: Math.max(1, Number(DEMO.par) || 3) }],
  };

  /* Le travail est une liste de cases ; `placeBatch` en écrit une poignée par
   * tick jusqu'à la fin, puis lance la partie. */
  const jobs = [];
  for (let dx = -half; dx <= half; dx++) {
    for (let dz = -half; dz <= half; dz++) {
      jobs.push([teeX + dx, floorY, teeZ + dz, DEMO.block]);
    }
  }
  for (let dx = -half; dx <= half; dx++) {
    for (let dz = -half; dz <= half; dz++) {
      for (let dy = 1; dy <= 2; dy++) {
        jobs.push([teeX + dx, floorY + dy, teeZ + dz, "Air"]);
      }
    }
  }
  jobs.push([holeX, floorY, holeZ, DEMO.holeBlock]);

  const batch = Math.max(16, Number(DEMO.blocksPerTick) || 96);
  let cursor = 0;
  let failures = 0;

  const step = function () {
    const end = Math.min(jobs.length, cursor + batch);
    for (; cursor < end; cursor++) {
      const job = jobs[cursor];
      try {
        api.setBlock(job[0], job[1], job[2], job[3]);
      } catch (_) {
        failures++;
      }
    }
    if (cursor < jobs.length) {
      afterTicks(step, 1);
      return;
    }
    if (failures > 0) {
      hud.warn(playerId, failures + " cases n'ont pas pu être posées (chunk non chargé ?).");
    }
    /* La plateforme est posée : le joueur au départ, la balle au-dessus. */
    const spawn = course.teeSpawn(courseRef.holes[0]);
    try {
      api.setPosition(playerId, spawn[0], spawn[1], spawn[2]);
      hud.sound(playerId, "stone1", 0.6, 1.2);
    } catch (_) {}
    hud.info(playerId, "Terrain d'essai prêt : garde le clic pour charger, relâche pour frapper.");
    if (typeof onReady === "function") onReady(courseRef);
  };

  afterTicks(step, 1);
  return { course: courseRef, blocks: jobs.length };
}
