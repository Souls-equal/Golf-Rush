/* Mise en forme des messages de chat.
 *
 * Bloxd accepte, en plus d'une chaîne, un tableau de morceaux
 * `{ str, style:{ color } }` : c'est la forme utilisée partout ici, pour que
 * les nombres importants ressortent. Rien ne dépend de `api` sauf les deux
 * fonctions d'envoi. */

import { MESSAGES } from "../config.js";

const C = MESSAGES.colours;

export function text(str, colour) {
  const part = { str: String(str) };
  if (colour) part.style = { color: colour };
  return part;
}

export function bold(str, colour) {
  const part = { str: String(str) };
  part.style = { color: colour || "#ffffff", fontWeight: "bold" };
  return part;
}

export const COLOURS = C;

/** Envoie une ligne à un joueur. `parts` peut être un tableau de morceaux. */
export function say(playerId, parts) {
  try {
    api.sendMessage(playerId, parts);
    return true;
  } catch (_) {
    return false;
  }
}

/** Envoie une ligne à tout le monde. Repli joueur par joueur si le
 * diffusion globale n'est pas disponible (même précaution que Dungeon Break). */
export function sayAll(parts) {
  try {
    api.broadcastMessage(parts);
    return true;
  } catch (_) {
    let sent = false;
    try {
      const ids = api.getPlayerIds() || [];
      for (let i = 0; i < ids.length; i++) {
        try {
          api.sendMessage(ids[i], parts);
          sent = true;
        } catch (_) {}
      }
    } catch (_) {}
    return sent;
  }
}

/** Préfixe `Golf Rush ·` puis les morceaux donnés. */
export function line(parts) {
  const list = Array.isArray(parts) ? parts : [text(parts, C.info)];
  return [bold("[Golf Rush] ", C.title)].concat(list);
}

/** Message d'information pour un joueur, préfixé. */
export function info(playerId, parts) {
  return say(playerId, line(parts));
}

export function warn(playerId, parts) {
  const list = Array.isArray(parts) ? parts : [text(parts, C.warn)];
  return say(playerId, line([text("⚠ ", C.warn)].concat(list)));
}

export function error(playerId, parts) {
  const list = Array.isArray(parts) ? parts : [text(parts, C.bad)];
  return say(playerId, line([text("✖ ", C.bad)].concat(list)));
}
