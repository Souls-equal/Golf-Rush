/*
 * Golf Rush — configuration.
 *
 * Ce fichier est le seul que tu as besoin de modifier pour brancher tes maps :
 * la table COURSES en bas. Le reste des nombres (puissance, charge, trous,
 * matériaux) se règle aussi EN JEU, avec `/gr set <clé> <valeur>`, et se
 * sauvegarde dans la base du lobby : pas besoin de recoller le World Code pour
 * ajuster un tir. `/gr set` affiche les valeurs actuelles, `/gr defaults` les
 * valeurs ci-dessous, `/gr dump` la table prête à coller ici.
 */

/* ------------------------------------------------------------------ *
 * La balle
 * ------------------------------------------------------------------ */

/*
 * La balle est un mob `NPC` sans IA, dont la tête est remplacée par un bloc.
 * C'est la seule façon, dans Bloxd, d'obtenir un objet qui roule, rebondit et
 * s'arrête tout seul : un mob a un corps physique, un mesh n'en a pas.
 *
 *   scale     échelle du mob (0.25 = quatre fois plus petit)
 *   hitbox    largeur et hauteur du corps physique, en centièmes de bloc
 *             (40 = 0.4 bloc) : la balle touche le sol et les murs, mais
 *             `collidesEntities:false` lui fait traverser les joueurs et les
 *             autres balles — deux balles ne se bloquent jamais.
 *   node      nœud du modèle du mob qui porte le bloc (la tête)
 *   meshSize  taille du bloc attaché, en blocs
 */
export const BALL = {
  mobType: "NPC",
  scale: 0.25,
  hitbox: 40,
  node: "HeadMesh",
  meshType: "BloxdBlock",
  meshSize: [2, 2, 2],
  /* Couleur de départ : chaque joueur reçoit la suivante de cette liste, pour
   * qu'on reconnaisse sa balle dans un départ à plusieurs. */
  colours: ["White Wool", "Lime Wool", "Red Wool", "Yellow Wool", "Light Blue Wool", "Orange Wool", "Magenta Wool", "Cyan Wool"],
  nameTag: true,
};

/* ------------------------------------------------------------------ *
 * Réglages du jeu (valeurs par défaut)
 * ------------------------------------------------------------------ *
 * Chaque clé est modifiable en jeu par `/gr set <clé> <valeur>`. Les unités
 * sont celles de Bloxd : blocs et secondes, 20 ticks par seconde.
 */
export const DEFAULTS = {
  /* Durée de maintien du clic qui donne 100 % de puissance, en ms. */
  chargeMs: 850,
  /* Puissance d'un clic instantané (0 → 1). Un clic sec reste un petit coup. */
  minPower: 0.12,
  /* Vitesse de départ, en blocs par seconde, d'un coup à 100 %. */
  maxSpeed: 34,
  /* Sinus de l'angle de tir quand on vise à l'horizontale (0.30 ≈ 17°). */
  baseLoft: 0.3,
  /* Influence de la visée verticale : viser le ciel monte l'arc, viser ses
   * pieds le met à plat (putt). */
  aimLoft: 0.55,
  /* Distance maximale joueur → balle pour pouvoir frapper. */
  hitRange: 5,
  /* Vitesse sous laquelle la balle est considérée immobile (blocs/s). */
  restSpeed: 0.6,
  /* Nombre de ticks consécutifs sous ce seuil pour valider l'arrêt. */
  restTicks: 8,
  /* Rayon du trou : la balle est dedans dès qu'elle passe à cette distance
   * du centre du bloc marqué. */
  captureRadius: 1.8,
  /* Vitesse maximale pour tomber dans le trou : une balle trop rapide passe
   * par-dessus (c'est ce qui rend un putt dosé plus fort qu'un putt fort). */
  captureSpeed: 3.5,
  /* Chute sous le niveau du trou au-delà de laquelle la balle est perdue. */
  fallDepth: 12,
  /* Freinage supplémentaire sur le sable, par tick (0.93 = -7 %/tick). */
  sandDrag: 0.93,
  /* Conservation de la vitesse sur la glace, par tick. */
  iceGlide: 0.997,
  /* Impulsion verticale donnée par un bloc de slime. */
  bounceImpulse: 7,
  /* Distance à partir de laquelle le joueur est téléporté à sa balle quand
   * elle s'arrête (0 = jamais, le joueur marche). */
  autoFollowDistance: 14,
  /* Coups ajoutés lors d'une pénalité (eau, lave, balle perdue). */
  penalty: 1,
  /* Empêche de casser/poser des blocs et de jeter des objets. */
  protectBlocks: true,
};

/* ------------------------------------------------------------------ *
 * Sens du terrain
 * ------------------------------------------------------------------ *
 * Le code lit le bloc sous la balle et applique la réaction ci-dessous. Les
 * noms sont ceux de Bloxd ; un bloc inconnu tombe dans `default`, donc une map
 * avec des blocs exotiques ne casse jamais — elle se comporte comme du gazon.
 *
 *   drag    multiplicateur de vitesse horizontale par tick (1 = rien)
 *   glide   conserve la vitesse (glace)
 *   bounce  impulsion verticale donnée au contact
 *   hazard  eau/lave : pénalité
 */
export const TERRAIN = {
  default: { label: "gazon", drag: 1 },
  "Grass": { label: "gazon", drag: 1 },
  "Grass Block": { label: "gazon", drag: 1 },
  "Dirt": { label: "terre", drag: 0.995 },
  "Stone": { label: "pierre", drag: 0.99 },
  "Cobblestone": { label: "pierre", drag: 0.99 },
  "Sand": { label: "bunker", drag: "sandDrag" },
  "Red Sand": { label: "bunker", drag: "sandDrag" },
  "Gravel": { label: "gravier", drag: 0.96 },
  "Snow": { label: "neige", drag: 0.97 },
  "Snow Block": { label: "neige", drag: 0.97 },
  "Ice": { label: "glace", glide: true },
  "Packed Ice": { label: "glace", glide: true },
  "Blue Ice": { label: "glace", glide: true },
  "Slime Block": { label: "slime", bounce: true },
  "Water": { label: "eau", hazard: "water" },
  "Lava": { label: "lave", hazard: "lava" },
};

/* ------------------------------------------------------------------ *
 * Tes maps
 * ------------------------------------------------------------------ *
 * Une map = un parcours = une liste de trous. Chaque trou donne deux blocs :
 *
 *   tee   le bloc SUR LEQUEL le joueur se tient au départ (comme les pads
 *         Concrete de Dungeon Break). La balle apparaît un bloc au-dessus.
 *   hole  le bloc du trou (la case où la balle doit s'arrêter). Le code ne
 *         perce rien : c'est ta construction. Un carré noir, un trou d'un
 *         bloc, une cuvette — c'est toi qui décides, seul le centre compte.
 *   par   le nombre de coups attendu.
 *
 * Comment les obtenir sans les taper à la main :
 *   1. place-toi sur le bloc de départ, tape `/gr pos tee` ;
 *   2. place-toi sur le bloc du trou, tape `/gr holepos` ;
 *   3. copie les deux lignes affichées dans la table ci-dessous.
 *
 * Pour tester tout de suite sans rien construire : `/gr demo` bâtit un trou
 * d'essai devant toi (plateforme + cible noire) et lance la partie.
 */
export const COURSES = [
  {
    id: "meadow",
    name: "Meadow Run",
    holes: [
      // { tee: [12, 21, 8], hole: [46, 21, 30], par: 3 },
    ],
  },
];

/* Le trou d'essai de `/gr demo` : taille de la plateforme et distance du trou. */
export const DEMO = {
  size: 31,
  holeDistance: 26,
  par: 3,
  block: "Grass",
  holeBlock: "Black Concrete",
  blocksPerTick: 96,
};

/* Les messages : préfixe commun et couleurs des rangs. */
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
};
