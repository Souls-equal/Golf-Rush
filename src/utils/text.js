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

/** Le texte d'un message, sans style : c'est ce qu'on envoie au Shop. */
export function plain(parts) {
  if (parts === null || parts === undefined) return "";
  if (typeof parts === "string") return parts;
  if (Array.isArray(parts)) return parts.map(plain).join("");
  if (typeof parts === "object") return String(parts.str === undefined ? "" : parts.str);
  return String(parts);
}

/** Normalise en tableau de morceaux : un morceau seul est accepté, une
 * chaîne aussi. Sans ça, `info(playerId, text("…"))` affichait
 * « [object Object] » — un objet `{str, style}` n'est pas une chaîne. */
function asParts(parts, fallbackColour) {
  if (Array.isArray(parts)) return parts;
  if (parts && typeof parts === "object" && typeof parts.str === "string") return [parts];
  return [text(parts, fallbackColour)];
}

/** Préfixe `Golf Rush ·` puis les morceaux donnés. */
export function line(parts) {
  return [bold("[Golf Rush] ", C.title)].concat(asParts(parts, C.info));
}

/** Message d'information pour un joueur, préfixé. */
export function info(playerId, parts) {
  return say(playerId, line(parts));
}

export function warn(playerId, parts) {
  return say(playerId, line([text("⚠ ", C.warn)].concat(asParts(parts, C.warn))));
}

export function error(playerId, parts) {
  return say(playerId, line([text("✖ ", C.bad)].concat(asParts(parts, C.bad))));
}
