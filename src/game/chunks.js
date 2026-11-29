/* Chargement des chunks.
 *
 * Bloxd ne garde en mémoire que les chunks proches d'un joueur. Deux
 * conséquences, apprises en jeu :
 *
 *   - `api.getBlock` renvoie `"Unloaded"` pour un chunk absent : un test de
 *     « est-ce de l'air ? » répond non, et une balle refuse d'apparaître ;
 *   - `api.setBlock` / `api.setBlockRect` dans un chunk non chargé n'écrit
 *     RIEN, sans lever d'erreur. Une zone générée à 60 000 blocs du joueur
 *     resterait vide, et le joueur tomberait dedans en arrivant.
 *
 * La règle du moteur : appeler `api.getBlock` sur un chunk le DEMANDE ; il est
 * chargé au tick suivant. D'où ce module : `touch` demande, `isLoaded` vérifie,
 * et `createLoader().ensure(...)` fait les deux — il pose la question, attend,
 * et répond `true` seulement quand le chunk est vraiment là.
 */

const CHUNK = 32;

/** Coordonnées du chunk qui contient ce bloc. */
export function chunkOf(x, y, z) {
  return [Math.floor(x / CHUNK) * CHUNK, Math.floor(y / CHUNK) * CHUNK, Math.floor(z / CHUNK) * CHUNK];
}

export function chunkKey(x, y, z) {
  const corner = chunkOf(x, y, z);
  return corner[0] + "," + corner[1] + "," + corner[2];
}

/** Le chunk de ce bloc est-il chargé ? */
export function isLoaded(x, y, z) {
  try {
    if (typeof api.isBlockInLoadedChunk === "function") return !!api.isBlockInLoadedChunk(x, y, z);
  } catch (_) {
    /* Version d'API sans `isBlockInLoadedChunk` : on lit le bloc. */
  }
  try {
    return api.getBlock(Math.floor(x), Math.floor(y), Math.floor(z)) !== "Unloaded";
  } catch (_) {
    return false;
  }
}

/** Demande le chargement du chunk (l'appel suffit, le résultat est ignoré). */
export function touch(x, y, z) {
  try {
    api.getBlock(Math.floor(x), Math.floor(y), Math.floor(z));
    return true;
  } catch (_) {
    return false;
  }
}

/**
 * Un chargeur : on lui dit où l'on va écrire, il demande les chunks, et il
 * répond `true` quand on peut y aller.
 *
 * `retryTicks` = nombre de ticks avant de redemander un chunk qui ne vient pas
 * (un chunk refusé par le moteur ne doit pas être redemandé vingt fois par
 * seconde).
 */
export function createLoader(options) {
  const retryTicks = Math.max(1, Math.round(Number(options && options.retryTicks) || 2));
  const asked = new Map();
  let tick = 0;

  return {
    beginTick() {
      tick++;
    },
    /** `true` = le chunk est chargé ; sinon son chargement est demandé. */
    ensure(x, y, z) {
      if (isLoaded(x, y, z)) {
        asked.delete(chunkKey(x, y, z));
        return true;
      }
      const key = chunkKey(x, y, z);
      const previous = asked.get(key);
      if (previous === undefined || tick - previous >= retryTicks) {
        asked.set(key, tick);
        touch(x, y, z);
      }
      return false;
    },
    /** Chunks demandés et pas encore arrivés (diagnostic). */
    pending() {
      return asked.size;
    },
  };
}
