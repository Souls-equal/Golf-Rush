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
 *   rollMs     how long the club keeps the ball rolling after it lands
 *   rollMax    the most blocks that roll may cover
 *
 * The numbers are chosen so each club has a clear job:
 *   Putter   ~2°   of arc, 30% power -> rolls, never flies
 *   Iron     17°   of arc, 90% power -> the all-rounder
 *   Driver   20°   of arc, 120% power, 5° of scatter -> long and loose
 *   Wedge    46°   of arc, 62% power -> high, drops steeply, clears walls
 *
 * Le ROULEMENT, c'est le second métier de chaque club : la balle ne s'arrête
 * plus où elle touche l'herbe, elle continue sur sa lancée. Le putter roule
 * énormément (6 s, jusqu'à 45 blocs : c'est SA façon de jouer — la balle part à
 * plat et finit par s'arrêter au bord du trou), l'Iron et le Driver roulent
 * beaucoup (2,4 s et 2 s, ~20 blocs), le Wedge presque pas (0,8 s, 7 blocs :
 * il pique et s'arrête). Le sable, lui, arrête tout le monde.
 */
export const CLUBS = [
  {
    id: "putter",
    name: "Putter",
    item: "Iron Hoe",
    description: "Short, flat and dead straight: the ball rolls a LONG way. For the last few blocks — and beyond.",
    speed: 0.3,
    loftAdd: -0.28,
    scatter: 0,
    /* LE club qui roule : 6 s de roulement, jusqu'à 45 blocs. */
    rollMs: 6000,
    rollMax: 45,
  },
  {
    id: "iron",
    name: "Iron",
    item: "Iron Hammer",
    description: "The all-rounder: good distance, tight aim, and the ball runs on after it lands. The club you will use most.",
    speed: 0.9,
    loftAdd: 0,
    scatter: 1.2,
    rollMs: 2400,
    rollMax: 24,
  },
  {
    id: "driver",
    name: "Driver",
    item: "Homing Beacon",
    description: "Maximum power, a wide arc and a long run-out, but a loose aim. For the long holes — and a long walk if you miss.",
    speed: 1.2,
    loftAdd: 0.05,
    scatter: 5,
    rollMs: 2000,
    rollMax: 26,
  },
  {
    id: "wedge",
    name: "Wedge",
    item: "Wrench",
    description: "A steep, high arc: clears a wall and drops fast, and stops nearly where it lands.",
    speed: 0.62,
    loftAdd: 0.42,
    scatter: 2,
    rollMs: 800,
    rollMax: 7,
  },
];

/* Club used by code that has no player to ask (defensive default). */
export const DEFAULT_CLUB = "iron";

/* ------------------------------------------------------------------ *
 * La course entre joueurs
 * ------------------------------------------------------------------ *
 * Un joueur ouvre une compétition sur une map (sa case, dans Play), les autres
 * la rejoignent : tout le monde part en même temps, sur le même trou, et le
 * premier au dernier trou gagne. **C'est l'hôte qui donne le départ** en
 * recliquant la même case — pas de compte à rebours qui tombe tout seul ; s'il
 * s'en va, la compétition est annulée. Un hôte seul part quand même (c'est
 * alors un chrono).
 */
export const RACE = {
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
  /* L'ANCIEN rough, gardé pour les maps d'avant et les sols de test : une
   * `Grass Block` a de la terre sur les côtés. Le rough des zones procédurales
   * ne l'utilise plus (voir `GEN.blocks.rough`). */
  "Grass Block": { label: "rough", drag: 1, slow: 2.5 },
  /* L'HERBE du terrain : le rough ET le fairway, herbe sur les six faces —
   * aucune terre apparente. La balle y perd sa puissance d'un coup en
   * atterrissant (`slow` divise sa vitesse horizontale par 2.5, elle garde
   * 40 %) : c'est ce qui l'empêche de dévaler les collines. Ce qui distingue
   * encore le rough du fairway est la tonte, pas la physique : les touffes de
   * `GEN.blocks.vegetation` poussent sur le rough, le fairway est nu. */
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
 * The zone is an island in the sky: a thick plate of rough ground, a mown
 * fairway strip winding from the tee to the green, a green of organic shape
 * around the hole, a few groves of maple trees, and lakes.
 *
 * Palette, dans les mots du terrain de golf :
 *   rough      l'herbe du terrain (toute la zone), `Overgrown Grass Block`
 *   vegetation la touffe qui pousse sur le rough, `Grass`
 *   fairway    la bande tondue, `Overgrown Grass Block`
 *   green      le sol autour du trou, `Overgrown Jungle Grass Block`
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
  maxSize: 256,
  /* La taille du terrain du bouton Play : 256 × 256, généré à la demande.
   * Rien n'est construit à la main, donc rien à exporter. */
  playSize: 256,
  /* Marge entre deux zones d'un même lobby, en blocs : une map qui arrive dans
   * un lobby où elle n'a jamais été construite se pose au large des autres
   * (voir `core/gen.js: spotForMap`). */
  spotGap: 32,

  blocks: {
    /* Le ROUGH : l'herbe du terrain, celle qui couvre toute la zone. Une zone
     * n'est que du rough — c'est le parcours, une fois marqué, qui y taille un
     * fairway. Herbe sur TOUTES les faces (`Overgrown Grass Block`) : pas un
     * bloc de terre apparent, même dans les pentes et les falaises. C'est le
     * même bloc que le fairway — la tonte, elle, se voit aux touffes. */
    rough: "Overgrown Grass Block",
    /* La végétation du rough : une touffe d'herbe sur les cases +1. C'est elle
     * qui distingue le rough du fairway, tondu et donc nu. */
    vegetation: "Grass",
    /* Le FAIRWAY : la bande tondue du départ au green — le tablier du départ,
     * le chemin qui les relie, l'anneau du green. La MÊME herbe que le rough
     * (`rough`, ci-dessus), sans les touffes : c'est la tonte qui se voit, et
     * elle seule. */
    fairway: "Overgrown Grass Block",
    green: "Overgrown Jungle Grass Block",
    /* Le sable : le lit des lacs (sur toute la colonne immergée) et les
     * bunkers autour des greens. « Sand » est déjà un bunker pour la physique
     * du monde (`PALETTE`) : `sandDrag` ralentit la balle. */
    sand: "Sand",
    /* L'eau des lacs. « Water » est déjà un obstacle pour la physique du monde
     * (`PALETTE`) : la balle y coule et se replace. */
    water: "Water",
    /* The two markers the player places by marking a spot. */
    tee: "Block of Gold",
    finish: "Finish Block",
  },

  /* Basic hills: `waves` hills across the zone, 0 → `amplitude` blocks above
   * the chosen Y. Nothing else — no corridor, no cliff, no shoulder. A
   * one-block step is the steepest slope two neighbouring columns can take,
   * whatever the size of the zone.
   *
   * `amplitude` and `waves` below are for a 128 zone; `createPlan` multiplies
   * both by `size / 128`. Both at once keeps the SLOPE identical while giving
   * a 256 map twice the height and twice the number of hills: the big
   * generated map gets real hills, a small test zone keeps a low ground. */
  hills: {
    amplitude: 4,
    waves: 2.2,
    octaves: 2,
  },

  /* Les lacs. Un grand terrain (256 × 256) sur deux en reçoit un (ou deux),
   * creusés dans le relief : la surface de l'eau est posée un bloc SOUS le point
   * le plus bas du rivage, le lit descend `depth` blocs plus bas, et tout ce qui
   * est sous l'eau est du `blocks.sand`. En dessous de 256, jamais de lac :
   * l'anneau des départs est trop mince pour qu'un passage fasse le tour de
   * l'eau sans sortir de son secteur (voir `lakesInPlan`). */
  lakes: {
    chance: 0.5,
    max: 2,
    radius: [14, 30],
    depth: 2,
    /* Largeur de la plage de sable/herbe qui fait le tour du lac, à la hauteur
     * de l'eau : c'est ce qui évite une falaise au bord. */
    shore: 2,
  },

  /* Le parcours généré (bouton Play) : `holes` trous posés sur un anneau de
   * `ring` × la demi-taille du terrain, chacun relié au suivant par sa propre
   * route (voir `layoutForPlan` / `routeCells` dans `core/gen.js`). */
  course: {
    holes: 3,
    /* Les départs se posent sur un anneau à `ring` × la demi-taille (0.84 :
     * près du bord), les greens un peu en dedans (`insetShare` de l'anneau).
     * Chaque trou garde **son tiers de la carte** : les trois parcours sont
     * opposés, séparés par un vide de chaque côté de leurs frontières, et le
     * milieu du terrain reste libre — un vrai trou de golf fait le tour de son
     * côté, il ne coupe pas la carte en deux. */
    ring: 0.84,
    insetShare: 0.26,
    /* Distance de référence d'un coup plein, en blocs : sert à estimer le par
     * (la même que `store.settings().shotEstimate`, voir README). */
    shotEstimate: 90,
    /* Virages d'une route, et amplitude des zigzags (× la longueur du trou).
     * Beaucoup de virages et une bonne amplitude : une route de trou, pas deux
     * courbes. La route d'un trou de 150 blocs fait ainsi plus de 200 blocs. */
    turns: [4, 6],
    sway: [0.2, 0.3],
    /* Demi-largeur du chemin : `normal` pour une route, `large` pour une
     * autoroute. Le chemin est une suite de disques, une demi-largeur de 8
     * donne donc 17 blocs de large. */
    halfWidth: 4,
  },

  /* Aprons painted on the surface the zone already has. Radius in blocks;
   * `wobble` turns the circle into an organic blob (radius × (1 ± wobble)). */
  pads: {
    /* Le tablier du départ, l'anneau d'herbe du trou et le green : trois
     * disques organiques, et de la place pour poser son tee, viser, et
     * atterrir. Un green de golf est large — 22 blocs de diamètre, l'anneau
     * 40. */
    teeRadius: 10,
    teeWobble: 0.3,
    finishRadius: 20,
    finishWobble: 0.25,
    greenRadius: 11,
    greenWobble: 0.2,
    /* The band that links the tee to the green: half width, and how far from
     * the finish it stops (it joins the grass ring, not the green). `Large`
     * path modes double it: a wide motorway instead of a trail. */
    pathHalfWidth: 4,
    pathHalfWidthNarrow: 2,
    pathHalfWidthLarge: 8,
  },

  /* Les bunkers : un ou deux disques de sable autour du green, à `ring` blocs
   * du trou, d'un rayon de `radius[0]` à `radius[1]` — de vrais bunkers de
   * parcours, pas des taches : jusqu'à seize blocs de diamètre. Chaque case du
   * bunker descend d'UN bloc (le sable est posé un cran plus bas, la case
   * au-dessus est vidée) : le bord se voit et la balle y est plus basse. */
  bunkers: {
    count: [1, 2],
    /* de 14 à 20 blocs de diamètre : un vrai bunker de green, pas une tache */
    radius: [7, 10],
    ring: 18,
    wobble: 0.25,
  },

  /* Les arbres du rough : **très peu, et par bosquets**. Un parcours de golf
   * réel n'est pas une forêt : environ quatre arbres par 50 × 50 blocs.
   *
   * Une grille de `groveGap` blocs ; une case sur cinq reste vide
   * (`groveChance`). Dans chaque case retenue, un centre tiré au sort et
   * `groveCount` arbres semés dans un disque de `groveRadius`, à `minGap` blocs
   * les uns des autres : c'est ce qui fait un bosquet, pas un alignement.
   * `clearing` garde un rond vide au centre, là où le joueur arrive.
   *
   * La forme est fixe (voir `core/gen.js`) : un tronc de `minTrunk` à
   * `maxTrunk` blocs, deux couches de feuilles de 5×5, une de 3×3, puis une
   * croix de 5 blocs au sommet. Une seule essence : le maple. */
  trees: {
    groveGap: 50,
    groveChance: 0.95,
    groveCount: [4, 5],
    groveRadius: 6,
    minGap: 3,
    minTrunk: 1,
    maxTrunk: 3,
    clearing: 4,
    species: [{ log: "Maple Log", leaves: "Maple Leaves" }],
  },

  /* Ground layers under the surface (the zone floats, so 2 is enough). */
  thick: 2,

  /* Building budget. Raise `blocksPerTick` to build faster, lower it if the
   * server stutters. `paintPerTick` counts COLUMNS of an apron.
   *
   * `verifyPerTick` = nombre de colonnes relues après la construction pour
   * vérifier que le sol est complet (une lecture de bloc par colonne). */
  budget: {
    rectsPerTick: 90,
    blocksPerTick: 1500,
    buffer: 256,
    maxRectBlocks: 360,
    paintPerTick: 200,
    verifyPerTick: 1500,
    /* Arbres plantés par tick, une fois le sol vérifié (chaque arbre est une
     * poignée de rectangles : tronc, feuilles, croix). Une zone de 256 × 256
     * en porte plus de deux mille : à 40 par tick, la forêt pousse en quelques
     * secondes. */
    treesPerTick: 40,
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
 * Une map n'est plus écrite ici : elle est **entièrement générée par le code**
 * (voir `src/core/gen.js`). Le bouton `Play` du Shop tire un seed, taille un
 * terrain de 256 × 256 (collines, lacs, sable), y pose des trous et leurs
 * routes, puis lance la manche.
 *
 * Un trou reste deux blocs et un par :
 *
 *   tee   the block the player stands ON at the start. The player is
 *         teleported one block above it, and the ball appears in a small
 *         circle around it (see `ballSpawnRadius`).
 *   hole  the block of the hole: the cell where the ball must stop.
 *   par   expected number of strokes.
 *
 * Ce tableau ne sert plus qu'aux mondes qui auraient encore des maps à la main :
 * il est vide, et le restera. Aucune coordonnée de terrain n'est écrite dans ce
 * fichier — c'est ce qui rend le jeu exportable.
 */
export const COURSES = [];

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
    /* Le gris des indications : plus sombre que `info`, pour qu'une phrase
     * d'aide (le panneau de droite) ne se lise pas comme un score. */
    dim: "#8b9199",
  },
  /* Le Shop de Bloxd a un fond vert lime : les teintes claires du chat s'y
   * perdent. Un retour de bouton passe donc par sa propre palette, sombre, et
   * une seule teinte par ligne. */
  shop: {
    ok: "#14532d",
    bad: "#7f1d1d",
  },
};
