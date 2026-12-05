# Architecture — Golf Rush

Ce document décrit ce qui existe, pas ce qui est prévu. Toute divergence entre
ce texte et le code est un défaut du texte.

---

## 1. L'idée en une phrase

Chaque joueur reçoit **un mob physique** comme balle ; le coup est une
**vitesse** calculée à partir d'un temps de maintien et de la direction de la
caméra ; le terrain est lu bloc par bloc et corrige la vitesse ; le trou est un
bloc marqué, détecté par distance et par vitesse.

## 2. Pourquoi un mob

| Objet Bloxd | Roule | Reçoit une impulsion | S'arrête seul | Visible par tous |
| --- | --- | --- | --- | --- |
| Mesh entity | non | non | — | oui |
| Item au sol | non | non | — | oui |
| **Mob `NPC`** | **oui** | **oui** | **oui** | **oui** |

Un mob a un corps physique : il tombe, roule, rebondit contre les blocs et
finit par s'arrêter. C'est exactement une balle. Le code lui coupe l'IA
(`setMobAiState(id, "disabled")`), réduit son échelle (`setLifeformScale`),
remplace sa tête par un bloc (`updateEntityNodeMeshAttachment` sur `HeadMesh`)
et le rend traversable par les entités (`physicsOpts.collidesEntities:false`)
pour que deux balles ne se bloquent jamais.

Le clic ne doit pas la pousser : `setTargetedPlayerSettingForEveryone(ball,
"canAttack", false)` la retire des cibles d'attaque, et `onPlayerDamagingMob`
répond `"preventDamage"` en second rideau.

La balle est **toujours** de la laine blanche, et c'est volontaire : un point
blanc sur du vert se lit à 100 blocs, dix balles colorées se lisent comme des
confettis. L'identité d'un joueur vit donc ailleurs, dans deux endroits qui
partagent la même couleur (`src/game/identity.js`) :

- le **nametag** du mob (`nameTagInfo` : `content`, `subtitle`, `border` avec
  `style:"glow"`, `backgroundColor`) — nom du joueur, `Hole 3/14 · 2 strokes`,
  bordure à sa couleur, visible de tous ;
- la **flèche au sol** de son propre écran
  (`setClientOption(joueur, "groundArrowPath", { colour, target })`, effacée
  avec `null`) — invisible pour les autres, donc utilisable comme aide
  personnelle sans polluer leur course.

## 3. Le coup, en trois temps

```
onPlayerClick ──► initiateMiddleScreenBar(joueur, chargeMs, false)
                  (barre pleine au bout de chargeMs)
onPlayerClickUp ─► puissance = minPower + (1-minPower)·(durée/chargeMs)
                   vitesse   = launchVelocity(dirCaméra, puissance)
                   setVelocity(balle, vx, vy, vz)
```

Le **club tenu** entre dans l'équation avant la trajectoire
(`src/game/clubs.js` + `clubTuning` / `applyScatter` dans `src/core/swing.js`) :

```
getHeldItem(joueur) → { name } ─► club (Iron Hoe / Iron Hammer / Homing Beacon / Wrench)
charge.begin       ─► refusé si pas de club, ou si la balle DU JOUEUR est hors
                      de `hitRange` (message d'aide, 1×/4 s)
clubTuning         ─► maxSpeed × club.speed, baseLoft + club.loftAdd
applyScatter       ─► direction tournée d'un angle dans ±club.scatter (0 = putter)
```

En vol, à chaque tick (`session.tickSession`) :

```
altitude  = y(balle) − y(dernier repos)          (le sol local)
driftByWind(vitesse, vent, WIND, altitude, 0.05) ─► vitesse + vent × gain × altitude/fullHeight
```

Une balle au sol ne dévie donc jamais ; une balle à `fullHeight` prend tout le
vent, et un arc haut reste plus longtemps en l'air — la sensibilité au vent suit
la hauteur, exactement comme demandé.

`launchVelocity` (`src/core/swing.js`) sépare les deux choses que le joueur
contrôle :

- **la puissance** (temps de maintien) donne la **norme** de la vitesse ;
- **la visée** (caméra) donne la **direction** ; l'inclinaison verticale donne
  l'angle de l'arc, borné entre ~1° et ~72°, avec un minimum de loft pour qu'une
  balle ne parte jamais rase-mottes par accident.

Aucune trace de `api` dans `swing.js` : la trajectoire se teste sans monde.

## 4. Le terrain

À chaque tick, pour une balle qui bouge :

1. `groundUnder(pos)` lit **un seul** bloc (`pos.y - 0.4`, le centre de la balle
   est à ~0.2 au-dessus de la surface) ;
2. `materialOf(bloc)` trouve l'entrée de `TERRAIN` — un bloc inconnu tombe sur
   `default` ;
3. `reactToTerrain` renvoie une vitesse corrigée :
   - **sable** : `drag` par tick (freinage supplémentaire) ;
   - **glace** : si le moteur a ralenti la balle, la vitesse de croisière lui est
     rendue, diminuée de `iceGlide` par tick — la glace compense, elle ne gagne
     jamais ;
   - **slime** : impulsion verticale, une seule fois (pas de rebond infini) ;
   - **eau / lave** : `hazard`, traité comme une pénalité ;
   - **herbe** (rough comme fairway tondu, `slow: 2.5`) : à l'**atterrissage**
     seulement — le tick où la
     balle touche le sol après un vol (`session.airborne` retombe à faux) — la
     vitesse horizontale est divisée par 2.5. Pendant un roulé, rien : sinon la
     balle s'arrêterait net, ce qui n'est pas la même règle ;
4. `setVelocity` seulement si la réaction a changé quelque chose.

Et **une balle arrêtée dans un arbre** (tronc, feuilles, ou posée sur une cime)
en est sortie au moment où elle s'arrête : `course.inTree` la repère,
`course.freeBallSpot` cherche la colonne libre la plus proche (jamais un sol
d'arbre, sinon elle se reposerait sur la même cime) et `onRest` l'y pose.

**Pourquoi corriger la vitesse nous-mêmes** : le moteur applique la même
friction à tous les blocs. Un bunker et une plaque de glace n'existent donc que
si le code ajuste la vitesse. Les facteurs sont volontairement doux pour ne
jamais lutter visiblement contre le moteur.

Coût : un `getBlock` par balle en mouvement et par tick. Une balle arrêtée ne
coûte rien : le tick sort avant la lecture.

## 5. Les états d'une session

```
start ─► playing ──(balle dans le trou)──► sinking ──(34 ticks)──► playing (trou suivant)
              │                                   └────────────────► finished
              └─(plus de balle / joueur parti)──► stopped
```

- `playing` : la balle est suivie, les coups comptent.
- `sinking` : le trou est validé ; la balle est posée au fond pour être vue, le
  trou suivant n'arrive pas dans le même tick (sinon on ne voit jamais la balle
  tomber).
- `finished` : score final, record personnel, classement ; la balle est
  supprimée, le joueur reste où il est.
- `stopped` : plus de balle, plus de tick.

Chaque session porte **deux jetons** : `token` (la partie) et `holeToken` (le
trou). Les rappels différés (`afterTicks`) comparent le bon jeton avant d'agir,
ce qui évite qu'un trou suivant hérite d'un rappel du précédent. Un test de bout
en bout couvre précisément ce cas, qui était un bug.

## 6. Score, temps, classement

`src/core/round.js` est un carnet de score pur :

- `strokes` = trous **terminés**, `current` = trou en cours → un trou ne peut
  pas être compté deux fois (`closed` mémorise le dernier trou clôturé) ;
- `totals()` rend coups, par, écart au par, temps ;
- `rank()` trie **au temps d'abord** (c'est une course), aux coups ensuite.

Le chrono part au premier départ (`start`) et s'arrête à la fin du dernier trou.
Le record personnel est stocké par joueur et par map (`golfrush.pb.v1.<map>`),
au format `temps|coups|nom`.

## 7. Joueurs entre eux

- Les dégâts entre joueurs sont annulés (`preventDamage`), la mort est empêchée
  (`preventDeath` + soin remis à 20) : personne ne meurt dans un golf.
- N'importe quel joueur **en partie** peut frapper la balle d'un autre s'il est
  à portée : le coup est compté au **propriétaire** de la balle, et les deux
  joueurs sont prévenus.
- Un spectateur (sans partie en cours) ne peut pas charger : seul un joueur
  actif frappe.
- Les blocs sont protégés (`onPlayerAttemptChangeBlock` → `preventChange`) pour
  tout le monde **sauf le propriétaire**, qui doit pouvoir construire.
- Rien dans le jeu n'écrit de bloc : même le mode entraînement (`/gr practice`)
  se contente du sol existant. Un tutoriel qui pose une plateforme au milieu
  d'un fairway est un tutoriel qui détruit la map.
- **Aucun téléport après un coup.** `onRest` ne fait que constater l'arrêt : le
  joueur rejoint sa balle à pied, c'est une règle du jeu (un coup trop long se
  paie). Les seuls `setPosition` du joueur sont le départ d'un trou et le
  sauvetage d'une chute hors du monde.
- **Un item ne touche que la balle du visé** : jamais un bloc, jamais un
  joueur, jamais un score. Un sabotage se paie en distance, pas en coups — et
  `PreventDamage` reste en place : les potions bousculent, elles ne tuent pas.
- **La flèche du HUD montre le trou qu'on joue** :
  `setDirectionArrow(joueur, "golfrush.hole", holeCentre, "Hole", false, { color })`
  à chaque `placeOnHole` — le chevron pointe la fin du parcours en cours, sans
  distance ni nom de map. Il est effacé (`clearDirectionArrow`) quand la partie
  se termine, quand on la quitte, et avant d'être reposé au trou suivant. Rien
  ne pousse le joueur vers un autre parcours : finir un parcours, c'est finir.
  Sans cette API, repli sur `groundArrowPath`.

## 8. Mémoire du monde

| Quoi | Où | Clé |
| --- | --- | --- |
| Réglages (`/gr set`) | base du lobby | `golfrush.tuning.v1` |
| Maps (`/gr new`, `/gr add`), avec leur **emplacement** | base du lobby | `golfrush.courses.v1` |
| Records | base du joueur | `golfrush.pb.v1.<map>` |
| Classement de session | mémoire | — (vidé au redémarrage) |
| Course en cours (salle d'attente, coureurs, items) | mémoire | — (rien à reprendre après un redémarrage) |

Une valeur absente ou corrompue ne bloque jamais le démarrage : `store.load()`
retombe sur `src/config.js`.

## 9. Structure

```
src/config.js            réglages, matériaux, palettes — le seul fichier à éditer
                         (aucune coordonnée de terrain : tout est généré)
src/core/swing.js        puissance + trajectoire   (pur)
src/core/terrain.js      réaction des blocs        (pur)
src/core/round.js        carnet de score           (pur)
src/core/wind.js         vent : cap, rafales, poussée (pur)
src/core/gen.js          plan de zone, bruit, lacs, trous et routes, rectangles (pur)
src/game/ball.js         spawn, habillage, propriété des mobs
src/game/session.js      la boucle : suivi, arrêt, trou, pénalités, fin
src/game/clubs.js        club tenu (item Bloxd) → vitesse / arc / dispersion,
                         et les quatre items, donnés/retirés avec la partie
src/game/wind.js         vent du monde : horloge, panneau de droite, particules
src/game/generator.js    pose la zone par paquets (sol, sable, eau), vérifie, téléporte
src/game/paint.js        tabliers et marques : échange la surface, jamais le relief
src/game/marks.js        les opérations d'un trou (tablier, route, green, bunkers, marques)
src/game/forest.js       les arbres du rough, plantés une fois l'herbe posée
src/game/standby.js      une plaque temporaire sous le joueur pendant que sa map se taille
src/game/zones.js        ce qui existe déjà dans ce monde (sol par emplacement, tabliers)
src/game/rebuild.js      refaire une map absente du monde, depuis son seed
src/game/chunks.js       chargement des chunks : demander, vérifier, attendre
src/game/actions.js      une fonction par geste (jouer, bâtir, régler)
src/game/race.js         la course : salle d'attente, départ groupé, classement
src/game/items.js        les items de sabotage : kit, effets, recharges
src/game/shop.js         le Shop : catégories, boutons, clics
src/game/charge.js       clic maintenu → puissance (garde : club + près de sa balle)
src/game/course.js       géométrie des blocs, positions sûres, spawn en cercle
src/game/identity.js     une couleur par joueur (nametag + flèche)
src/game/tutorial.js     mode entraînement, ne construit RIEN
src/game/hud.js          chat, ligne du Shop, panneau de droite, sons, barre, flèche, carte
src/game/store.js        base du lobby, records, classement
src/game/commands.js     console du propriétaire (plus aucune commande joueur)
src/worldCode.js         les callbacks Bloxd (seul fichier qui parle au moteur)
src/utils/               scheduler en ticks, maths, texte

src/openworld/config.js  le monde ouvert : taille du carré, parcours, spawn,
                         relief, eau, forêt, budget, panneau
src/openworld/courses.js les parcours, PUR : placement (anneaux + coins), taille
                         selon la distance au milieu, index spatial, `courseAt`
src/openworld/terrain.js le terrain du monde ouvert, PUR (aucune api) : hauteur,
                         plateau des parcours, montagne du bord, colonne
                         (bloc, eau, plante, drapeau), arbres et leur découpage
src/openworld/panel.js   le panneau de droite du monde ouvert, PUR : barre,
                         pourcentage, débit, estimation, texte stylé
src/openworld/openWorld.js  ses callbacks Bloxd : chunks autour des joueurs,
                         plancher du spawn, panneau, sauvetage des chutes
```

**Deux World Codes, deux entrées.** `npm run build` en produit deux fichiers
séparés, et le build valide chacun pour lui-même (callbacks attendus, appels
d'API indispensables, limite de 512 000 caractères) : `src/worldCode.js` →
`world-code/worldCode.js` (le jeu) et `src/openworld/openWorld.js` →
`world-code/openWorld.js` (le monde ouvert). Ils ne partagent que
`src/core/gen.js` (le bruit) — jamais un état, jamais une base.

## 9 bis. Zones procédurales

```
seedFromText(texte)             ─► un seed stable (« golf » → toujours le même nombre)
mixSeeds(a, b, c, d, e)         ─► un seed dérivé (map + positions → peinture)
spotForSeed(seed)               ─► [x, y, z] de la zone, dans GEN.range
planForSeed(seed, size)         ─► le plan complet, à partir du seed seul
createPlan({seed, centre, size}) ─► plan (coordonnées monde, baseY, amplitude, lacs)
reliefShape(size)               ─► { amplitude, waves } : l'amplitude suit la taille
reliefAt(plan, x, z)            ─► 0 → plan.amplitude
lakesInPlan(plan)               ─► 0, 1 ou 2 lacs (place, rayon, niveau d'eau)
lakeAt(plan, x, z)              ─► { lake, distance, shore } | null
cellAt(plan, x, z)              ─► { kind, y, block, vegetation, water }
rowRects(plan, z)               ─► rectangles [p1, p2, block, cost] (sol, végétation, eau)
createStream(plan)              ─► les rectangles, ligne par ligne
treesInPlan(plan)               ─► la forêt : { x, z, y, height, log, leaves }
treeRects(arbre, {only})        ─► les rectangles d'un arbre (feuilles ou tronc)
discCells(x, z, r, wobble, seed) ─► les colonnes d'un tablier organique
pathCells(from, to, opts)       ─► les colonnes du chemin départ → green (map à la main)
routePoints(from, to, seed)     ─► le tracé d'une route, 4 à 6 virages (Catmull-Rom)
routeCells(points, halfWidth)   ─► les colonnes d'une route
layoutForPlan(plan)             ─► les trous générés : { tee, hole, par, route, angle0, angle1 }
layoutSteps(plan).tick()        ─► le MÊME parcours, en morceaux (un pas par tick)
parForLength(longueur, coup)    ─► le par d'un trou, 3 → 7 puis DOUBLÉ (6 → 14)
```

**Une zone est une fonction pure de son seed.** Une map, c'est un **seed**, une
**taille**, et les deux positions marquées. Rien n'est tiré au sort :

- `spotForSeed(seed)` place la zone dans `GEN.range` (±100 000 en X/Z, Y entre
  1 000 et 100 000) : le même seed tombe **toujours** au même endroit, donc sur
  le même relief. Un autre seed tombe ailleurs ;
- le bruit est un value noise sur hash entier, deux octaves, fréquence
  `GEN.hills.waves / size` : la même allure quelle que soit la taille, et
  **jamais plus d'un bloc d'écart entre deux colonnes voisines** (testé).
  L'**amplitude** suit la taille (`reliefShape`) : 4 blocs sur 128, 8 sur 256.
  Même pente, collines plus hautes ;
- les **lacs** (`GEN.lakes.chance`, la map de 256 sur deux ; en dessous, jamais
  de lac : l'anneau des départs est trop mince pour qu'un tracé puisse en faire
  le tour sans sortir de son secteur) posent leur
  surface un bloc sous le point le plus bas du rivage — l'eau ne déborde jamais —
  et le lit, `depth` blocs plus bas, est du **sable** : `cellAt` renvoie
  `{ kind:"water", y:bed, block:"Sand", water:level }`, et `rowRects` pose le
  sable **puis** l'eau. Une case de plage plus basse que l'eau est noyée et
  devient du sable aussi : sous chaque bloc d'eau, du sable ;
- les **trous et les routes** d'un parcours généré (`layoutForPlan`) viennent du
  plan seul : départs sur un anneau (84 % de la demi-taille), greens à
  `insetShare` du rayon de l'anneau (74 % : eux aussi près du bord), un tracé
  par trou (`sectorRoute`, une spirale dans son propre secteur angulaire). Le
  tour de la carte est découpé en `count` secteurs de 120°, et chaque secteur
  est **écorné** de `min(0.3 × secteur, 0.62 rad)` : le green d'un trou et le
  départ du suivant ne se touchent jamais, les trois parcours sont **opposés**
  sur la carte, et le milieu du terrain — souvent occupé par un lac — reste
  libre. La route n'est **pas** enregistrée : elle se recalcule, donc elle suit
  un trou décalé — mais chaque trou garde le **secteur** (`angle0`/`angle1`)
  d'où son tracé est parti, et c'est lui qui rend le recalcul fidèle
  (`routeForHole` retrouve la route du plan, pas une autre) ;
- **aucun passage ne va sur l'eau**. Deux garde-fous, dans cet ordre :
  `layoutSpots` **fait tourner le parcours** (les trois trous ensemble, donc les
  secteurs restent disjoints) jusqu'à ce que les trois tracés passent à la marge
  voulue du bord de l'eau — c'est le placement qui évite le lac. Chaque rotation
  se juge d'abord sur la spirale **nue** (`sectorRoute(…, { dry:false })`) : si
  elle est déjà sèche, le tracé définitif l'est aussi, et c'est cent fois moins
  cher que de calculer les trois tracés séchés ; les huit premières rotations ne
  passant pas ce test sont ensuite mesurées séchées, et la plus sèche gagne.
  Puis
  `sectorRoute` corrige le **rayon** de chaque point qui touche encore la marge
  (`dryAt`/`reachDry` : un point rentre vers le centre, ou sort un peu, jamais il
  ne change de cap). Le tracé **fait donc le tour du lac** en restant dans son
  secteur, et deux routes ne peuvent toujours pas se croiser. L'écart s'éteint
  près du départ et du green, qui ne bougent pas. La marge est
  `routeWaterMargin(halfWidth) = ceil(1.5 × largeur) + 3` : la bande peinte fait
  `largeur` blocs de rayon, et la plage d'un lac est noyée deux ou trois blocs
  au-delà du bord de l'eau ;
- `mixSeeds(seed de la map, position)` sème les tabliers, l'anneau et le tracé
  du chemin : mêmes positions, mêmes blocs ; autre trou, autre tracé.

Le seed s'écrit (`Create → Map seed`, un nombre ou un mot), il est enregistré
dans la map (`course.seed`, avec `course.size`) et sort avec `/gr dump` :
`seed + size + holes` suffisent à rejouer la map à
l'identique. Aucun `Math.random` dans `src/core/gen.js`,
`src/game/generator.js`, `src/game/paint.js` ni `src/game/actions.js` — un test
lit les sources et le vérifie. (Le jeu garde son hasard : dispersion de la
balle au départ, vent, sons. Ce n'est pas de la génération.)

La zone sort de terre **sans trou** : `src/game/generator.js` pose les
rectangles (1 500 blocs et 90 appels par tick), vérifie le sol, enregistre la
map, puis téléporte le joueur au milieu — pas avant, il n'y aurait pas de sol.
**Aucun arbre à ce moment-là** : la zone est nue. Une zone de 256 × 256 fait
~200 000 blocs : une dizaine de secondes.

**Et le sol est vérifié avant l'arrivée.** Une écriture perdue (chunk refusé,
rectangle avalé par le moteur) laisserait un trou dans la map, et le joueur
tomberait à travers. La génération relit donc ses colonnes après la pose :

```
passe 1   une colonne sur quatre (stride 2)   ─► rapide
          si une colonne est vide : on la repose,
          et ses huit voisines sont relues dans le MÊME tick
passe 2   toutes les colonnes (stride 1)      ─► la garantie
          tout ce qui manque encore est reposé
fin       seulement là on téléporte
```

Le contrôle lit `cellAt(plan, x, z)` et attend **le bloc de la case** — de
l'herbe, ou le sable du lit d'un lac — plus l'eau au-dessus quand la case est
noyée ; un chunk non chargé est demandé (`loader.ensure`) et la colonne
repassera. `repairColumn` repose la matière de la case, pas « du rough » :
c'est ce qui permet à un lac de survivre à une réparation.
`GEN.budget.verifyPerTick` (1 500) règle le nombre de colonnes relues par tick.
Le joueur ne reçoit une ligne, `Zone ready · <nom> · mark the tee, then the
hole.`, que pour une map **toute neuve** : une map reconstruite a déjà ses trous
et sa manche va démarrer.

### Les arbres

`src/game/forest.js`. La forêt ne pousse **pas** avec la zone : elle attend que
le joueur ait posé son herbe. `actions.markTee` / `actions.markHole` passent un
`then` à `paint.enqueue` ; paint l'appelle quand le **dernier bloc de la marque**
est posé. C'est le signal.

Chaque marque relance un **rafraîchissement** (`forest.refresh`), en trois
phases sur la même liste d'arbres :

```
clear    un arbre debout qui se retrouve sur une colonne tondue (le joueur a
         peint dessus) est débité bloc par bloc — on relit avant d'écrire, donc
         seuls les blocs de SON essence partent, et l'herbe ne craint rien
leaves   les arbres prévus qui manquent poussent, houppier d'abord
trunks   puis leur tronc
```

**Où la forêt ne pousse pas** : le rough et le fairway sont désormais **le même
bloc** (`GEN.blocks.rough` = `GEN.blocks.fairway` = `Overgrown Grass Block`,
herbe sur les six faces) : une colonne tondue ne se reconnaît plus à son bloc.
C'est une **liste de colonnes** qui le dit — `marks.mowedColumns(course, seed,
plan)`, la réunion des opérations peintes en `fairway` de tous les trous,
passée à `forest.refresh` par les trois appelants (`markTee`, `markHole`,
`pathmode.apply`, et la reconstruction). `roomFor` répond `skip` sur une de ces
colonnes, comme sur un bloc qui n'est pas du rough (le sable d'un bunker, le
bloc d'or, le green).

`Mark the tee` = `plant:false` (retirer seulement : l'herbe n'est pas finie) ;
`Mark the hole` = les trois phases. Une map se construit donc trou après trou
sans jamais laisser un tronc dans un green : déplacer une marque retire les
arbres de la nouvelle herbe et replace ceux qui manquent.

L'état de chaque zone (`zones`, une liste de drapeaux « debout ») est gardé en
mémoire : une nouvelle marque ne traite **que le changement** — quelques arbres,
jamais les quelques milliers de blocs des bosquets. Deux marques coup sur coup : la seconde
attend son tour (`pending`), et le `clear` de la dernière couvre de toute façon
tout ce qui a été peint.

`treesInPlan(plan)` sème **des bosquets, pas une forêt** : une grille de
`GEN.trees.groveGap` (50) blocs, une case sur vingt vide (`groveChance`, 0.95),
et dans chaque case retenue un centre tiré par le hash du seed puis
`groveCount` (4 à 5) arbres dans un disque de `groveRadius` (6) blocs, à
`minGap` (3) blocs les uns des autres. Résultat mesuré : ~4 arbres par
50 × 50 blocs, soit une centaine sur un terrain de 256 × 256. `clearing` (4)
garde un rond vide au centre, là où le joueur arrive.

La forme est fixe (`treeRects`), **une seule essence** (`GEN.trees.species` :
Maple / Log + Leaves) :

```
tronc            1 → 3 blocs au-dessus du sol
houppier         5 × 5 sur DEUX couches, centré sur le tronc
                 3 × 3 sur une couche
sommet           la croix  010
                           111
                           010
```

Deux passes à la plantation : **toutes les feuilles d'abord, tous les troncs
ensuite**. Dans un bosquet serré, un tronc planté en même temps que sa couronne
finirait sous celle du voisin. Le générateur demande les **quatre coins** du
houppier (`loader.ensure`) avant d'écrire : 5 blocs de large, ça chevauche deux
chunks en X comme en Z, et une écriture dans un chunk non chargé serait perdue
sans erreur. `GEN.budget.treesPerTick` (40) règle la cadence — une zone de 128
en compte une trentaine, celle de 256 une centaine (aucun ne pousse dans l'eau
ni sur une plage : `cellAt`), donc une ou deux passes suffisent.

Même seed, même forêt. Rien n'est annoncé au joueur — les arbres sont du décor
et la ligne du Shop est courte ; `api.log` garde la trace de chaque passe
(`forest: N planted, M cleared`) pour le diagnostic et les tests.

## 9 bis 2. Une map voyage : sauvegarde, retour, reconstruction

Une map n'est pas ses blocs : c'est un **seed**, une **taille**, des **trous**
(et un nom, un auteur, publiée ou non). C'est pour ça qu'elle peut traverser un
redémarrage de serveur, ou changer de serveur.

```
création       zone générée → map « Procedural Zone N », BROUILLON, auteur = dbId
               (le bouton Quick Create fait pareil, en `kind: "generated"`,
               avec ses trois trous ; chaque clic AJOUTE une map « Course N »
               et `store.saveOwnMaps` l'emporte dans la base de son auteur)
modification   chaque changement (trou ajouté, publiée, supprimée) écrit DEUX fois :
                 · la base du lobby   (golfrush.courses.v1)  → tout le monde, tout de suite
                 · la base du JOUEUR  (golfrush.maps.v1)    → sa sauvegarde personnelle
arrivée        store.restoreOwnMaps(joueur) ramène ses maps dans le monde
                 → chacune a de nouveau sa case dans Play, pour tout le monde
première partie rebuild.ensure(map) : le sol, l'herbe des trous, la forêt
                 → une seule fois par monde (`zones`)
```

**La sauvegarde personnelle** (`store.readOwnMaps` / `saveOwnMaps`) utilise
`getPlayerDbValue` / `setPlayerDbValue` : cette base suit le joueur d'un serveur
à l'autre, contrairement à celle du lobby. Elle ne contient que des données —
id, nom, seed, taille, trous, drapeau publié — jamais un bloc.

**Les deux bases écrivent en morceaux** (`store.readStored` / `writeStored`) :
une valeur trop longue passée à `setLobbyDbValue` lève
`InternalError: Argument too large`, une erreur **incatchable** qui coupe le
tick. Or la liste des maps grossit sans fin (chaque `Quick Create` ajoute la sienne).
Donc jamais plus de 800 caractères par appel : au-delà, les morceaux vont dans
`clé#1`, `clé#2`… et la clé d'origine ne porte qu'un en-tête `chunks:<n>` (une
valeur courte reste son JSON, pour les bases déjà remplies). Le plafond est de
64 morceaux (~51 000 caractères) ; au-delà, on n'écrit plus et on le dit une
fois.

**Le retour** (`store.restoreOwnMaps`) fusionne la sauvegarde dans le monde : la
copie de l'auteur fait foi pour ses propres maps, et un identifiant déjà pris par
la map d'un autre joueur est libéré (`gen-1` → `gen-1-2`), parce que deux
serveurs peuvent très bien avoir créé chacun leur `gen-1`. L'opération réécrit la
base du lobby : c'est ce qui rend les maps jouables **pour tout le monde** dès
l'arrivée de leur auteur.

### L'emplacement : chaque lobby se souvient d'où il a posé quoi

Un trou est deux blocs, en coordonnées **absolues** : une map n'a donc de sens
que dans le cadre de l'endroit où elle a été dessinée. Cet endroit — le centre de
sa zone — est noté avec la map (`courses[].spot`), dans la base du lobby :

```
zone générée          meta.spot = plan.centre          (store.addCourse)
map posée dans un lobby store.placeInLobby → spot + trous décalés d'autant
redémarrage           store.courseSpot(map) → le lobby retrouve l'emplacement
                      zones.groundAt(seed, spot, size) lit les blocs : sol présent
                      → rien à refaire (on n'y croit pas sur parole, on regarde)
```

**Une map qui arrive** dans un lobby où elle n'a jamais été construite n'a pas
d'emplacement : `store.placeInLobby` lui en donne un, tiré de ses propres données
(`core/gen.js: spotForMap` — seed + id, déterministe) et au large des zones déjà
posées (`GEN.spotGap`), puis **décale ses trous de la même distance** : rien
n'est déformé, tout est déplacé. L'emplacement et les trous traduits sont écrits
dans la base du lobby, donc retrouvés tels quels au redémarrage suivant et au
passage suivant du même joueur.

C'est la **prolifération** : chaque lobby attrape les maps des joueurs qui
passent, chacune à sa place, et s'en souvient. Une map d'avant cette version n'a
pas d'emplacement : le seed seul décidait, donc elle est là où le seed l'a posée
(`courseSpot` le déduit), et ses coordonnées restent valables.

Un lobby ne garde pas tout : au-delà de `maxLobbyMaps` maps **attrapées**
(`courses[].imported`), il oublie les plus anciennes (`seen`, LRU). Les maps
créées sur place et celles de `config.js` ne partent jamais ; leurs collines, de
toute façon, restent dans le monde.

**La reconstruction** (`src/game/rebuild.js`) se déclenche au moment de jouer,
pas à l'arrivée : faire attendre tout le monde à l'entrée serait absurde.

```
1. sol      generator.start({seed, size, spot, course, teleport:false})
            — la map existante est réutilisée, le joueur n'est PAS téléporté
              au milieu de la zone : la partie l'emmènera à son départ
2. herbe    paint.enqueue(marks.holeOperations(seed, tee, hole) pour chaque trou)
            — les mêmes opérations que le joueur avait posées, dans le même ordre
3. forêt    forest.refresh(plan, {plant:true, mowed: marks.mowedColumns(...)})
            — elle contourne l'herbe fraîche (une liste de colonnes : le rough
              et le fairway sont le même bloc)
4. partie   actions.startCourse rappelé : la manche démarre sur un terrain prêt
```

`marks.js` existe pour ça : `markTee` / `markHole` en marchant et la
reconstruction doivent produire **les mêmes blocs**, sinon une map ne serait pas
la même selon qui la joue. Les deux passent donc par les mêmes fonctions.

Les arbres ne sont pas forcément identiques à ceux de la session d'origine (le
nombre de places prises par le parcours varie de quelques arbres) : sans
importance, le terrain, lui, est au bloc près. `zones.js` retient ce qui existe
déjà dans CE monde — les seeds dont le sol est posé, les maps dont les tabliers
le sont — donc une map ne se reconstruit qu'une fois : la deuxième partie est
immédiate.

Une reconstruction se lance quand on **joue une map absente du monde**
(`actions.playMap` → `rebuild.ensure`) : la partie démarre quand son sol est là.
`missing()` répond `"wait"` quand le chunk du sol est en cours de chargement : on
a demandé, on repasse — ce n'est pas un échec.
Finir un parcours, lui, ne lance rien : on ne pousse personne vers une autre
map.

## 9 bis 3. Les marques du parcours

C'est le joueur qui décide où la map commence et où elle finit, et ces marques
**ne touchent pas au relief** : on lit le bloc de surface de chaque colonne et
on l'échange (`src/game/paint.js`). La recherche de la surface ignore ce qui
pousse (`GROWTH` : végétation, troncs, feuilles) — on peint la terre, jamais le
haut d'un arbre, même si la forêt est déjà là quand on re-marque un trou.

Le dernier bloc d'une marque peut porter un `then` : c'est le signal que
l'herbe est posée, et c'est ainsi que la forêt du rough démarre
(`actions.markHole` → `forest.plant`).

```
Mark the tee   ─► disque organique d'herbe (GEN.pads.teeRadius), semé par
                  (seed de la map, position)
                  · la marque du trou si elle est déjà posée (reposée)
                  · puis la surface du centre → "Block of Gold"
Mark the hole  ─► chemin tracé à partir du seed (voir plus bas)
                  puis grand disque d'herbe (finishRadius, 20)
                  puis green d'herbe de jungle (greenRadius, 11)
                  puis les BUNKERS : 1 → 2 disques de sable (rayon 7 → 10) à
                  GEN.bunkers.ring du trou, dans un coin sec, rognés au bord du
                  lac (jamais une case d'eau ou de plage : leur hauteur est
                  celle du lit), chaque case posée au ras de l'herbe, à la
                  hauteur lue dans le plan (case[2]) — pas de vide, pas de poche
                  d'air entre le sable et l'herbe
                  · la marque du départ (reposée)
                  puis la surface du centre → "Finish Block"
(les deux)     ─► store.addHole(tee, hole, par provisoire 3) — le trou est posé
                  dès que les DEUX marques existent, sans bouton : la map est
                  alors jouable par tout le monde
Name the map   ─► store.publishCourse(map, nom) — la map reçoit son nom
                  puis la manche de validation démarre (`startCourse` avec
                  `validation: true`)
validation finie ─► core/round.parsFromStrokes → store.setCoursePars :
                  le par de la map est le total joué MOINS UN COUP
```

**Une map entièrement générée ne passe pas par là** : ses trous ne sont pas
marqués, ils sortent de `layoutForPlan`, et leur chemin n'est pas la bande de
`pathCells` mais une **route** (`sectorRoute` : une spirale dans le secteur du
trou, qui tourne de 120° du départ vers le green, 4 blocs de demi-largeur).
C'est `course.kind === "generated"` qui le dit à `marks.holeOperations`.

Chaque clic sur **Quick Create** pose une map de **plus** : elle s'appelle
`Course N` (le plus grand numéro déjà pris dans le lobby, plus un ;
`actions.courseNumber`), elle reste dans le lobby avec **sa case dans Play**, et
`store.saveOwnMaps` l'emporte dans la base de son auteur (les maps `generated`
n'en sont plus exclues). Aucun plafond.

Le clic est coupé en deux : `actions.newGeneratedCourse` (le seed, le nom,
l'emplacement — quelques millisecondes) puis `actions.layOutGenerated` (les trois
tracés, au tick suivant). Entre les deux, `standby.hold` a déjà emmené le joueur
au milieu de la zone, sur une plaque du bloc du sol posée à la hauteur du futur
sol : `until` la rend dès que `rebuild.missing` est nul, et la manche le
téléporte alors à son départ. `hold` le rattrape s'il passe sous la plaque, et
le repose à son point de départ au bout de 2 400 ticks si la zone ne vient pas.

**Le parcours se calcule en morceaux.** Un tracé de 256 × 256 coûte de 15 à
150 ms selon le seed — trois fois le budget d'un tick du moteur, qui coupe alors
le code du monde (`World code tick: internalError: Interrupted`). `layoutSteps`
rend donc la main à chaque pas : deux rotations de l'anneau construites, trois
testées à sec, ou quatre essais de tracé par tick (`SPOTS_BUILD_PER_TICK`,
`SPOTS_BARE_PER_TICK`, `ROUTE_ATTEMPTS_PER_TICK`) — ~4 ms par tick, pour le même
parcours au bloc près (`layoutForPlan` = `layoutSteps(...).run()`). Côté joueur,
le calcul se fait **pendant** que le sol se construit : `zones.markPendingLayout`
empêche `rebuild` de peindre l'herbe tant que les trous n'existent pas
(`missing` répond `wait`), et la manche démarre dès que les deux sont finis.
Même découpage pour la peinture : `rebuild` prépare **un trou par tick**, et les
colonnes tondues sont prises dans les opérations déjà construites
(`mowedFromOps`) au lieu d'être recalculées.

**Aucune route n'en croise une autre — à condition que la peinture prenne CE
tracé-là.** Le plan est propre par construction (secteurs disjoints), mais
`marks.holeOperations` passe à `linkOperations` le plan **et ses trous** : c'est
`routeForHole(plan, holes, …)` qui retrouve la route du plan. Sans les trous,
`linkOperations` ne retrouve rien et retombe sur `routePoints` — un tracé tiré
du seed, joli mais libre de couper la route voisine, et c'est ce qu'on voyait
sur les maps : les chemins se croisaient alors que le plan était bon. Un test
le vérifie colonne par colonne (deux trous d'une map générée ne peignent jamais
la même colonne, et la bande peinte est exactement `routeCells(route du plan)`).

**Aucune route n'en croise une autre.** `routesForCourse(plan, trous)` découpe le
disque en trois secteurs angulaires disjoints (un par trou, dans l'ordre du
balayage) et trace chaque route DANS son secteur : l'angle n'avance que dans le
sens du balayage, il ne revient jamais en arrière, et les bandes ne peuvent donc
ni se croiser ni se toucher. Les garde-fous (`routeLimits`) tiennent les tabliers
à distance ; quand un tracé ne rentre pas, il s'aplatit (moins d'ondulations),
puis se replie vers le centre (`scale`), et en dernier recours devient la spirale
nue. La route n'est pas enregistrée : elle se recalcule à partir du plan (seed +
les trois positions), et `routeForHole` la retrouve **au bloc près** pour la
peinture (`rebuild.js`, `pathmode.js`, `actions.markTee/markHole` passent tous la
liste des trous).

Dès que les DEUX marques sont connues (peu importe l'ordre), `pathCells` dessine
la bande qui les relie. Sans mode (map d'une version précédente), l'allure sort
de `pathStyle(mixSeeds(seed, départ, trou))`, parmi trois — `straight`, `curve`
(un arc qui bombe d'un côté) et `s` (une sinusoïde).

Avec un mode (`PATH_MODES` dans `src/core/gen.js`), c'est le mode qui décide de
la forme **et** de la largeur, trou après trou :

**Treize modes** = six formes × trois largeurs (la largeur `narrow` n'existe
que pour la ligne ; les autres formes ont normal et large) :

| `id` | Forme | Largeur |
| --- | --- | --- |
| `narrow-line` | `line` | `pathHalfWidthNarrow` (2) |
| `normal-line` | `line` | `pathHalfWidth` (4) |
| `large-line` | `line` | `pathHalfWidthLarge` (8) |
| `normal-curve` / `large-curve` | `curve` (un arc, `0.2 × usable`) | 4 / 8 |
| `normal-s` / `large-s` | `s` (une sinusoïde, `0.16 × usable`) | 4 / 8 |
| `normal-slalom` / `large-slalom` | `slalom` (trois virages, `sin 3πt`) | 4 / 8 |
| `normal-zigzag` / `large-zigzag` | `zigzag` (cinq diagonales, onde triangulaire) | 4 / 8 |
| `normal-whirl` / `large-whirl` | `whirl` (un tour complet) | 4 / 8 |

Le mode se choisit **avant** de marquer (`applyPathMode` le retient sans rien
peindre) ; sur une map qui a déjà des trous, il les refait tous.

Le `whirl` n'est pas une vague de plus en plus large (la bande balayée ne serait
qu'une tache) : le chemin entre par la tangente, décrit un cercle complet de
rayon `min(0.46 × usable, 2.9 × halfWidth)` au milieu du trou, et ressort au
même point. Le rayon suit la largeur pour que l'intérieur de la boucle reste
vide. Même map + mêmes positions = même tracé, dans un sens comme
dans l'autre (le seed est toujours calculé (départ, trou) dans cet ordre). La bande fait
`2 × pathHalfWidth + 1` blocs de large, part du tablier du départ et s'arrête
`greenRadius + 1` blocs avant le centre du green, pour rejoindre l'anneau
d'herbe sans recouvrir le green. Le chemin est enqueue **avant** les disques de
la fin, donc il ne peut pas les recouvrir.

La colonne exacte du départ est **retirée** des cases du chemin
(`actions.linkOperations`) : la bande naît sur le départ, et sans ce filtre elle
repeignait le `Block of Gold` en herbe de chemin — la marque disparaissait au
moment où l'on marquait le trou. Les marques, elles, passent toujours en dernier
et sont **reposées** : `Mark the hole` repose le bloc d'or du départ, `Mark the
tee` repose le `Finish Block` déjà posé. Une marque ne peut donc plus être
écrasée par ce qui est peint après elle.

Les opérations sont jouées dans l'ordre (un tablier d'abord, les marques
ensuite, sinon elles seraient recouvertes), 200 colonnes par tick
(`GEN.budget.paintPerTick`),
en sautant la végétation au-dessus de la surface peinte, et uniquement dans des
chunks chargés. Deux marques qui se suivent sont mises à la queue leu leu : on
peut marquer le départ puis le trou sans attendre.

Elles s'appliquent à **toutes** les maps marquées en jeu. Il n'y a plus de
parcours écrit dans `src/config.js` : `COURSES` est vide, et tout terrain vient
d'un seed.

### Changer le mode du parcours : effacer, puis redessiner

`src/game/pathmode.js` refait le parcours entier, et l'ordre **est** la règle :

```
1. effacer    les colonnes de l'ancien chemin (recalculées avec l'ancien mode)
              redeviennent GEN.blocks.rough ;
2. repousser  une opération `plants` remet la végétation au-dessus de ces
              colonnes — sinon l'ancien tracé resterait une bande pelée ;
3. redessiner marks.holeOperations(seed, tee, hole, mode) pour CHAQUE trou :
              tablier, chemin neuf, anneau, green, puis les deux marques ;
4. les arbres forest.refresh(plan, {plant: true}) retire ceux qui se retrouvent
              sur le nouveau chemin et replante là où l'ancien est effacé.
```

Sans l'étape 1 les deux tracés se superposeraient et la seconde application
d'un mode ne redonnerait pas exactement le premier tracé. Un seul travail à la
fois : `actions.applyPathMode` refuse un `Apply` pendant qu'une peinture tourne
(`paint.isRunning()`), et tout passe par la file de `paint.enqueue` — donc la
cadence reste `GEN.budget.paintPerTick` et une colonne n'est écrite que dans un
chunk chargé.

Le mode est un champ de la map (`store.cloneCourses` / `store.addCourse`), donc
il traverse la sauvegarde, la base du joueur, le rechargement et
`rebuild.dress` : une map reconstruite garde sa forme. Une zone neuve part en
`normal-line` (`generator.js`).

### Chunks : demander, attendre, écrire

Bloxd ne garde que les chunks proches d'un joueur, et une zone générée est à
60 000 blocs de tout le monde. Écrire dans un chunk non chargé **ne fait rien et
ne lève rien** : la zone arriverait vide, et le joueur tomberait dedans.

```
api.getBlock(x, y, z)            ─► demande le chunk (n'importe quel bloc du chunk)
                                     … le chunk est là au tick suivant
api.isBlockInLoadedChunk(x,y,z)  ─► est-il chargé, maintenant ?
```

`src/game/chunks.js` emballe les deux : `createLoader().ensure(x, y, z)` demande
le chunk puis répond `true` quand on peut écrire. La génération s'en sert **deux
fois** : une phase de chargement au début (les chunks de la zone, huit par tick),
puis un garde-fou par rectangle (on s'arrête au premier rect dont le chunk n'est
pas prêt, l'ordre des lignes est conservé). `finish()` attend aussi le chunk du
départ avant de vérifier le bloc et de téléporter ; `spawnBall` attend le chunk
du trou avant de chercher de l'air. Sans ça, `getBlock` répond `"Unloaded"`, qui
n'est pas `"Air"`, et la balle refuserait de naître.

## 9 bis 4. La pratique a un trou (si on le pose)

La pratique (`/gr practice`, `Play → Practice`) n'a **pas de départ** : la balle
naît aux pieds du joueur et il joue d'où il veut. `session.js` la fait tourner
en mode `tutorial`, qui **désactive la capture** — une balle de pratique n'a
nulle part où se rentrer, et c'est voulu.

Le joueur peut pourtant décider **où elle finit** :

```
shop    play.hole    « Hole here » → le bloc sous les pieds devient le trou
                     (visible seulement pendant une manche de pratique)
        play.nohole  « Remove the hole » → retour à une balle libre
session placePracticeHole(joueur)  hole.hole = bloc sous le joueur,
                                   practiceHole = true, round.current = 0,
                                   flèche d'écran vers le trou
        clearPracticeHole(joueur)  practiceHole = false, flèche effacée
capture if (centre && (!session.tutorial || session.practiceHole))
```

Un trou rentré en pratique ne passe **pas** par `nextHole` : il n'y a ni par, ni
trou suivant, ni manche de validation. `sinkPractice` annonce
`Practice hole · in N strokes`, laisse la balle dans le trou le temps qu'on la
voie (34 ticks), puis **la remet aux pieds du joueur** (`round.current = 0`,
`ballAtFeet` = `randomBallSpawn` autour de son bloc) : il n'y a pas de départ,
donc c'est d'ici qu'il repart, et le trou reste où il l'a mis. La pratique ne
s'arrête jamais toute seule.

`rescueFallingPlayers` **ignore les manches de pratique** : un trou posé très
haut au-dessus du joueur ferait croire à une chute, et le ramènerait à sa balle
sans raison.

## 9 ter. Le Shop

Aucune commande : le joueur clique des articles de shop. Un article sans `cost`
est un bouton (`onPlayerBoughtShopItem` arrive quand même, rien n'est débité).

```
Play       play.generated (« Quick Create » · « Play in a generated map, may
           take some time to generate. » · image Snowdash : un seed, une map
           de 256 × 256 générée au clic, et la manche démarre),
           play.practice (« Practice » · « Spawn a ball here, practice with
           it » · image Grass Block : une balle aux pieds, rien n'est
           construit), puis UNE CASE PAR MAP :
           play.map.<courseId> (titre = le nom de la map, description = ses
           trous et son par, menu déroulant « Play alone » / « Start a
           competition », bouton « Play »),
           play.again, play.stop
Race       race.item.push/pull/freeze/fog/tar/lift : les six items de
           sabotage, `hidden` hors course, `canBuy` faux à zéro exemplaire
Create     create.seed (chiffres seulement) → create.zone (taille)
           → create.mode (à choisir AVANT de marquer) → create.tee,
           create.hole (les deux marques posent le trou) → create.publish
           (nom au clavier, puis la manche de validation) · outils :
           create.remove (la dernière map)
utilitaires util.ball (« Bring my ball ») dans la catégorie PAR DÉFAUT de Bloxd
           `classicGame:utilities`, qu'on ne configure pas : elle garde son
           titre et son icône. L'article est `hidden` tant que le joueur n'a
           pas de balle en jeu (`session.isPlaying` + `ball.exists(ballId)`),
           donc il n'apparaît qu'en partie.
```

Trois catégories, et pas une de plus : **Play**, **Create** (`You can build
your own courses here.`) et **Race** (`Start together, sabotage each other,
first to the last hole wins.`).

**Play n'a pas de liste de maps** : chaque map a **sa case**, et c'est la case
qui décide *comment* on la joue. Trois états la font changer, et rien d'autre
(`shop.courseSpec`) :

```
priorité   play.generated 2000, play.practice 1900 (deux cases FIXES, même
           titre, même description, même image, toujours en haut),
           puis les maps : 1000 - index du lobby,
           et une compétition ouverte : 1800 (sous les deux fixes, au-dessus
           des autres)
compétition ouverte   titre « <map> · competition », description « A
           competition will be played here · N players · <hôte> gives the
           start. », bouton « Start » (l'hôte) / « Leave » (invité) /
           « Join » (les autres) ; le menu déroulant disparaît
jouée seule par un AUTRE   `hidden: true` — la case n'existe pas pour lui
           (et `actions.startCourse` refuse, `reason: "solo"` : une case
           cachée reste cliquable par un chemin détourné)
jouée seule par MOI   description « You are playing this map alone. »
compétition en cours   `canBuy: false`, « A competition is running here »
```

Les cases sont **par joueur** (la même map est cachée pour l'un, visible pour
l'autre) : `shop.putCases` garde la liste des clés écrites (`written`) pour
cacher celles qui ont disparu, et `shop.rebuild()` réécrit les cases de **tous**
les joueurs quand la liste des maps change. `session.addStartHook` /
`addStopHook` / `race.setChangeHook` font la même chose quand une partie
démarre ou s'arrête : la case d'une map jouée seule disparaît chez les autres
au tick où la manche commence.

Le **Clubhouse** et le **Tuning** ont été
retirés du Shop ; leurs gestes restent au propriétaire par la console
(`/gr status`, `/gr clubs`, `/gr wind`, `/gr set`…).

Create se lit de haut en bas comme une recette : **le seed d'abord** (c'est lui
qui définit le terrain), puis **Generate a zone** (on choisit la taille, on
appuie, on est téléporté), puis les deux marques marchées, et enfin **Name the
map**. Il n'y a **pas de bouton « New map »** — générer une zone crée la map
(`gen-N`) et l'installe comme map éditée —, plus de bouton d'info « Editing … »,
et plus de bouton « Edit a map » (agir sur une map suffit à la sélectionner) : le
premier bouton est le seed.

### Un trou → jouable par tout le monde

Une map n'a **rien à publier** : `store.canPlay` ne demande qu'une chose, un
trou. Conséquences, toutes dans `store.js` :

- `store.playableCourses()` = **toutes** les maps qui ont au moins un trou —
  celles de tout le monde, y compris les zones qu'un joueur vient de générer ;
- `store.canPlay(map)` ne prend même plus le joueur : `courseStartingAt` lance
  donc la manche de n'importe qui qui marche sur le départ ;
- `store.publishCourse(map, nom)` n'ouvre plus rien : il écrit le nom (et
  `published: true`, l'étiquette qui fait passer le bouton de *Name* à
  *Rename*), sauvegarde, et `shop.rebuild()` réécrit la liste immédiatement.

Le drapeau `published` ne sert donc plus qu'à l'**étiquette** du bouton ; il est
**absent** sur les maps de `src/config.js` et sur celles d'avant, que
`isPublished` considère nommées. `/gr dump` écrit `published: false` pour une map
pas encore nommée.

Quatre gestes de maintenance ont aussi quitté le Shop : **Export the map
table**, **Reload from the database**, **Recompute the pars** et **Remove the
last hole**. Ils restent entièrement fonctionnels, mais en cachette, dans la
console du propriétaire : `/gr dump`, `/gr reload`, `/gr autopar`, `/gr undo`
(nouveau — il appelle `actions.removeLastHole`).

**Une saisie par bouton, un bouton pour valider.** Tout article qui a besoin
d'une valeur porte son `userInput` et se valide avec son `buyButtonText` :

- la liste des maps est posée sur **chaque** bouton de Create qui agit sur une
  map (`create.tee`, `create.hole`, `create.remove`), avec `initialValue` = la
  map éditée : l'article dit donc toujours sur quelle map il va agir, et un clic
  suffit. Il n'y a **pas de bouton « Edit a map »** : agir sur une map la rend
  éditée (`shop.targetMap` → `actions.focusCourse`), et une map dont on ne veut
  plus se supprime pour être refaite ;
- `create.seed` est un champ **nombre** (`type: "number"`, chiffres seulement :
  `actions.setSeed` refuse les lettres), `create.add` aussi (le nombre de coups
  se tape, borné à 1 → 20), `create.publish` est un champ **texte** (le nom de
  la course, nettoyé et borné à 24 caractères par `actions.publishCourse`),
  `create.zone` garde sa liste de tailles ;
- **jamais `autoSubmit`** : dérouler une liste ne doit pas déclencher l'action,
  sinon on ne peut plus choisir sans agir — et comme `refresh()` réécrit les
  articles du joueur après chaque clic, un `autoSubmit` pouvait rejouer un clic
  tout seul. On choisit, **puis** on appuie sur le bouton de l'article ;
- un article qui ne peut rien faire est `canBuy: false` (aucune map, par pas
  encore marqué) au lieu d'échouer en silence après le clic.

`shop.optionsFor(liste)` écrit les libellés des listes : **le nom de la map, et
rien d'autre**. Les identifiants (`gen-1`, `links`) restent internes ; deux maps
du même nom sont numérotées (`Sunset Links (2)`) et `optionIds` garde la
correspondance libellé → identifiant, donc un clic retrouve exactement sa map.
`shop.targetMap(joueur, saisie)` s'en sert pour choisir la map éditée via
`actions.focusCourse` (silencieux : le bouton affichait déjà la map). Une map
disparue entre deux ouvertures du Shop donne un message clair, pas une
exception.

Deux niveaux : `createShopItem` (global, construit une fois au premier tick) et
`createShopItemForPlayer` (par joueur). Tout ce qui dépend du joueur — sa
partie, sa map en cours d'édition, le vent, la valeur d'un réglage — est réécrit
**pour lui** à l'arrivée et à chaque `onPlayerToggledShopMenu`.

Les boutons de **construction** sont écrits pour tout le monde : chaque joueur
génère sa zone, la marque, la publie. Ce qui est filtré, c'est le **chantier** :
`actions.editableCourses(joueur)` ne rend que les maps dont il est l'auteur
(`store.owns`), et `actions.editingCourse(joueur)` en prend la **dernière** —
celle qu'il vient de créer. Les boutons « Mark the tee », « Mark the hole »,
« Path mode », « Publish » et « Delete » n'ont donc **aucune
liste** : ils agissent sur ce seul terrain, et un `Generate` le remplace
aussitôt (`onCourse` → `draft.courseId`). Publier partage le droit de **jouer**
la map, pas celui de la modifier. Une map sans auteur (celles de `config.js`,
celles d'avant les droits) reste au propriétaire du monde. Seul **Play** garde
une liste déroulante : il faut bien choisir la map qu'on joue.

Les `image` des articles sont des noms de **blocs et d'items** de Bloxd
(`BLOCK_NAMES.txt`, `ITEM_NAMES.txt`), jamais des icônes : une seule famille
d'images dans tout le Shop, et `tests/shop.test.js` vérifie que chaque nom
existe (une faute de frappe donnerait une case vide).

`src/game/actions.js` contient une fonction par geste ; `shop.onBought` traduit
`(clé d'article, saisie)` en appel. La console `/gr` du propriétaire appelle les
mêmes fonctions, donc les tests couvrent les deux chemins.

## 9 quater 2. La course entre joueurs

Le golf se jouait déjà en parallèle — chaque session avance seule — mais deux
joueurs ne partaient jamais **ensemble**. `src/game/race.js` ajoute ce qui
manquait :

```
salle d'attente   la case d'une map, menu « Start a competition » :
                  gate { courseId, course, hostId, players[] }. La case monte
                  en haut du Shop de TOUT LE MONDE (« <map> · competition »,
                  priorité 1800, sous les deux cases fixes), l'hôte y est
                  téléporté, les autres la rejoignent (bouton « Join »).
                  Aucun compte à rebours : la salle attend son hôte.
départ groupé     startGateNow (l'hôte reclique la case, devenue « Start ») :
                  startGate → session.start(... {raceId}) pour chacun, au même
                  tick, sur le même trou, puis items.giveKit(...)
course            chaque coureur joue sa balle ; les items visent le coureur
                  juste devant (voir plus bas). Arrivée = fin du parcours.
classement        chaque arrivée annoncée avec sa place ; la dernière ferme la
                  course sur une table et range les kits
```

**Qui vise qui** (`race.targetFor`) : le classement du moment (les arrivés
d'abord, puis `holeIndex` et les coups du trou en cours), et l'item tombe sur le
coureur **juste devant**, ou sur celui qui suit quand on mène. Rien n'est tiré
au sort : un item ne peut pas viser un joueur à l'autre bout du classement, et
seul dans la course il n'est pas consommé.

**Les items** (`src/game/items.js`) sont de deux familles :

```
natifs   RACE_NATIVES : « Splash Knockback Potion » et « Snowdash », donnés par
         giveItem avec un customDisplayName (comme les clubs), redonnés dès
         qu'ils ont servi, retirés à la fin de la course. Le MOTEUR fait
         l'effet : on ne fait que les rendre disponibles.
nôtres   RACE_ITEMS : push (vent qui écarte la balle du trou), pull (le gopher
         la ramène vers son départ), freeze (vitesse remise à zéro à chaque
         tick), fog (flèche du trou effacée puis redessinée), tar (14 % de
         vitesse en moins par tick AU SOL), lift (sa propre balle, 8 blocs vers
         le trou). Chacun est un article du Shop : un clic, un effet.
```

Aucun item n'écrit un bloc : ce sont des `setPosition` / `setVelocity` sur la
balle du visé, comme un coup. Le gel et le goudron passent par
`items.onTick`, appelé **après** `session.onTick` — sinon la physique du tick
annulerait le gel qu'on vient de poser.

`session.js` expose deux listes d'inscriptions (`addFinishHook`,
`addStopHook`) : la course apprend les arrivées et les abandons sans que la
session ait besoin de la connaître (pas de cycle d'imports).

### La plaque de départ et la compétition

`race.open` **téléporte l'hôte sur le départ de la map** (`visitCourse` →
`course.teeSpawn`, soit le bloc au-dessus du `Block of Gold`). Or ce bloc est
aussi la plaque qui démarre une manche (`onBlockStandStart`) : le moteur
appelait donc `session.start` pour l'hôte, une manche solo démarrait dans son
dos, et `race.onTick` — qui sort de la salle d'attente tout joueur « en train
de jouer » — fermait la compétition au tick suivant (« The competition is off:
its host left »), alors que l'hôte n'avait jamais quitté le monde.

Deux gardes, et une règle de vocabulaire :

- `onBlockStandStart` **ignore un joueur qui attend une compétition**
  (`race.isWaiting`) : c'est le départ groupé qui le lance, pas la plaque ;
- `race.onTick` distingue **« parti »** de **« occupé »** : un hôte encore dans
  le monde qui s'est mis à jouer ferme la compétition avec
  « its host started a round », jamais avec « its host left » ;
- `getPlayerIds()` fait foi pour dire qu'un joueur est là (`playerIsInGame`
  n'est qu'un repli, et le doute profite au joueur) : on ne ferme jamais une
  compétition sur une incertitude.

## 9 quater. Ce que le joueur voit

Trois surfaces, et chacune a son rôle :

| Surface | API | Pour quoi |
| --- | --- | --- |
| **Shop** | `sendOverShopInfo(joueur, parties)` | **le retour d'un bouton** : ce que le clic vient de faire, et pourquoi il n'a pas pu |
| **chat** | `sendMessage` / `broadcastMessage` | un événement, une fois : un coup, un trou, une pénalité, une map publiée |
| **panneau de droite** | `setClientOption(joueur, "RightInfoText", parties)` | ce qu'on veut lire à tout moment : le titre, la manche en cours, le vent |
| **milieu de l'écran** | `sendFlyingMiddleMessage`, `initiateMiddleScreenBar` | le coup en cours, le verdict d'un trou |

**Le panneau de droite est composé en un seul endroit** (`hud.showSidebar`),
sinon ses lignes se contrediraient : le **titre** (`MESSAGES.prefix`, 22 px,
gras — plus gros que tout le reste du panneau), l'**état de la manche**
(`hud.setRoundProvider` : `session.js` répond la map, le trou et les coups, la
session important déjà `hud` et pas l'inverse), puis le **vent** (`wind.js`).
Hors partie, la session répond `null` et le panneau affiche une indication en
gris (`MESSAGES.colours.dim`) : `Open the shop and start a course.` — un panneau
vide ne dit rien. Les tailles viennent de `utils/text` (`fontSize`, `fontWeight`,
`opacity` sont acceptés par `CustomTextStyling`), jamais d'un style par défaut
supposé.

**Le retour d'un bouton ne va pas dans le chat.** `hud.overShop(joueur, parties)`
passe par `api.sendOverShopInfo` : la ligne s'affiche **dans le Shop**, au même
endroit que l'`onBoughtMessage` d'un article, deux secondes puis elle disparaît
— au lieu de rester dans le chat et d'y noyer les coups des autres joueurs.
`hud.shopError` fait la même chose en rouge (`✖`) pour un clic refusé.

La ligne est **aplatie en une seule teinte sombre** (`utils/text.plain`, puis
`MESSAGES.shop` : vert foncé pour un retour, rouge foncé pour un refus) : le
fond du Shop est vert lime, les couleurs du chat (jaune `title`, bleu `stroke`,
vert fluo `good`) s'y perdent. Et le texte est réduit au strict nécessaire —
`Tee marked.`, `Hole 2 added.`, `Path redrawn · Large Whirl`, `Zone ready ·
Sunset Links`, `Renamed to Sunset Links`, `Rebuilding Sunset Links…` : pas de
coordonnées, pas de décompte de blocs, pas de mode d'emploi.

Qui est concerné : `setSeed`, `generateZone`, `markTee`, `markHole`,
`publishCourse`, `deleteCourse`, `stopRound`, `bringBall`, leurs erreurs, et les
messages **asynchrones** qui répondent à ces clics — `generator.finish`,
`paint.finish`, `forest.finish`. Restent dans le chat : tout ce qui se passe
**pendant** la partie (coups, trous, scores, records, classement) et les
annonces à tout le monde (map publiée, record du monde).

Le Shop sait qui l'a ouvert (`onPlayerToggledShopMenu` → `hud.setShopOpen`). S'il
est **fermé** quand le message part — une génération qui se termine après la
fermeture, une commande de console — la ligne repart dans le chat : un message
que personne ne peut lire est un message perdu.

Le panneau de droite est un `clientOption` : il **reste** affiché tant qu'on ne
le réécrit pas, joueur par joueur. C'est ce qui a fait sortir le vent du chat —
il tournait toutes les 45 s, donc une ligne au milieu de chaque partie. Il est
réécrit à trois moments seulement : au premier vent, à chaque changement, et à
l'arrivée d'un joueur (sinon il ne verrait rien). `hud.showWind` compose les
parties (`{ str, style:{ color } }`, un `\n` fait la ligne suivante) et
`hud.clearRightInfo` rend le panneau au moteur quand le joueur s'en va.

## 9 quinquies. Le monde ouvert (`openWorld.js`)

Un **second World Code**, indépendant du jeu : une map de **1 000 × 1 000**
remplie de **parcours de golf**, et rien d'autre. Il ne lit ni le Shop, ni la
base du lobby, ni une balle — il ne connaît que des blocs, des joueurs et son
seed.

**Le monde est borné**, et c'est la première différence avec un terrain infini :
un carré de `world.size` blocs centré sur l'origine, dont les `world.wall`
derniers blocs montent en montagne (`wallHeight`). On ne le quitte pas, et on le
voit de loin. Un chunk du bord dépasse le carré : `advance` saute les colonnes
hors du monde, et `enqueueAround` ne demande jamais un chunk entièrement
dehors — rien n'est donc construit au-delà du bord.

**Les parcours** (`courses.js`) sont ~96 greens, posés en anneaux du milieu vers
le bord, plus les quatre coins. Leur rayon suit la distance au milieu
(`minRadius` 9 → `maxRadius` 50, coins 72) : **plus c'est loin du milieu, plus
c'est grand** — Ø 30 au centre, ~100 au bord, 144 aux coins. Un parcours n'est
gardé que s'il ne touche personne (`gap` blocs), s'il tient dans le monde et
s'il ne mord pas sur la plaine du spawn (`clear`). Il n'y a **aucun départ** :
on y joue avec la balle de practice, d'où l'on veut.

Un parcours, dans `columnAt` : `Finish Block` + mât de 3 `Maple Fence` + fanion
`Red Wool` sur la colonne du centre, `Overgrown Jungle Grass Block` sur le green
(42 % du rayon), `Overgrown Grass Block` sur le reste du plateau, `Sand` dans
les bunkers. Aucune plante, aucune eau, et comme les arbres ne poussent que sur
`Grass Block`, aucun arbre sur un parcours. Le plateau est **exactement plat** :
c'est ce qui rend un green jouable.

```
config.js    OPEN = { seed, world: { size, wall, wallHeight },
             courses: { seed, clear, from, to, step, minRadius, maxRadius,
                        corners, cornerRadius, gap, blend, greenRatio, minGreen,
                        bunkers, plate, green, sand, hole, pole, flag },
             spawn: [20, 10, 20], groundY: 9, flat, blend, amplitude, peak,
             peakFrom, scale, detail, sea, beach, rock, snow, treeGap,
             forestFrom, treeChance, trunk, fill, chunk, radiusChunks,
             blocksPerTick, keepChunks, panelEveryTicks }
courses.js   courses()           ─► les ~96 parcours, calculés une fois
             courseAt(x, z)      ─► { course, distance } | null (index spatial)
             nearestCourse(x, z) ─► le trou le plus proche, même loin
             insideWorld(x, z) / worldHalf() / worldSize()
terrain.js   baseHeight(x, z)    ─► le relief naturel, plaine du spawn incluse
             wallLift(x, z)      ─► la montagne du bord (0, puis t² × wallHeight)
             heightAt(x, z)      ─► plateau du parcours, ou relief + montagne
             columnAt(x, z)      ─► { y, top, water, plant } : bloc, eau, végétation
             treesNear(x0, z0, x1, z1) ─► les arbres dont le feuillage peut toucher
             treeBlocks(arbre, rect)   ─► ses blocs, DÉCOUPÉS au rectangle
openWorld.js panel.js     render(état)       ─► { parts, lines } : le panneau de droite
             percent, bar, compact, etaSeconds ─► les nombres du panneau
             (pur : aucune api, donc testable sans monde)
openWorld.js tick / onPlayerJoin / onPlayerLeave / onPlayerAttemptChangeBlock
```

**Rien n'est stocké : tout est calculé.** `heightAt` est une fonction pure de
`(x, z)` et du seed — pas de `Math.random`, pas de table, pas de sauvegarde.
C'est ce qui permet de générer par morceaux, dans n'importe quel ordre, et de
retrouver exactement le même monde des mois plus tard.

```
parcours    distance ≤ radius           → plateau (plat, à la hauteur du centre)
            radius < distance < +blend  → smoothstep du plateau vers le relief
            aucun parcours              → relief + montagne du bord
relief      hills = fractalNoise(seed, scale, 2 octaves)
            étiré autour de 0.5 (× 2) : sans ça, toutes les octaves moyennées
            restent entre 0.4 et 0.6 et le monde entier est une plaine
            base = groundY + (hills - 0.5) × 2 × amplitude     → 1 … 17
crêtes      ridge = fractalNoise(seed + 101, scale × 2.6, 3)
            rise = clamp01((ridge - peakFrom) / (1 - peakFrom))
            hauteur += rise^1.5 × peak                         → jusqu'à 28
plaine      d ≤ flat → groundY ; d ≥ blend → relief ; entre les deux, smoothstep
eau         y ≤ sea → sable + eau jusqu'à `sea` ; y ≤ sea + beach → plage
roche/neige y ≥ groundY + rock → Stone ; y ≥ groundY + snow → Snowy Messy Stone
```

**La plaine du spawn** (`flat` 18 blocs, `blend` 56) est ce qui rend l'arrivée
sûre : le bloc sous [20, 10, 20] est en y = 9, et dans un rayon de 18 blocs il
n'y a **ni pente, ni eau, ni arbre**. Le raccord se fait en smoothstep, donc
jamais plus de deux blocs entre deux colonnes voisines.

**Le terrain sort par chunks, sans que personne n'ait à marcher** : les
**1 024 chunks de la carte** (un carré de 1 000 × 1 000 à chunks de 32) sont mis
en file une fois, du spawn vers le bord (`worldCells`), et un chunk à la fois
est écrit, colonnes d'abord puis arbres, sous un budget de `blocksPerTick`
(1 200). Les chunks **autour des joueurs** (`markUrgent`, `2 × radiusChunks + 1`
par joueur) passent devant : on n'attend jamais la carte entière pour jouer.

Chaque chunk est **demandé au moteur par une lecture** (`api.getBlock(x, y, z)`
sur la colonne qu'on s'apprête à écrire) : le moteur le charge, et au tick
suivant il est lisible — donc écrivable. C'est la même règle que
`src/game/chunks.js`, et c'est ce qui permet de bâtir une zone loin de tout
joueur.

**Un chunk déjà construit ne se refait pas.** Une carte bâtie par une version
précédente est déjà là, bloc pour bloc ; la reconstruire coûterait 5 000
écritures par chunk pour rien (et noierait le moteur). Chaque chunk porte donc
**deux colonnes témoins** (`probesOf` : les offsets `[8, 8]` et `[24, 24]`,
`y = columnAt(x, z).y`, c'est-à-dire le bloc de surface que la carte doit avoir
là). Elles sont lues (`api.getBlock`) juste après le chargement du chunk, avant
la moindre écriture : si **les deux** valent déjà le bloc attendu, le chunk est
**sauté** entier (`rememberBuilt(key, false)`, compteur `adopted`), sans écrire
un bloc. Si une seule diffère — un chunk à moitié écrit, une carte d'une autre
version — le chunk est refait normalement.

Deux témoins, pas un : le plancher du spawn (9 × 9) peut faire croire à un chunk
voisin qu'il est déjà bâti, et une colonne d'eau ou un arbre changerait la
première. Et le **chunk du spawn est toujours reconstruit** (`probesOf` rend `[]`)
— c'est là que le joueur atterrit.

Un chunk que le moteur ne donne pas (il répond « Unloaded » pendant plus de
`STALL_TICKS` = 20 ticks) **ne bloque pas la carte** : il est mis de côté,
réessayé deux fois en fin de file (`deferJob`), puis abandonné jusqu'à ce qu'un
joueur s'en approche. Et **sans aucun joueur dans le monde, la boucle ne
travaille pas** : le moteur ne charge pas de chunk sans personne.

**La carte est la même, quel que soit l'ordre.** Chaque chunk est écrit une
seule fois, à partir de fonctions pures de `(x, z)` et du seed : l'ordre de
construction (spawn d'abord, joueurs d'abord, ou n'importe quel autre) ne change
pas un bloc. Un test compare deux mondes construits dans deux ordres
différents, colonne par colonne.

```
un chunk de 32 × 32   ≈ 1 024 colonnes × 4 blocs (setBlockRect pour le sol)
                        + l'eau + les plantes
                      + les arbres (1 par case de 7 × 7, découpés aux bords)
                      ≈ 5 000 blocs → 4 à 5 ticks
en attente            un chunk non chargé sort de la boucle du tick : `getBlock`
                      l'a demandé, il arrive au tick suivant (même règle que
                      `src/game/chunks.js`, d'où un petit chargeur local — le
                      monde ouvert n'importe rien de `src/game/`)
mémoire               `built` retient les clés « cx,cz » déjà construites ;
                      au-delà de `keepChunks`, les plus anciennes sont oubliées
                      (elles se referont si quelqu'un y retourne)
```

**Le spawn ne tombe jamais.** Trois garde-fous, dans cet ordre :

1. `onPlayerJoin` pose le joueur **pile** en [20, 10, 20] et le met sous
   surveillance (`held`) ;
2. tant que le bloc du spawn ne répond pas, un **plancher de secours**
   (`PAD` = 4 blocs) est retenté à chaque tick — mais seulement quand la lecture
   est possible : écrire dans un chunk non chargé ne fait rien, en silence, donc
   on ne tente l'écriture qu'une fois le chunk là ;
3. `held` le retient quelques ticks (re-téléportation s'il tombe), et
   `rescueFalling` ramène au spawn quiconque passe sous y = −8.

Un quatrième s'occupe du bord : `keepInside` ramène dans le carré (deux blocs
à l'intérieur) quiconque en sort par une téléportation.

**Le panneau de droite dit ce qui se passe.** Une génération qui travaille en
silence est une boîte noire : `panel.js` transforme l'état de la boucle en huit
lignes, réécrites cinq fois par seconde (`OPEN.panelEveryTicks` = 4) et
**seulement si le texte a changé** (`lastPanel`), ce qui évite d'inonder le
client.

```
[#####-----] 48%                built.size / le nombre de chunks de la carte
Ground · chunk 55%              phase (spawn, ground, trees, waiting, idle)
491 / 1,024 chunks · 49 around you   la carte, et la vue du joueur
1.2k blocks/tick · 24k/s        counters.perTick / perSecond
Queue 25 · ~6s to fill          queue.length, et l'estimation
Session 24 chunks · 135k blocks counters.sessionChunks / sessionBlocks
Memory 24 / 4.1k chunks         built.size / OPEN.keepChunks
1,000 × 1,000 · 96 courses      world.size / courseCount()
312, 14, -88 · forest · nearest 64 wide, 22 away
```
Sur un parcours, la dernière ligne devient `360, 10, 360 · on a green, 144
wide` : `biomeAt` lit le parcours (green, fairway, trou) avant le terrain, donc
la taille affichée est celle du parcours où l'on se tient.

Le pourcentage est celui de la **vue du joueur**, pas du monde (le monde n'a pas
de total) : 49 chunks à construire, `percent` plafonne à 99 tant qu'il en manque
un. Le débit par seconde est une moyenne glissante de 40 ticks, et l'estimation
(`etaSeconds`) divise les chunks restants par la taille moyenne d'un chunk dans
la session — elle compte donc déjà les attentes de chunks.

**On ne perce pas le décor** : le sol est une coquille de `fill` (3) blocs, et
`onPlayerAttemptChangeBlock` répond `preventChange`. Sans ça, un joueur qui
creuse sous lui disparaît dans le vide.

## 10. Tests

- `tests/gen.test.js` (23 cas) : la zone sans monde Bloxd — même seed = mêmes
  collines, `reliefShape` (l'amplitude suit la taille : 4 blocs sur 128, 8 sur
  256, et jamais deux blocs d'écart entre voisines), les **lacs** (du sable sous
  tous les blocs d'eau, la ligne du lac sort en sable puis en eau, le centre du
  terrain reste sec, aucun arbre dans l'eau, et pas de lac dans une zone de
  test), les **routes** (`routePoints` pour un trou marqué à la main : départ et
  arrivée exacts, deux seeds deux tracés, et `routeCells` ne laisse aucun trou ;
  `sectorRoute` + `layoutForPlan` : trois routes qui ne se croisent **jamais** —
  deux axes à plus de 10 blocs, aucune route dans le green d'un autre trou —,
  même seed mêmes routes au bloc près, et le tracé retrouvé par `routeForHole` ;
  `layoutSteps` : le même parcours, en plus de cinq pas, chacun borné, et la
  route peinte est bien celle du plan (le secteur d'un trou la retrouve) ;
  **aucune route sur l'eau** : sur six seeds à 256, tous les points d'axe sont à
  plus de trois blocs du bord de l'eau, et les zones plus petites restent
  sèches),
  les **tabliers** (green ≥ 10, anneau ≥ 18, départ ≥ 8) et les **bunkers** (un
  ou deux, rayon ≥ 6, jamais sur le trou), même seed = même endroit
  (`spotForSeed`), `planForSeed` stable,
  `seedFromText` (« 42 » = 42, « golf » = toujours le même nombre), `mixSeeds`
  sensible à chaque argument, les bosquets (quatre ou cinq arbres serrés par
  50 × 50, une seule essence, tronc de 1 à 3, rond d'arrivée dégagé, même seed
  = même forêt) et la forme d'un
  arbre (tronc, 5×2×5, 3×1×3, croix du sommet, les deux passes feuilles/tronc),
  et **aucun `Math.random`** dans les quatre fichiers de génération (test sur
  les sources). Et l'emplacement d'une map qui arrive (`spotForMap`) : même map
  + même liste de zones prises → même point, deux maps du même seed ne se
  superposent pas, et chacune se pose au large des précédentes (`spotTooClose`).
- `tests/swing.test.js`, `terrain.test.js` (10 cas), `round.test.js`,
  `scheduler.test.js` : logique pure, sans `api` — dont l'herbe qui divise la
  vitesse par 2.5 à l'atterrissage et pas pendant un roulé, et
  `parsFromStrokes`, le
  par d'une map tiré de sa manche de validation (total joué − 1, réparti au
  prorata des trous).
- `tests/maps.test.js` (5 cas) : une map créée est sauvegardée dans la base de
  son auteur et disparaît quand il la supprime ; à l'arrivée dans un autre
  monde, ses maps reviennent et sont jouables par les autres ; jouer une map que
  le monde ne contient pas déclenche la reconstruction (le bloc d'or est là, la
  manche démarre), et la deuxième partie ne reconstruit rien — la map arrivée
  **change d'emplacement** et ses trous suivent, sans déformation ; un lobby qui
  redémarre (mêmes collines, même base, mémoire du monde vide) **retrouve son
  emplacement et ne re-génère pas son sol** ; un lobby oublie les maps attrapées
  les plus anciennes au-delà de `maxLobbyMaps`, et les oubliées sortent de Play.
- `tests/race.test.js` (9 cas) : la compétition ouverte depuis la case d'une
  map (annonce à tout le monde, hôte téléporté, case remontée sous les deux
  boutons fixes avec « Start » pour l'hôte et « Join » pour les autres, un
  invité qui entre, 2 players, et **rien qui parte tout seul** : `tick(200)`
  sans « Go! »), le départ donné par l'hôte et la case qui redevient une map
  ordinaire quand il s'en va, les items (le coureur
  juste devant est touché, la victime est prévenue, l'exemplaire est décompté),
  un item **non consommé** quand on est seul, les items **invisibles** hors
  course, les arrivées avec leur place puis la table qui ferme la course, l'Ice
  Cube qui remet la vitesse à zéro, le Fog Horn qui efface puis redessine la
  flèche, et la recharge automatique au bout de 30 s.
- `tests/shop.test.js` (28 cas) : charge le bundle, vérifie que le Shop a ses
  **trois** catégories (Play, Create, Race), le seed en premier bouton, aucun
  bouton d'info ni « New map », **plus un seul bouton de trou** (le parcours est
  généré) et **aucun prix**, que les **deux cases fixes** disent exactement
  « Quick Create » · « Play in a generated map, may take some time to
  generate. » et « Practice » · « Spawn a ball here, practice with it », qu'il
  n'existe **plus** d'article global `play.map` ni de case `race.join`, que
  chaque map a **sa case** avec le menu « Play alone / Start a competition »
  (et que deux maps du même nom sont numérotées dans leur case), et qu'une map
  **jouée seule disparaît de la case des autres** (et que le clic détourné est
  refusé : « Someone is playing that map alone. »). Puis que le clic de Quick
  Create **ne taille pas le parcours** (le Shop ne doit
  jamais porter une centaine de millisecondes de calcul, c'est le
  « InternalError: interrupted » du double clic : la map est créée et nommée
  dans le clic, les trous arrivent au tick suivant), qu'il **emmène le joueur
  sur le chantier tout de suite** (il est au milieu de la zone, debout sur une
  plaque temporaire, avant que le sol n'existe) — un second clic répond « Your
  map is being built » et ne lance pas une seconde génération —, puis qu'un clic
  taille une map de 256 × 256 de trois trous et démarre la manche au trou 1, où
  le joueur est téléporté pour de bon. **Les maps générées s'accumulent** :
  deux clics font `Course 1` et `Course 2`, la première garde ses trous et son
  seed, et chacune part dans la sauvegarde de son auteur. Puis qu'une map générée porte bien ses **lacs de
  sable sous l'eau** et ses **bunkers au ras de l'herbe** (aucun vide, aucun
  sable isolé) autour du green, que la
  pratique n'écrit aucun bloc, qu'une map construite en marchant **a sa case
  dans Play** et se joue, que **tout joueur construit sa map** (même
  quand un autre est propriétaire du monde) et que celle d'un autre n'apparaît
  ni dans son chantier, ni supprimable par lui, que **Create n'a aucune liste de
  maps** (le chantier est la dernière : un Generate prend la main, un Delete
  rend la précédente, et la fin d'une génération rallume les boutons sans
  rouvrir le Shop), que les réglages se font par la console (`/gr set`)
  et plus dans le Shop, et qu'une zone générée n'écrit **que** dans des
  chunks chargés (le banc d'essai perd les écritures hors chunk, comme le
  moteur : le test exige zéro écriture perdue), qu'une zone sort **nue** (pas
  un arbre avant l'herbe) et que la forêt ne pousse qu'après le trou, en
  contournant les colonnes peintes (aucun tronc sur le bloc d'or, le chemin ou
  le green), qu'une marque déplacée **retire puis replace** les arbres (un
  tronc débité, la forêt qui reste debout), et que chaque `image` du Shop
  est un vrai nom de bloc ou d'item. Trois cas couvrent les **saisies** : chaque
  bouton qui agit sur une map porte sa liste avec l'`initialValue` dedans (et
  aucun article n'a d'`autoSubmit`), deux cas couvrent les **seeds** (le même
  seed + les mêmes positions donnent exactement les mêmes blocs, alors que
  `Math.random` change entre les deux mondes ; un autre seed donne un autre
  terrain ; le bouton *Map seed* n'accepte que des chiffres et refuse le vide ;
  la table exportée porte `seed` et `size`, et le bouton propose le seed
  suivant). Un cas vérifie le **contrôle de complétude** : le banc d'essai
  « perd » les 60 premiers rectangles (`rectsToDrop`), et le test exige qu'il
  ne reste **aucune** colonne sans sol dans toute la zone. D'autres vérifient
  le Shop lui-même : trois catégories (Play, Create, Race — plus de Clubhouse
  ni de Tuning), six items de sabotage cachés hors course, le seed
  en premier bouton, plus de bouton d'info ni de « New map », et le nombre de
  coups tapé au clavier au lieu d'une liste, « Bring my ball » refusé à moins de
  2 blocs du trou (sinon c'est un téléport vers le drapeau), et « Bring my ball » caché sans
  balle, visible en partie, cliquable pour ramener la balle (catégorie
  `classicGame:utilities`, jamais configurée), et que les quatre boutons
  export / reload / recompute / undo ont bien disparu du Shop alors que
  `/gr dump`, `/gr reload`, `/gr autopar` et `/gr undo` fonctionnent encore.
  Un dernier cas suit une course de la génération au nom : pas de bouton
  **Name the map** tant qu'il n'y a pas de trou, un champ texte pour le nom, une
  map qui apparaît dans la liste de **tout le monde** dès le premier trou (et sur
  le départ de laquelle marcher lance la manche de n'importe qui), puis le nom
  écrit et le bouton qui devient *Rename the map* avec le nom courant déjà
  dedans. Un autre vérifie la **peinture** des trois routes d'une map générée :
  aucune case de l'une n'appartient à une autre (les routes ne se croisent pas).
  un clic sur « Mark the tee » marque la map
  choisie dans *sa* liste et pas celle du brouillon (une map disparue donne un
  message, pas une exception), et un clic sans valeur (taille vide, nom vide) ne
  génère rien et désactive les boutons qui demandent une map.
- `tests/pathmode.test.js` (4 cas) : les **treize** modes du parcours — la forme
  et la largeur de `pathCells` (une ligne reste dans sa largeur, slalom, zigzag,
  courbe, S et tourbillon en sortent, « large » est bien plus large), le mode
  **choisi avant de construire** (retenu sans rien redessiner, et c'est lui qui
  trace le premier trou), l'application d'un mode
  qui **efface** l'ancien chemin (ses colonnes redeviennent du rough avec
  l'herbe repoussée dessus) et le refait à l'identique quand on y revient, le
  retracé de **tous** les trous, et une zone neuve qui part en Normal Line.
- `tests/openWorld.test.js` (17 cas) : le monde ouvert, à part. La carte qui se
  construit **sans que le joueur bouge** (le sol est écrit à 200 blocs alors que
  le joueur n'a pas fait un pas, et le panneau compte la carte entière), la
  **même carte quel que soit l'ordre** de construction (deux mondes, deux
  ordres, les mêmes blocs au bloc près), le monde borné
  et ses parcours (1 000 × 1 000, entre 80 et 120 parcours, aucun chevauchement,
  aucun sur le spawn, tout dans le carré, placement identique d'un appel à
  l'autre), la règle de taille (60 blocs plus loin = plus grand, les quatre
  coins sont les plus grands, la moyenne monte par bande), un parcours (plateau
  exactement plat, green puis tablier, sable des bunkers, ni plante ni eau, pas
  d'arbre, raccord sans falaise), la montagne du bord (elle monte, elle est de
  la roche, elle n'est pas franchissable), puis le terrain pur
  (le spawn est **exactement** plat en [20, 10, 20] et le bloc du sol en y = 9,
  le raccord ne fait pas de marche, deux lectures d'une colonne sont identiques,
  le monde n'est pas plat, l'eau ne dépasse jamais son niveau, rien ne pousse
  dans l'eau ni sur la plage ni dans la plaine du spawn, les arbres restent à
  distance du spawn et **aucun bloc d'un arbre ne sort du rectangle demandé**),
  puis le bundle dans le banc d'essai (le joueur est posé pile en [20, 10, 20]
  avant même que le sol existe, il a du sol sous les pieds vingt ticks plus
  tard, le terrain est là dans toutes les directions à 250 ticks, **aucune
  écriture perdue** dans un chunk non chargé, le monde continue de se
  construire à 200 blocs, deux mondes du même seed sont identiques au bloc
  près, le décor refuse d'être creusé et un joueur passé sous le monde revient
  au spawn, le drapeau bâti au centre d'un parcours — trou, mât, fanion — le
  sable du bunker, rien de construit hors du carré), et le **panneau de droite**
  (les nombres du panneau : pourcentage
  qui ne dit 100 qu'à la fin, barre de dix cases, compteurs courts, estimation ;
  puis, dans le bundle : un panneau dès l'arrivée à 0 %, qui progresse sans
  mentir, qui se réécrit souvent mais pas à chaque tick, qui suit le joueur
  jusqu'à 200 blocs et qui s'efface quand il part).
- `tests/world.test.js` (28 cas) : charge **le bundle généré** dans un contexte
  `vm` avec une fausse `api` et une horloge contrôlée, puis vérifie que la balle
  est bien blanche avec son nametag coloré et sa flèche au sol, que la pratique
  **n'écrit aucun bloc**, qu'un trou posé en pratique est bien celui posé
  (`Play → Hole here` : le bloc sous les pieds, la flèche, le compte repart à
  zéro), que la balle s'y rentre (`Practice hole · in N strokes`) sans finir la
  manche et que la balle revient aux pieds du joueur, qu'un second trou se pose
  ailleurs et se retire, joue un trou complet (construction en
  marchant → départ sur la plaque → charge → coup → trou → fin), une frappe sur
  la balle d'un autre joueur, une pénalité d'eau, le spawn aléatoire toujours
  dans l'air, qu'un coup ne téléporte **jamais** le joueur, que la fin de
  parcours pose une flèche HUD vers le trou joué, effacée à la fin et jamais
  tournée vers un autre parcours,
  qu'aucune charge ne démarre sans club ou loin de sa balle (et qu'une charge
  interrompue n'ajoute pas de coup), que chaque club change puissance et arc,
  que les clubs sont distribués **renommés** (`customDisplayName`) et seulement
  pendant une partie (retirés au `/gr stop`), que le vent
  ne pousse qu'en l'air, qu'il s'affiche dans le panneau de droite sans une
  ligne de chat, et que ses particules sont blanches, qu'une zone
  procédurale est posée loin (rough et végétation seulement, sans trou), que
  `Mark the tee` / `Mark the hole` posent le `Block of Gold`, le `Finish Block`,
  l'anneau d'herbe et le green sans déplacer le relief, puis que le trou ajouté
  devient jouable, qu'une balle qui atterrit sur l'herbe **garde 40 % de sa
  vitesse** et qu'une balle arrêtée dans un arbre **retombe sur le sol**, que
  rien ne pousse tout seul (tous les mobs sont refusés sauf
  la balle, un `NPC`), que **publier une map la fait jouer** (manche de
  validation : son par devient le total joué − 1), et qu'aucune erreur interne
  n'est journalisée. C'est le test qui
  attrape les erreurs d'API.
- `tests/gen.test.js` : le plan procédural (même seed → même zone, du rough
  partout avec sa végétation, relief dans les bornes et sans falaise —
  ≤ 1 bloc entre deux colonnes voisines —, rectangles qui couvrent chaque ligne
  avec l'épaisseur, flux complet, disques organiques dans leurs bornes) et le
  chemin (les trois allures sortent, la droite ne dévie pas, l'arc et le S
  bombent, la bande s'arrête avant le green, deux marques trop proches = pas de
  chemin).

Ce qui ne peut **pas** être testé ici : la réaction réelle du moteur à
`setVelocity` sur un mob, la friction réelle, la portée réelle du clic, le rendu
réel du Shop. D'où la console du propriétaire (`/gr set`), décrite dans le
README.

## 11. Limites connues

- **La forêt suit les marques, pas l'inverse** : elle retire ses arbres de la
  nouvelle herbe et replace ceux qui manquent, mais elle ne *repeint* jamais le
  sol. Une zone garde donc l'herbe de ses anciennes marques (l'ancien tablier,
  l'ancien green) : c'est de l'herbe, et les arbres continuent de l'éviter.
- **Mobs par lobby** : une balle par joueur. Un lobby plein peut refuser un
  spawn ; `spawnBall` réessaie 4 fois puis prévient le joueur.
- **Le vent est global et sans relief** : un seul état pour le monde, et la
  hauteur est mesurée depuis la dernière position de repos de la balle, pas
  depuis le sol réel sous elle (lire le sol coûterait un `getBlock` de plus par
  tick et mentirait sur un chunk non chargé).
- **Les particules sont visibles par tous** (`playParticleEffect` sans
  `clientPredictedBy`) : autour d'un joueur en course, tout le monde voit le
  vent qui le traverse, ce qui est le but — c'est un signe commun.
- **Les clubs sont des items Bloxd** : `getHeldItem` répond `{name, amount}` et
  le mapping est un simple nom → club. Ils **n'existent que pendant une partie**
  (`clubs.giveMissing` dans `session.start`, `clubs.removeAll` dans `stop` et
  `finish`) : hors partie, l'inventaire reste celui du constructeur. Si un monde
  les retire, `/gr clubs give` les rend (`giveItem`, `findItem`) ; sans
  `findItem`, l'attribution automatique est désactivée pour ne pas dupliquer.
- **On ne peut pas lire l'inventaire, seulement le compter** : `clubs.js` retient
  donc ce qu'il a *prêté* (`lent`), et `removeAll` ne retire que ça. Un
  `Iron Hammer` que le joueur possédait avant la partie reste chez lui ; un club
  jeté en cours de route est simplement oublié. Après un redémarrage du monde, la
  mémoire des prêts est vide : les clubs d'une partie interrompue restent dans
  l'inventaire jusqu'au prochain `Mark the tee`.
- **Frapper la balle d'un autre joueur** suppose qu'elle soit la plus proche
  dans le rayon de frappe : on ne charge que depuis sa propre balle.
- **Une seule balle possible : blanche.** Tous les joueurs partagent le même
  mob ; l'identité passe par le nametag (`nameTagInfo`) et la flèche au sol
  (`groundArrowPath`), tous deux propres à chaque joueur.
- **`getBlock` sur un chunk non chargé répond `"Unloaded"`** (et non `"Air"`) :
  tout ce qui lit des blocs doit demander le chunk d'abord. C'est fait pour le
  spawn de la balle, le téléport de départ et la génération ; le reste lit le
  terrain autour d'un joueur, donc dans des chunks chargés.
- **Un chunk demandé peut ne jamais arriver** : la génération compte les ticks
  sans écrire et abandonne proprement au bout de 400 (message clair, aucun
  téléport, aucun parcours enregistré).
- **Pas de sauvegarde de partie en cours** : quitter le lobby abandonne la
  partie (la balle est supprimée).
- **Rien ne pousse tout seul** : `onWorldAttemptSpawnMob` refuse (`preventSpawn`)
  tout type de mob qui n'est pas `BALL.mobType` (`NPC`). Un monde de golf ne
  contient ni animaux ni monstres, et une seule sorte d'entité est admise : la
  balle. Le test de bout en bout vérifie les deux côtés — les intrus sont
  refusés, `/gr practice` arrive quand même à spawner la balle.
- **`protectBlocks` protège tout le monde sauf le propriétaire** : la main d'un
  joueur ne casse ni ne pose de bloc, et il ne peut rien jeter par terre. Ce
  réglage ne concerne **pas** la construction : les boutons de Create écrivent
  par l'API du monde, jamais par la main du joueur. N'importe qui construit donc
  sa map, protéger le décor ou non.
- **512 000 caractères** de World Code : le bundle du jeu fait ~207 000, celui
  du monde ouvert ~11 000. Les deux sont vérifiés au build.
