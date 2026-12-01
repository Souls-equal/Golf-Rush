/*
 * Golf Rush — configuration.
 *
 * Two things live here: the tuning of the game, and the course table.
 * Everything can also be changed IN GAME (Shop → Tuning), and a course can be
 * built by walking (Shop → Create), so you rarely need to paste the World Code
 * again just to adjust a shot.
 *
 * In-game text is English: the game is for English-speaking players. Code
 * comments stay French, like the rest of this project.
 */

/* ------------------------------------------------------------------ *
 * The ball
 * ------------------------------------------------------------------ */

/*
 * A ball is an `NPC` mob with its AI turned off and a block for a head. That
 * is the only thing in Bloxd that rolls, bounces and comes to rest on its own:
 * a mob has a physical body, a mesh does not.
 *
 *   scale     mob scale (0.25 = four times smaller)
 *   hitbox    width and height of the physical body, in hundredths of a block
 *             (40 = 0.4 block). `collidesEntities:false` lets it pass through
 *             players and other balls, so two balls never block each other.
 *   node      node of the mob model that carries the block (the head)
 *   meshSize  size of the attached block, in blocks
 *
 * The ball is ALWAYS white wool. Players are told apart by their name tag and
 * their arrow colour, never by the ball colour: a white ball on a green reads
 * instantly, and ten coloured balls read as confetti.
 */
export const BALL = {
  mobType: "NPC",
  scale: 0.25,
  hitbox: 40,
  node: "HeadMesh",
  meshType: "BloxdBlock",
  block: "White Wool",
  meshSize: [2, 2, 2],
  /* Keep the ball sent to every player at any distance, so it stays visible
   * across a 200-block hole. */
  alwaysInInterest: true,
};

/* Name tag and arrow colours. One per player, in this order; the ball stays
 * white and the player's identity lives here. */
export const PLAYER_COLOURS = [
  "#ff5a5a",
  "#5aa9ff",
  "#7dff5a",
  "#ffb84d",
  "#c77dff",
  "#3fe0d0",
  "#ff7ad9",
  "#ffe45a",
  "#8de0ff",
  "#ff9d5a",
  "#a0e8a0",
  "#d0a0ff",
];

/* ------------------------------------------------------------------ *
 * Clubs
 * ------------------------------------------------------------------ *
 * A club is a real Bloxd item the player must HOLD: no item in hand, no swing.
 * That is the whole point of the system — you pick the club before the shot,
 * and the club decides the speed, the arc and how straight it goes.
 *
 *   item       the Bloxd item that counts as this club (exact name, see
 *              ITEM_NAMES.txt in Bloxdy/code-api). One item name = one club.
 *   speed      multiplier on `maxSpeed` of the tuning
 *   loftAdd    added to `baseLoft` (negative = flatter, positive = higher arc)
 *   scatter    maximum aim error, in degrees, applied to the horizontal
 *              direction (0 = perfectly straight)
 *
 * The numbers are chosen so each club has a clear job:
 *   Putter   ~2°   of arc, 30% power -> rolls, never flies
 *   Iron     17°   of arc, 90% power -> the all-rounder
 *   Driver   20°   of arc, 120% power, 5° of scatter -> long and loose
 *   Wedge    46°   of arc, 62% power -> high, drops steeply, clears walls
 */
export const CLUBS = [
  {
    id: "putter",
    name: "Putter",
    item: "Iron Hoe",
    description: "Short, flat and dead straight: the ball rolls along the ground. For the last few blocks.",
    speed: 0.3,
    loftAdd: -0.28,
    scatter: 0,
  },
  {
    id: "iron",
    name: "Iron",
    item: "Iron Hammer",
    description: "The all-rounder: good distance, tight aim. The club you will use most.",
    speed: 0.9,
    loftAdd: 0,
    scatter: 1.2,
  },
  {
    id: "driver",
    name: "Driver",
    item: "Homing Beacon",
    description: "Maximum power and a wide arc, but a loose aim. For the long par 5s — and a long walk if you miss.",
    speed: 1.2,
    loftAdd: 0.05,
    scatter: 5,
  },
  {
    id: "wedge",
    name: "Wedge",
    item: "Wrench",
    description: "A steep, high arc: clears a wall and drops fast. Short shots with almost no roll.",
    speed: 0.62,
    loftAdd: 0.42,
    scatter: 2,
  },
];

/* Club used by code that has no player to ask (defensive default). */
export const DEFAULT_CLUB = "iron";

/* ------------------------------------------------------------------ *
 * La course entre joueurs
 * ------------------------------------------------------------------ *
 * Un joueur lance une course, les autres la rejoignent : tout le monde part
 * en même temps, sur le même trou, et le premier au dernier trou gagne. La
 * salle d'attente se referme toute seule au bout de `countdownMs` — personne
 * n'attend indéfiniment, et un joueur seul part quand même (c'est un chrono).
 */
export const RACE = {
  /* Temps d'ouverture de la salle d'attente, en ms. */
  countdownMs: 15000,
  /* Un item rendu à chaque coureur toutes les `refillMs`, jusqu'à `maxPerItem`. */
  refillMs: 30000,
  maxPerItem: 2,
  /* Durées des effets, en ms. */
  freezeMs: 3000,
  tarMs: 4000,
  fogMs: 8000,
  /* Chiffres des effets : vitesse du coup de vent (blocs/s), recul du gopher,
   * avance du nuage, en blocs. */
  pushSpeed: 14,
  pushLift: 4,
  /* Goudron : ce que la balle garde de sa vitesse par tick, au sol. */
  tarDrag: 0.86,
  pullBlocks: 12,
  liftBlocks: 8,
};

/* ------------------------------------------------------------------ *
 * Les items de sabotage
 * ------------------------------------------------------------------ *
 * Deux familles :
 *
 *   - les items NATIFS de Bloxd, qu'on se contente de donner (et de renommer
 *     pour qu'ils portent leur description) : la potion jetable qui bouscule
 *     ce qu'elle touche, et le Snowdash qui fait faire un bond au joueur.
 *     Le moteur fait le travail, on ne fait que les rendre disponibles ;
 *   - les items de CE jeu, qui n'existent pas dans Bloxd : un article de Shop
 *     dans la catégorie Race, avec un effet appliqué à la balle du joueur
 *     visé. Pas de hasard : on vise TOUJOURS le coureur juste devant soi (ou
 *     celui qui suit, quand on est en tête), sinon un item serait une loterie.
 *
 *   effect  push | pull | freeze | fog | tar | lift (lift = sur SA propre balle)
 *   verb    ce que la victime s'entend dire (« Alice gusted your ball. »)
 */
export const RACE_ITEMS = [
  {
    id: "push",
    image: "Stick",
    name: "Gust Fan",
    description: "Blow the ball of the player ahead away from the hole.",
    buy: "Gust",
    effect: "push",
    verb: "gusted",
  },
  {
    id: "pull",
    image: "Iron Spade",
    name: "Gopher Grab",
    description: "Drag the ball of the player ahead back towards their tee.",
    buy: "Grab",
    effect: "pull",
    verb: "grabbed",
  },
  {
    id: "freeze",
    image: "White Wool",
    name: "Ice Cube",
    description: "Freeze their ball in place for 3 s.",
    buy: "Freeze",
    effect: "freeze",
    verb: "froze",
  },
  {
    id: "fog",
    image: "Compass",
    name: "Fog Horn",
    description: "Hide their arrow to the hole for 8 s.",
    buy: "Fog",
    effect: "fog",
    verb: "blinded",
  },
  {
    id: "tar",
    image: "Bedrock",
    name: "Tar Bomb",
    description: "Their ball drags on the ground for 4 s.",
    buy: "Tar",
    effect: "tar",
    verb: "tarred",
  },
  {
    id: "lift",
    image: "Homing Beacon",
    name: "Cloud Lift",
    description: "Lift YOUR ball 8 blocks towards the hole.",
    buy: "Lift",
    effect: "lift",
    verb: "lifted",
  },
];

/**
 * Les deux items natifs de la course. `item` est le nom exact dans Bloxd ;
 * `name`/`description` sont ce que le joueur lit (on les renomme à la
 * distribution, comme les clubs). Ils ne coûtent rien : ils reviennent tout
 * seuls quand le joueur les a utilisés.
 */
export const RACE_NATIVES = [
  {
    id: "potion",
    item: "Splash Knockback Potion",
    name: "Splash Knockback Potion",
    description: "Throw it: whoever it splashes is knocked back.",
  },
  {
    id: "dash",
    item: "Snowdash",
    name: "Snowdash",
    description: "Dash forward, right over the rough.",
  },
];

/* ------------------------------------------------------------------ *
 * Game tuning (defaults)
 * ------------------------------------------------------------------ *
 * Every key can be changed in game with Shop → Tuning (one button per key).
 * Units are Bloxd's: blocks and seconds, 20 ticks per second.
 */
export const DEFAULTS = {
  /* Hold time that gives 100% power, in ms. */
  chargeMs: 900,
  /* Power of an instant click (0 → 1). A tap is still a small shot. */
  minPower: 0.12,
  /* Launch speed of a 100% shot, in blocks per second. */
  maxSpeed: 55,
  /* Sine of the launch angle when aiming at the horizon (0.30 ≈ 17°). */
  baseLoft: 0.3,
  /* How much looking up/down changes the arc. Looking down = flat putt. */
  aimLoft: 0.55,
  /* Maximum player → ball distance to hit. */
  hitRange: 5,
  /* Speed under which the ball counts as stopped (blocks/s). */
  restSpeed: 0.6,
  /* Consecutive ticks under that speed to confirm the stop. */
  restTicks: 8,
  /* Radius of the hole: the ball is in as soon as it is this close to the
   * centre of the marked block. */
  captureRadius: 1.8,
  /* Maximum speed to drop in: a faster ball rolls over the hole. */
  captureSpeed: 3.5,
  /* Falling this far below the hole loses the ball. */
  fallDepth: 25,
  /* Radius of the circle the ball is scattered in, around the tee. */
  ballSpawnRadius: 3,
  /* Extra braking on sand, per tick (0.93 = -7%/tick). */
  sandDrag: 0.93,
  /* Speed kept on ice, per tick. */
  iceGlide: 0.997,
  /* Upward impulse from a slime block. */
  bounceImpulse: 7,
  /* Strokes added by a penalty (water, lava, lost ball). */
  penalty: 1,
  /* Blocks a full-power, mid-loft shot is expected to carry. Used to
   * estimate par (`Create → Recompute the pars`) and to report distances. */
  shotEstimate: 90,
  /* "Bring my ball" (a stroke of penalty) refuses to put the ball closer than
   * this to the hole, in blocks: without it, walking to the flag and pressing
   * the button is a free teleport next to the hole. */
  bringMinHoleDistance: 2,
  /* Maps qu'un lobby garde en mémoire, une fois qu'il les connaît. Chaque
   * joueur qui passe y laisse les siennes : au-delà de ce nombre, le lobby
   * oublie les maps qu'il a vues il y a le plus longtemps (leurs collines,
   * elles, restent). Les maps créées sur place, elles, ne partent jamais. */
  maxLobbyMaps: 32,
  /* Stop players from breaking/placing blocks and dropping items. */
  protectBlocks: true,
};

/* ------------------------------------------------------------------ *
 * Terrain
 * ------------------------------------------------------------------ *
 * The block under the ball is read every tick and changes its behaviour.
 * Names are Bloxd's; anything unknown falls back to `default`, so a course
 * with exotic blocks never breaks — it just behaves like grass.
 *
 *   drag    horizontal speed multiplier per tick (1 = nothing)
 *   glide   keeps the speed (ice)
 *   bounce  upward impulse on contact
 *   hazard  water/lava: penalty
 */
export const TERRAIN = {
  default: { label: "grass", drag: 1 },
  "Grass": { label: "grass", drag: 1 },
  "Grass Block": { label: "grass", drag: 1 },
  /* Le fairway d'une zone procédurale, et la bande tondue qui mène au trou :
   * la balle y perd sa puissance d'un coup en atterrissant (`slow` divise sa
   * vitesse horizontale par 2.5, elle garde 40 %). C'est ce qui l'empêche de
   * dévaler les collines pendant trente blocs. */
  "Overgrown Pine Grass Block": { label: "fairway", drag: 1, slow: 2.5 },
  "Overgrown Grass Block": { label: "fairway", drag: 1, slow: 2.5 },
  "Dirt": { label: "dirt", drag: 0.995 },
  "Stone": { label: "stone", drag: 0.99 },
  "Cobblestone": { label: "stone", drag: 0.99 },
  "Sand": { label: "bunker", drag: "sandDrag" },
  "Red Sand": { label: "bunker", drag: "sandDrag" },
  "Gravel": { label: "gravel", drag: 0.96 },
  "Snow": { label: "snow", drag: 0.97 },
  "Snow Block": { label: "snow", drag: 0.97 },
  "Ice": { label: "ice", glide: true },
  "Packed Ice": { label: "ice", glide: true },
  "Blue Ice": { label: "ice", glide: true },
  "Slime Block": { label: "slime", bounce: true },
  "Water": { label: "water", hazard: "water" },
  "Lava": { label: "lava", hazard: "lava" },
};

/* ------------------------------------------------------------------ *
 * Procedural zones
 * ------------------------------------------------------------------ *
 * `Create → Generate a zone` builds a whole golf zone from a seed, far from every
 * hand-built course, so a generated zone can never walk over an existing one.
 *
 * The zone is an island in the sky: a thick plate of ground, a fairway strip
 * winding from the tee to the green, a green of organic shape around the hole,
 * and rough ground everywhere else. It is built with `setBlockRect` a few
 * hundred blocks per tick, so the server never freezes for a 128×128 area.
 *
 * Palette asked for by the course owner:
 *   fairway    ground of the fairway
 *   vegetation one block above the fairway (plants standing on the grass)
 *   green      ground around the hole
 *   rough      everything else
 */
export const GEN = {
  /* Random location, far from the hand-built course: X/Z anywhere in
   * ±100 000, Y between 1 000 and 100 000 — two zones can never overlap. */
  range: {
    x: [-100000, 100000],
    y: [1000, 100000],
    z: [-100000, 100000],
  },
  size: 128,
  minSize: 48,
  maxSize: 192,
  /* Marge entre deux zones d'un même lobby, en blocs : une map qui arrive dans
   * un lobby où elle n'a jamais été construite se pose au large des autres
   * (voir `core/gen.js: spotForMap`). */
  spotGap: 32,

  blocks: {
    /* A zone is fairway, and only fairway: that is the whole ground. */
    fairway: "Overgrown Pine Grass Block",
    vegetation: "Pine Grass",
    /* The plain grass of this world: the apron around the tee, the ring
     * around the green, and the path that links them. */
    grass: "Overgrown Grass Block",
    /* The band the player walks along from the tee to the green. Same grass by
     * default: the tee, the path and the green ring read as one ribbon. */
    path: "Overgrown Grass Block",
    green: "Overgrown Jungle Grass Block",
    /* The two markers the player places by marking a spot. */
    tee: "Block of Gold",
    finish: "Finish Block",
  },

  /* Basic hills: `waves` hills across the zone, 0 → `amplitude` blocks above
   * the chosen Y. Nothing else — no corridor, no cliff, no shoulder. A
   * one-block step is the steepest slope two neighbouring columns can take,
   * whatever the size of the zone (`waves` is divided by the size, so a small
   * zone and a big one have the same number of hills, just wider). */
  hills: {
    amplitude: 4,
    waves: 2.2,
    octaves: 2,
  },

  /* Aprons painted on the surface the zone already has. Radius in blocks;
   * `wobble` turns the circle into an organic blob (radius × (1 ± wobble)). */
  pads: {
    teeRadius: 6,
    teeWobble: 0.3,
    /* The big grass ring around the finish, then the green inside it. */
    finishRadius: 13,
    finishWobble: 0.25,
    greenRadius: 6,
    greenWobble: 0.2,
    /* The band that links the tee to the green: half width, and how far from
     * the finish it stops (it joins the grass ring, not the green). `Large`
     * path modes double it: a wide motorway instead of a trail. */
    pathHalfWidth: 4,
    pathHalfWidthNarrow: 2,
    pathHalfWidthLarge: 8,
  },

  /* Les arbres du fairway. Une grille de `spacing` blocs, un candidat par
   * case, décalé au hasard dans la case : c'est ce qui donne une forêt serrée
   * sans damier visible. `chance` laisse des trouées ; `clearing` garde un
   * rond vide au centre, là où le joueur arrive.
   *
   * La forme est fixe (voir `core/gen.js`) : un tronc de `minTrunk` à
   * `maxTrunk` blocs, deux couches de feuilles de 5×5, une de 3×3, puis une
   * croix de 5 blocs au sommet. Trois essences, tirées par le seed. */
  trees: {
    spacing: 5,
    chance: 0.9,
    minTrunk: 1,
    maxTrunk: 3,
    clearing: 4,
    species: [
      { log: "Maple Log", leaves: "Maple Leaves" },
      { log: "Pine Log", leaves: "Pine Leaves" },
      { log: "Cedar Log", leaves: "Cedar Leaves" },
    ],
  },

  /* Ground layers under the surface (the zone floats, so 2 is enough). */
  thick: 2,

  /* Building budget. Raise `blocksPerTick` to build faster, lower it if the
   * server stutters. `paintPerTick` counts COLUMNS of an apron.
   *
   * `verifyPerTick` = nombre de colonnes relues après la construction pour
   * vérifier que le sol est complet (une lecture de bloc par colonne). */
  budget: {
    rectsPerTick: 60,
    blocksPerTick: 900,
    buffer: 256,
    maxRectBlocks: 360,
    paintPerTick: 150,
    verifyPerTick: 900,
    /* Arbres plantés par tick, une fois le sol vérifié (chaque arbre est une
     * poignée de rectangles : tronc, feuilles, croix). */
    treesPerTick: 20,
  },
};


/* ------------------------------------------------------------------ *
 * Wind
 * ------------------------------------------------------------------ *
 * One wind for the whole world — it is a race, everyone must play the same
 * weather. It turns every `changeMs`, announces itself, and pushes the ball
 * while it is IN THE AIR: the higher the ball, the stronger the push
 * (`fullHeight` = altitude at which the effect is maximal).
 *
 * The wind is deliberately gentle: it must change where a shot lands, not ruin
 * it. `gain` is the horizontal acceleration, in blocks/s², per block/s of wind.
 */
export const WIND = {
  enabled: true,
  /* Wind speed range, in blocks/second. */
  minSpeed: 1.5,
  maxSpeed: 9,
  /* A new gust every 45 s. */
  changeMs: 45000,
  /* Maximum direction change at each gust, in degrees. */
  turnDeg: 50,
  /* Acceleration = wind speed × gain × height factor. */
  gain: 0.12,
  /* Height above the last rest position where the effect is full. */
  fullHeight: 16,
  /* White particles carried by the wind around each player in a round. */
  particles: {
    everyTicks: 5, // 4 bursts per second
    count: 7,
    radius: 7,
    height: 3,
    lifeTime: [0.9, 1.8],
    size: [0.06, 0.16],
  },
};

/* ------------------------------------------------------------------ *
 * Courses
 * ------------------------------------------------------------------ *
 * A course is a list of holes. A hole is two blocks and a par:
 *
 *   tee   the block the player stands ON at the start. The player is
 *         teleported one block above it, and the ball appears in a small
 *         circle around it (see `ballSpawnRadius`).
 *   hole  the block of the hole: the cell where the ball must stop. Nothing
 *         is dug or built by the code — it is your build. Only the centre of
 *         that block matters.
 *   par   expected number of strokes.
 *
 * Pars below are estimates (`2 + distance / shotEstimate`, clamped 3→7) from
 * the real distances below, with the default 55 blocks/s launch speed. Once
 * you have calibrated the shot in game, run `Create → Recompute the pars` and
 * then `Create → Export the map table` to paste the table back here.
 *
 * Walking on the FIRST hole's tee starts the round (like the difficulty pads
 * in Dungeon Break).
 */
export const COURSES = [
  {
    id: "main",
    name: "Main Course",
    holes: [
      { tee: [1040, 69, 1710], hole: [1053, 66, 1751], par: 3 }, // 42 blocks
      { tee: [1106, 70, 1775], hole: [1188, 67, 1751], par: 3 }, // 85 blocks
      { tee: [1238, 68, 1721], hole: [1330, 76, 1689], par: 4 }, // 97 blocks
      { tee: [1466, 77, 1693], hole: [1539, 66, 1660], par: 3 }, // 80 blocks
      { tee: [1637, 64, 1706], hole: [1729, 61, 1572], par: 4 }, // 163 blocks
      { tee: [1632, 62, 1555], hole: [1754, 74, 1403], par: 5 }, // 195 blocks
      { tee: [1555, 64, 1498], hole: [1625, 75, 1378], par: 4 }, // 139 blocks
      { tee: [1747, 72, 1275], hole: [1689, 68, 1049], par: 5 }, // 234 blocks
      { tee: [1635, 65, 1041], hole: [1526, 61, 1250], par: 5 }, // 236 blocks
      { tee: [1535, 69, 1364], hole: [1296, 62, 1305], par: 5 }, // 247 blocks
      { tee: [1349, 63, 1370], hole: [1284, 72, 1621], par: 5 }, // 259 blocks
      { tee: [1177, 64, 1451], hole: [1051, 63, 1263], par: 5 }, // 227 blocks
      { tee: [1046, 62, 1094], hole: [1446, 66, 1102], par: 7 }, // 400 blocks
      { tee: [1661, 66, 1290], hole: [1536, 68, 1053], par: 5 }, // 268 blocks
    ],
  },
];

/* Shared message prefix and colours. */
export const MESSAGES = {
  prefix: "Golf Rush",
  colours: {
    title: "#ffe066",
    info: "#bbbbbb",
    good: "#55ff55",
    warn: "#ffaa33",
    bad: "#ff5555",
    stroke: "#88ddff",
    record: "#ff66cc",
  },
  /* Le Shop de Bloxd a un fond vert lime : les teintes claires du chat s'y
   * perdent. Un retour de bouton passe donc par sa propre palette, sombre, et
   * une seule teinte par ligne. */
  shop: {
    ok: "#14532d",
    bad: "#7f1d1d",
  },
};
