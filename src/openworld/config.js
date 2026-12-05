/* Le monde ouvert : des constantes, et rien d'autre.
 *
 * Ce fichier ne dépend d'aucune `api` : c'est la description d'un terrain, pas
 * du code de jeu. `terrain.js` s'en sert pour calculer le relief, et
 * `openWorld.js` pour le poser dans le monde.
 *
 * Tout est FIXE (un seed, une hauteur, un spawn) : le monde est le même à
 * chaque visite, pour tout le monde, sans base de données et sans sauvegarde.
 */

export const OPEN = {
  /* Le seed du monde. Le changer change TOUT le terrain — c'est le seul
   * « réglage » du monde, et il n'a pas besoin d'être joli. */
  seed: 918273,

  /* LE MONDE EST BORNÉ : un carré de `size` blocs de côté, centré sur
   * l'origine — donc de -500 à +499. Au-delà, il n'y a rien à construire, et
   * les `wall` derniers blocs montent en falaise (`wallHeight`) : on ne sort
   * pas du monde, et on le voit de loin. */
  world: {
    size: 1000,
    wall: 30,
    wallHeight: 54,
  },

  /* LES PARCOURS. Le monde est un complexe de golf : une centaine de greens
   * avec un trou et un drapeau, de toutes tailles — plus petits au milieu,
   * de plus en plus grands à mesure qu'on s'éloigne. **Il n'y a pas de
   * départ** : on joue avec la balle de practice, d'où l'on veut.
   *
   *   from / to / step   les anneaux de parcours, autour du milieu du monde
   *   minRadius / maxRadius   le rayon d'un parcours, du plus petit au plus grand
   *   corners            les quatre coins : les plus grands parcours du monde
   *   gap                l'herbe laissée entre deux parcours
   *   blend              la distance sur laquelle le plateau rejoint le relief
   *   greenRatio         le green, en proportion du parcours (min. `minGreen`)
   *
   * Le vrai nombre de parcours sort du placement (~100) : deux parcours ne se
   * chevauchent jamais, et rien ne pousse dans un rayon de `clear` autour du
   * spawn. */
  courses: {
    seed: 4242,
    clear: 60,
    from: 86,
    to: 470,
    step: 19,
    minRadius: 9,
    maxRadius: 50,
    corners: 360,
    cornerRadius: 72,
    gap: 6,
    blend: 10,
    greenRatio: 0.42,
    minGreen: 4,
    bunkers: 3,
    /* Les blocs : le tablier tondu, le green (l'herbe de jungle, comme dans le
     * jeu), le sable des bunkers, le trou et son drapeau. */
    plate: "Overgrown Grass Block",
    green: "Overgrown Jungle Grass Block",
    sand: "Sand",
    hole: "Finish Block",
    pole: "Maple Fence",
    flag: "Red Wool",
  },

  /* Le point de spawn, exactement : le bloc du SOL est en `groundY`, donc le
   * joueur se tient en `spawn` = [20, 10, 20]. La plaine du spawn est plate,
   * sinon on apparaît dans une pente. */
  spawn: [20, 10, 20],
  groundY: 9,

  /* La plaine du spawn : parfaitement plate jusqu'à `flat` blocs, puis elle
   * rejoint le relief du monde jusqu'à `blend`. Sans elle, un joueur qui
   * arrive peut se retrouver dans l'eau ou à flanc de colline. */
  flat: 18,
  blend: 56,

  /* Le relief : des collines très larges (`scale` : plus petit = plus large),
   * de `amplitude` blocs, plus quelques sommets de `peak` blocs là où le
   * second bruit passe au-dessus de `peakFrom`. `detail` ajoute de petites
   * bosses : un terrain lisse de loin, vivant de près. */
  amplitude: 8,
  peak: 22,
  peakFrom: 0.58,
  scale: 0.0045,
  detail: 0.07,
  detailAmp: 1,

  /* L'eau : tout ce qui descend sous `sea` est un lac (fond de sable, eau
   * jusqu'à `sea`). Les `beach` blocs au-dessus du niveau de l'eau sont une
   * plage de sable, pour éviter une falaise au bord. */
  sea: 4,
  beach: 1,

  /* La neige : au-dessus de `groundY + snow` blocs, le sommet est blanc. La
   * roche commence `rock` blocs sous la neige. */
  rock: 8,
  snow: 12,

  /* La forêt : un arbre par case de `treeGap` × `treeGap` au plus, et seulement
   * là où le bruit de forêt dépasse `forestFrom` — donc des bosquets, pas un
   * gazon d'arbres. `trunk` = hauteur du tronc, en blocs. */
  treeGap: 7,
  forestFrom: 0.52,
  treeChance: 0.55,
  trunk: [4, 6],
  /* Rien d'autre que de l'herbe autour du spawn : ni arbre, ni fleur. */
  clear: 12,

  /* Le sol est une COQUILLE : le bloc du dessus, puis `fill` blocs en dessous
   * (de la terre, puis de la roche). Personne ne creuse sous le monde. */
  fill: 3,

  /* La génération : par chunks de 32 × 32 colonnes, autour des joueurs.
   * `radiusChunks` = le rayon (en chunks) qui reste toujours construit autour
   * de chaque joueur ; `blocksPerTick` = ce qu'on s'autorise à écrire par tick
   * (le moteur coupe un tick trop long : « internalError: Interrupted »). */
  chunk: 32,
  radiusChunks: 3,
  blocksPerTick: 1200,
  /* Les chunks déjà construits, en mémoire : au-delà, on oublie les plus
   * anciens (ils se referont si quelqu'un y retourne). */
  keepChunks: 4096,

  /* Le panneau de droite : à quelle fréquence il se réécrit, en ticks. À 20
   * ticks par seconde, 4 = cinq fois par seconde — assez pour voir le chiffre
   * bouger, assez peu pour ne pas noyer le client de messages. Le panneau
   * n'est réécrit que si quelque chose a changé. */
  panelEveryTicks: 4,
};
