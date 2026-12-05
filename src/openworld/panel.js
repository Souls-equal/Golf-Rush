/* Le panneau de droite du monde ouvert : tout ce que fait la génération, en
 * direct.
 *
 * Un monde qui se construit tout seul est une boîte noire : on marche, et le
 * terrain est là — ou pas encore. Ce module transforme l'état de la
 * génération (le pourcentage de ce qui est construit autour du joueur, la
 * phase en cours, le débit, la file d'attente, la mémoire) en quelques lignes
 * lisibles dans la sidebar de Bloxd (`RightInfoText`).
 *
 * C'est un module PUR : il ne touche à aucune `api` et ne lit aucun état
 * global. `openWorld.js` lui passe des nombres, il rend des morceaux de texte
 * stylés. C'est ce qui permet de le tester sans monde.
 *
 * Tout le texte visible est en anglais (comme dans le jeu) ; les commentaires
 * restent en français, comme dans le reste du projet.
 */

/* Le panneau est petit : trois tailles, et rien de plus. Le titre est plus
 * gros que tout le reste, pour qu'on voie d'un coup d'œil où on est. */
const TITLE_SIZE = "23px";
const BODY_SIZE = "15px";
const DETAIL_SIZE = "13px";

/* Les couleurs : du CSS simple, que Bloxd accepte tel quel. */
const C_TITLE = "#ffffff";
const C_WORK = "#f0b429"; /* ambre : ça construit */
const C_DONE = "#7ee787"; /* vert : c'est fini autour de toi */
const C_IDLE = "#9aa4b2"; /* gris : rien à faire */
const C_BODY = "#e6edf3";
const C_DIM = "#9aa4b2";
const C_BAD = "#ff7b72";

/* Ce que dit chaque phase. Le code de phase vient de `openWorld.js` ; ici on
 * ne fait que le traduire. */
const PHASES = {
  spawn: "Spawn pad",
  ground: "Ground",
  trees: "Trees",
  waiting: "Waiting for a chunk",
  idle: "Idle",
};

/** Les noms de phase connus (pour les tests et les garde-fous). */
export const PHASE_NAMES = Object.keys(PHASES);

/* Les clés qu'accepte `TextStyle` dans l'API de Bloxd, et elles seules :
 * `color` / `colour`, `fontWeight`, `fontSize`, `fontStyle`, `opacity` (plus
 * `clickableUrl` sur le morceau). Un `bold: true` — ce que ce fichier faisait —
 * n'existe pas : c'est une propriété CSS inventée, que Bloxd refuse. Le gras,
 * c'est `fontWeight: "bold"`. */
function part(str, colour, size) {
  const style = { color: colour, fontSize: size };
  return { str, style };
}

/* ------------------------------------------------------------------ *\
 * Les nombres
 * ------------------------------------------------------------------ */

/**
 * Un compteur court : `982`, `4.1k`, `2.3M`. Le panneau est étroit, et un
 * `1 234 567` n'y tient pas — au-delà du millier, on arrondit.
 */
export function compact(n) {
  const value = Math.max(0, Math.round(Number(n) || 0));
  if (value < 1000) return String(value);
  if (value < 1000000) {
    const k = value / 1000;
    return (k < 10 ? k.toFixed(1) : String(Math.round(k))) + "k";
  }
  return (value / 1000000).toFixed(1) + "M";
}

/** Un grand nombre groupé : `1000` → `1,000`. Pour la taille du monde. */
export function group(n) {
  const value = Math.max(0, Math.round(Number(n) || 0));
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** Un pourcentage entier, borné : 0 → 100, et 100 seulement si tout est fait. */
export function percent(done, total) {
  if (!(total > 0)) return 100;
  const ratio = Math.max(0, Math.min(1, done / total));
  const value = Math.floor(ratio * 100);
  /* Une seule chose fausse dans un panneau de progression : afficher 100 %
   * alors qu'il reste un chunk. On plafonne donc à 99 tant qu'il en manque. */
  return value >= 100 && done < total ? 99 : value;
}

/**
 * La barre de progression, en caractères : `[####------]`. Dix cases, assez
 * large pour se lire d'un coup d'œil et assez courte pour tenir à côté du
 * pourcentage.
 */
export function bar(done, total, cells) {
  const width = Math.max(1, Math.round(cells || 10));
  const ratio = total > 0 ? Math.max(0, Math.min(1, done / total)) : 1;
  const filled = Math.min(width, Math.max(0, Math.round(ratio * width)));
  let out = "[";
  for (let i = 0; i < width; i++) out += i < filled ? "#" : "-";
  return out + "]";
}

/* ------------------------------------------------------------------ *\
 * Le rendu
 * ------------------------------------------------------------------ */

/**
 * L'état que `openWorld.js` calcule à chaque rafraîchissement.
 *
 *   {
 *     phase,                        // « spawn » | « ground » | « trees » | …
 *     done, wanted,                 // chunks construits / total de la CARTE
 *     around, aroundWanted,         // chunks construits / à construire autour du joueur
 *     chunkPercent,                 // avancement du chunk en cours (0 → 100)
 *     perTick, perSecond,           // blocs écrits : ce tick, et par seconde
 *     sessionChunks, sessionBlocks, // depuis le démarrage du monde
 *     adopted,                      // chunks déjà construits, sautés
 *     queue,                        // chunks encore dans la file
 *     memory, keep,                 // chunks retenus en mémoire / maximum
 *     position,                     // [x, y, z] du joueur
 *     biome,                        // « on a fairway » | « lake » | « forest » | …
 *     world,                        // { size, courses } : le carré et ses parcours
 *     here,                         // { diameter, green } si le joueur est sur un parcours
 *     nearest,                      // { diameter, distance } du trou le plus proche
 *     players,                      // nombre de joueurs
 *     error,                        // dernier message d'erreur, ou ""
 *   }
 *
 * Rend `{ parts, lines }` : `parts` pour `RightInfoText`, `lines` en clair
 * pour les tests et les journaux.
 */
export function render(state) {
  const s = state || {};
  const done = Math.max(0, Math.round(s.done || 0));
  const wanted = Math.max(0, Math.round(s.wanted || 0));
  const pct = percent(done, wanted);
  const working = s.phase && s.phase !== "idle";
  const barColour = s.error ? C_BAD : pct >= 100 ? C_DONE : working ? C_WORK : C_IDLE;

  const lines = [];
  const parts = [];

  function push(str, colour, size, boldFace) {
    lines.push(str);
    const piece = part(str, colour, size);
    if (boldFace) piece.style.fontWeight = "bold";
    parts.push(piece);
  }

  /* 1. Le titre, et la progression autour du joueur. */
  push("Open World", C_TITLE, TITLE_SIZE, true);
  push(bar(done, wanted) + " " + pct + "%", barColour, BODY_SIZE, true);

  /* 2. La phase en cours, et l'avancement du chunk en cours. */
  const phase = PHASES[s.phase] || (working ? "Building" : PHASES.idle);
  const chunk = Math.max(0, Math.min(100, Math.round(s.chunkPercent || 0)));
  push(phase + " · chunk " + (s.phase === "idle" ? "-" : chunk + "%"), C_BODY, BODY_SIZE);

  /* 3. La carte, et ce qui est déjà là autour de lui. */
  push(group(done) + " / " + group(wanted) + " chunks · " + compact(s.around || 0) + " around you", C_DIM, DETAIL_SIZE);
  /* Ce qu'on a trouvé déjà construit : le joueur comprend que la carte
   * n'a pas 4 minutes de travail devant elle. */
  if (s.adopted > 0) push(group(s.adopted) + " were already built · skipped", C_DIM, DETAIL_SIZE);

  /* 4. Le débit : ce qui laisse croire que le monde avance. */
  push(compact(s.perTick) + " blocks/tick · " + compact(s.perSecond) + "/s", C_DIM, DETAIL_SIZE);

  /* 5. La file, et le temps qu'il lui faut pour finir la vue. Une estimation
   *    volontairement large : elle compte le débit moyen de la session, donc
   *    les attentes de chunks y sont déjà. */
  const remaining = Math.max(0, wanted - done);
  if (remaining > 0) {
    const left = etaSeconds(remaining, s);
    push("Queue " + compact(s.queue) + (left ? " · ~" + left + "s to fill" : ""), C_DIM, DETAIL_SIZE);
  } else {
    push("World complete · queue " + compact(s.queue), C_DIM, DETAIL_SIZE);
  }

  /* 6. Le total de la session, puis la mémoire. */
  push("Session " + compact(s.sessionChunks) + " chunks · " + compact(s.sessionBlocks) + " blocks", C_DIM, DETAIL_SIZE);
  push("Memory " + compact(s.memory) + " / " + compact(s.keep) + " chunks", C_DIM, DETAIL_SIZE);

  /* 7. Le monde, ses parcours, et où l'on est dedans. Un joueur qui arrive doit
   *    savoir dans quel monde il est, et où est le trou le plus proche. */
  if (s.world && s.world.size) {
    push(group(s.world.size) + " × " + group(s.world.size) + " · " + compact(s.world.courses) + " courses", C_DIM, DETAIL_SIZE);
  }
  const pos = Array.isArray(s.position) ? s.position : null;
  const where = pos
    ? Math.round(pos[0]) + ", " + Math.round(pos[1]) + ", " + Math.round(pos[2])
    : "nowhere";
  let tail = where + " · " + (s.biome || "plain");
  if (s.here && s.here.diameter) {
    tail += ", " + Math.round(s.here.diameter) + " wide";
  } else if (s.nearest && s.nearest.diameter) {
    tail += " · nearest " + Math.round(s.nearest.diameter) + " wide, " + compact(s.nearest.distance) + " away";
  }
  push(tail, C_DIM, DETAIL_SIZE);

  /* 8. L'erreur, s'il y en a une : elle prend la place de la dernière ligne,
   *    et c'est la seule chose rouge du panneau. */
  if (s.error) push(String(s.error).slice(0, 60), C_BAD, DETAIL_SIZE);
  else if (s.players > 1) push(compact(s.players) + " players", C_DIM, DETAIL_SIZE);

  return { parts, lines };
}

/**
 * Combien de secondes pour finir la vue : les chunks qui restent, fois la
 * taille moyenne d'un chunk dans cette session, divisé par le débit mesuré.
 * `0` quand on ne peut pas savoir (rien n'a encore été construit).
 */
export function etaSeconds(remaining, s) {
  const perSecond = Number(s && s.perSecond) || 0;
  const chunks = Number(s && s.sessionChunks) || 0;
  const blocks = Number(s && s.sessionBlocks) || 0;
  if (!(remaining > 0) || !(perSecond > 0) || !(chunks > 0)) return 0;
  const perChunk = blocks / chunks;
  return Math.max(1, Math.round((remaining * perChunk) / perSecond));
}

/** Le texte du panneau, à plat : une ligne par morceau, séparées par `\n`. */
export function text(state) {
  return render(state).lines.join("\n");
}
