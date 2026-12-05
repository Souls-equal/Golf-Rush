# Golf Rush — un jeu de golf pour Bloxd.io

Course en temps réel : tout le monde part en même temps, chacun a **sa balle**,
et il faut finir **le plus vite possible avec le moins de coups possible**. On
peut frapper la balle d'un adversaire. Le terrain compte : le sable freine, la
glace glisse, le slime renvoie, l'eau coûte un coup.

Une balle est un mob `NPC` sans IA, coiffé d'un bloc de **laine blanche** et
doté d'un corps physique : c'est la seule chose dans Bloxd qui roule, rebondit
et s'arrête toute seule. La balle ne change **jamais** de couleur : les joueurs
se reconnaissent à leur **nametag** (nom, trou, coups, bordure colorée) et à la
**flèche au sol** qui pointe vers leur balle, dans leur couleur.

**Toute la map est générée par le code.** Il n'y a pas un seul bloc écrit à la
main, pas une seule coordonnée de terrain dans `src/config.js` : le bouton
**Quick Create** (l'écran Play) tire un seed et taille un terrain de
**256 × 256** — des collines, des lacs de sable et d'eau, des bunkers autour des
greens, et trois trous reliés par de longues routes qui serpentent. C'est ce qui rend le jeu exportable : le World
Code fait tout, le monde peut être vide. Tout le texte vu en jeu est en anglais.

---

## Installer dans Bloxd

1. Ouvre le **World Code** (`F8` par défaut) dans ton monde.
2. Colle l'intégralité de [`world-code/worldCode.js`](world-code/worldCode.js).
3. Sauvegarde, entre dans le monde et **ouvre le Shop** : tout se joue là.
4. Pour jouer tout de suite : ouvre **Play** et clique **Quick Create**. Une
   map entière se génère à la demande (compte une quinzaine de secondes pour un
   terrain de 256 × 256), puis la manche démarre au départ du trou 1. Pour
   essayer un seul coup sans map : `Play → Practice` — une balle apparaît à côté
   de toi, sur le sol que tu as sous les pieds, et rien n'est construit.

> **Deux mondes, deux fichiers** — ils ne se collent jamais ensemble :
>
> | Fichier | Ce qu'il fait |
> | --- | --- |
> | [`world-code/worldCode.js`](world-code/worldCode.js) | **le jeu de golf** : le Shop, les maps, la balle, les compétitions |
> | [`world-code/openWorld.js`](world-code/openWorld.js) | **le monde ouvert** : une map de 1 000 × 1 000 entourée de montagnes, remplie de parcours de golf de toutes tailles — voir [Le monde ouvert](#le-monde-ouvert--le-complexe-de-golf) |
>
> Le fichier `world-code/worldCode.js` est généré depuis `src/`. Ne l'édite pas
> à la main : `npm run build` l'écrase.

---

## Le Shop : toute l'interface

Plus une commande à taper. Le Shop du monde tient en **trois catégories**, et
chaque case est un **bouton** (aucun prix, rien n'est débité) :

| Catégorie | Boutons |
| --- | --- |
| **Play** | Deux boutons fixes, puis **une case par map**. **Quick Create** (*« Play in a generated map, may take some time to generate. »*, image `Snowdash`) taille un terrain de 256 × 256 — collines, lacs, bunkers, trois trous et leurs routes — y téléporte le joueur et lance la manche ; chaque clic **ajoute** une map (`Course 1`, `Course 2`…), aucune ne remplace l'autre. **Practice** (*« Spawn a ball here, practice with it »*, image `Grass Block`) pose une balle aux pieds du joueur, sans rien construire. Dessous, chaque map a **sa case** : son nom, ses trous, son par, un menu déroulant *« Play alone / Start a competition »*, et le bouton de la case pour valider. Voir [L'écran Play](#lécran-play-une-case-par-map). Les boutons de partie — **Play again**, **Leave the round** — restent en bas |
| **Utilities** *(catégorie par défaut de Bloxd, `classicGame:utilities`)* | **Bring my ball** — la balle revient aux pieds du joueur, pour un coup. **Refusé à moins de 2 blocs du trou** (`bringMinHoleDistance`) : sans ça, marcher jusqu'au drapeau et presser le bouton était un téléport gratuit vers le trou. L'article n'apparaît que si le joueur a vraiment une balle en jeu. La catégorie n'est pas configurée : elle garde son titre et son icône d'origine |
| **Race** · « Start together, sabotage each other, first to the last hole wins. » | Les **six items de sabotage** — **Gust Fan**, **Gopher Grab**, **Ice Cube**, **Fog Horn**, **Tar Bomb**, **Cloud Lift** — avec, dans chaque description, ce qu'il en reste (« 2 left · … »). Ils n'apparaissent **que pendant une course** : hors course, ils n'existent pas. Voir [Courir à plusieurs](#courir-à-plusieurs) |
| **Create** · « You can build your own courses here. » | **Map seed** (le numéro de la map, chiffres seulement, puis `Set`) → **Generate a zone** (taille au choix, puis `Generate` : on est téléporté dans sa zone) → **Mark the tee** (`Block of Gold` + tablier) → **Mark the hole** (`Finish Block` + anneau + green + chemin : les **deux marques posent le trou**) → **Path mode** (une liste de treize formes × largeurs, puis `Apply` : à choisir **avant** de marquer, sinon il refait le parcours des trous déjà posés) → **Name the map** (le nom se tape, puis `Name` : la map le porte et la manche de validation en tire le par ; rappuyé, il devient **Rename the map**) · puis **Delete a map** (efface la dernière : celle qu'on vient de faire) |

Les images des articles sont **uniquement des blocs et des items de Bloxd**
(`White Wool` pour la balle, `Overgrown Grass Block` pour le terrain, `Homing Beacon` pour
jouer, `Compass` pour choisir, `Book` pour publier, `Iron Hoe`/`Iron Hammer` pour
les clubs, `Wrench` pour retirer, `Bedrock` pour supprimer, `Block of Gold` et
`Finish Block` pour les marques, `Stick` pour le seed). Une seule famille
d'images dans tout le Shop — jamais
d'icône Font Awesome, jamais d'icône d'effet — et un test vérifie que chaque nom
existe vraiment dans `BLOCK_NAMES.txt` / `ITEM_NAMES.txt`.

**Chaque bouton porte sa propre saisie, et se valide avec son propre bouton.**
**Create n'a plus de liste de maps du tout** : le chantier est la **dernière map**
du joueur — celle qu'il vient de générer ou de créer — et un nouveau Generate la
remplace aussitôt. Rien à choisir, donc rien à deviner : **Mark the tee**,
**Mark the hole**, **Name the map** et **Delete a map** agissent sur ce seul
terrain. **Name the map** le nomme dans son texte.
**Play**, lui, n'a pas de liste de maps : **chaque map a sa case**, et c'est le
menu déroulant de la case qui dit *comment* on la joue (seul, ou en compétition).
Aucun article n'utilise `autoSubmit` : dérouler une liste ne déclenche jamais
l'action, on choisit **puis** on appuie sur le bouton de l'article
(`buyButtonText` : *Generate*, *Mark*, *Add*, *Name*, *Rename*, *Delete*, *Set*). Un
bouton qui ne peut rien faire est désactivé (`canBuy: false`) ou masqué au lieu
de laisser tourner en rond.

Il n'y a **pas de bouton « Edit a map »** : la map sur laquelle on agit *devient*
la map éditée (`shop.targetMap` → `actions.focusCourse`). Marquer un départ sur
**Sunset Links** suffit à basculer dessus, et une map dont on ne veut plus se
supprime pour être refaite.

**Une map porte un nom, pas un identifiant.** Les listes du Shop et le chat
n'affichent que le nom (`My course`, puis celui que tu tapes en publiant) :
`gen-1`, `links` et compagnie restent internes. Deux maps du même nom sont
numérotées dans leur case (`Sunset Links (2)`) pour qu'on puisse les distinguer :
deux cases identiques, et le joueur ne saurait pas laquelle il clique.

**Le retour d'un bouton s'affiche dans le Shop, pas dans le chat.** Un clic te
répond là où tu l'as fait — `api.sendOverShopInfo`, la même ligne que le message
d'achat d'un article, deux secondes puis elle s'efface. La ligne est **courte et
d'une seule teinte sombre** (`MESSAGES.shop` : vert foncé, rouge foncé pour un
refus), parce qu'on lit par-dessus le fond vert lime du Shop :
`Tee marked.`, `Hole 1 added.`, `Path redrawn · Large Whirl`, `Renamed to
Sunset Links`, ou `✖ Add a hole first.` Rien d'autre — ni décompte de blocs,
ni couleur par mot. Le chat reste pour la partie — un coup, un trou, un score —
et les annonces à tout le monde. Si le Shop est fermé quand le message arrive
(une génération qui se termine après), la ligne repart dans le chat avec les
couleurs du chat, pour ne pas être perdue.

Les boutons qui dépendent du joueur — partie en cours, map en cours d'édition,
balle en jeu — sont réécrits **pour lui** à l'ouverture du Shop : le menu ne
peut pas afficher un état périmé. Les **cases de Play** sont réécrites chez
**tout le monde** quand l'état d'une map change (partie qui démarre ou s'arrête,
compétition ouverte) : une map jouée seule disparaît du Shop des autres
immédiatement, sans qu'ils aient à rouvrir le menu. « Leave the round » et « Play again »
n'apparaissent qu'en partie ; les boutons de construction, eux, sont là pour
**tout le monde** — chacun construit et publie ses maps.

**Quatre gestes de maintenance ne sont plus des boutons** : ils restent au
propriétaire, par la console (aucune aide affichée, aucune commande joueur) :

```
/gr dump      exporter la table des maps (à coller dans src/config.js)
/gr reload    relire les maps et les réglages depuis la base du lobby
/gr autopar   recalculer les pars depuis les distances réelles
/gr undo      retirer le dernier trou de la map éditée
```

> Il reste une **console cachée** pour le propriétaire (réparation en jeu,
> `/gr reload`, `/gr dump`, `/gr status`). Elle n'affiche aucune aide et ne
> répond pas aux joueurs : tout le reste est dans le Shop.

---

## L'écran Play : une case par map

Play n'est pas un menu déroulant de maps : c'est **deux boutons fixes**, puis
**une case par map jouable**, dans l'ordre du lobby.

| Case | Ce qu'elle fait |
| --- | --- |
| **Quick Create** — *« Play in a generated map, may take some time to generate. »* (`Snowdash`) | tire un seed, taille un terrain de 256 × 256, téléporte le joueur et lance la manche (voir [Le parcours généré](#le-parcours-généré-play)) |
| **Practice** — *« Spawn a ball here, practice with it »* (`Grass Block`) | pose une balle aux pieds du joueur, sur le sol qu'il a sous lui : rien n'est construit, aucune manche ne s'ouvre |
| **une map** — son nom, `1 hole · par 3`, un menu déroulant et son bouton | le menu dit **comment** on la joue : *Play alone* (le défaut) ou *Start a competition*. Le bouton de la case valide |

Les deux premières cases ne bougent **jamais** : même titre, même description,
même image, en haut du Shop. C'est ce qui fait de Play un écran plutôt qu'une
liste — on sait toujours où cliquer pour jouer tout de suite, et elles restent
au-dessus même quand une compétition remonte une case.

**Jouer seul.** Le joueur est téléporté au départ de la map et sa manche
commence. Pour **tout le monde**, la case de cette map **disparaît** tant qu'il
y est : elle n'est plus affichée, et un clic détourné répond `Someone is playing
that map alone.` — il y est donc bien seul. Elle revient dès qu'il en sort
(bouton **Leave the round**, trou manqué, manche finie) : le Shop de chaque
joueur est réécrit à ce moment-là.

**Lancer une compétition.** La case **monte** : elle passe sous les deux boutons
fixes et au-dessus de toutes les autres, elle devient `<map> · competition`, et
elle dit à tout le monde qu'une compétition va s'y dérouler
(`A competition will be played here · 2 players · Alice gives the start.`).
L'hôte y est **téléporté tout de suite** (il voit le départ, il attend les
autres) ; les autres **rejoignent** depuis la même case (bouton **Join**, puis
**Leave** pour en sortir). Une compétition est **unique** : en ouvrir une seconde
répond `A competition is being prepared on Sunset Links.` — c'est la case déjà
remontée en haut du Shop qui sert à la rejoindre.

---

## Jouer

| Geste | Effet |
| --- | --- |
| **Tenir un club** | obligatoire pour armer un coup : sans item de club en main, le clic ne charge rien |
| **Être près de sa balle** | obligatoire aussi : on ne charge que debout à `hitRange` (5 blocs) de **sa** balle |
| **Clic gauche maintenu** | charge la puissance (une barre se remplit au milieu de l'écran) |
| **Relâcher** | frappe la balle la plus proche, dans la direction de la caméra, avec le club tenu |
| Viser vers le haut / le bas | change la hauteur de l'arc (vers le bas = putt à plat) |
| Suivre sa flèche au sol | la flèche part de tes pieds, dans ta couleur, et va jusqu'à ta balle |
| Jouer un trou | une flèche d'écran pointe vers le trou à atteindre — la fin de ton parcours, jamais le suivant |

### En pratique, c'est toi qui poses le trou

`Play → Practice` n'a **pas de départ** : la balle naît à tes pieds, et tu joues
d'où tu veux. Il lui manquait une fin. En pratique, le Shop propose donc
**`Hole here`** : le bloc sous tes pieds devient **le trou**
(`Play → Hole here` → `Place`). La flèche le montre, et la balle s'y rentre
comme sur une map. Tu peux le déplacer autant de fois que tu veux
(`Move the hole`), et le retirer (`Remove the hole`) pour revenir à une balle
libre.

```
Play → Practice        une balle à tes pieds, aucun parcours
Play → Hole here       le trou se pose ICI — à 5 mètres comme à 300
Play → Remove the hole on enlève le trou, la balle redevient libre
```

Un trou rentré s'annonce (`Practice hole · in 3 strokes`) et **la balle revient
à tes pieds** : il n'y a pas de départ fixe, donc c'est d'ici que tu repars — le
compte repart de zéro, le trou reste où tu l'as mis. Rien ne s'arrête : la
pratique continue jusqu'à ce que tu la quittes.

**Rien ne pousse tout seul** : le monde refuse tout mob qui n'est pas la balle
(`onWorldAttemptSpawnMob` → `preventSpawn`). Ni vache, ni zombie, ni projectile
naturel — la balle est un `NPC`, c'est le seul type autorisé.

## Courir à plusieurs

Une compétition se lance **depuis la case d'une map** : `Play` → la case de la
map → menu déroulant **Start a competition** → le bouton de la case. Elle
s'annonce dans le chat (« Alice opens a competition · Sunset Links · join it
from the Shop »), et l'hôte est **téléporté au départ**. Les autres entrent par
la **même case**, remontée en haut de leur Shop (bouton **Join**).
**Rien ne part tout seul** : l'hôte donne le départ en recliquant cette case,
devenue **Start**, et **tout le monde part en même temps** sur le même trou
(« Go! »). Le bouton reste **Leave** pour les autres : on sort d'une compétition
qui n'a pas commencé.

**L'hôte est posé sur la plaque de départ**, et cette plaque ne le lance pas :
tant qu'une compétition attend, elle est ignorée pour ceux qui y sont. Sans ça,
l'hôte téléporté sur son propre départ démarrait une manche solo, et la
compétition se fermait au tick suivant en annonçant qu'il était parti.

C'est une course sur le parcours entier : **le premier au dernier trou gagne**.
Chaque arrivée est annoncée avec sa place et son temps
(« Alice finishes 1/2 · 1:24 · 9 strokes »), et la dernière arrivée ferme la
course sur une table.

| Item | Où le prendre | Effet |
| --- | --- | --- |
| **Splash Knockback Potion** | inventaire | item natif de Bloxd : jetée, elle bouscule ce qu'elle touche |
| **Snowdash** | inventaire | item natif de Bloxd : un bond en avant |
| **Gust Fan** | Race | pousse la balle du coureur devant, à l'écart du trou |
| **Gopher Grab** | Race | ramène sa balle de 12 blocs vers son départ |
| **Ice Cube** | Race | cloue sa balle sur place 3 s |
| **Fog Horn** | Race | lui cache sa flèche vers le trou pendant 8 s |
| **Tar Bomb** | Race | sa balle colle au sol 4 s : elle freine à chaque tick |
| **Cloud Lift** | Race | porte **ta** balle 8 blocs vers le trou |

Deux exemplaires de chaque au départ, et **un rendu toutes les 30 s** (jusqu'à
deux) : une course ne s'essouffle pas. On vise **le coureur juste devant soi**
(celui qui suit, quand on mène) : pas de hasard, donc jamais de loterie — c'est
le bon joueur qui trinque. Seul dans la course, un item n'est **pas** consommé.

Les deux items natifs sont donnés au départ avec leur nom et leur description
(comme les clubs) et retirés à la fin de la course.

## Les clubs

Un club est un **item Bloxd tenu en main** : c'est lui qui décide de la
puissance, de l'arc, de la précision du coup — et de combien la balle **roule**
après avoir touché le sol.

| Club | Item à tenir | Comportement | Roulement |
| --- | --- | --- | --- |
| **Putter** | `Iron Hoe` | court, très plat, **aucune dispersion** : la balle roule | **énorme** : 6 s, jusqu'à 45 blocs |
| **Iron** | `Iron Hammer` | l'équilibre : bonne distance, visée serrée | beaucoup : 2,4 s, ~24 blocs |
| **Driver** | `Homing Beacon` | 120 % de puissance, arc large, **5° de dispersion** | beaucoup : 2 s, ~26 blocs |
| **Wedge** | `Wrench` | arc très haut, courte distance, retombe vite | presque rien : 0,8 s, 7 blocs |

```
/gr clubs            ← la liste, l'item et ce que fait chaque club
/gr clubs give       ← reçoit les clubs manquants
/gr clubs rename     ← remplace les items nus déjà possédés
```

**La balle ne s'arrête plus où elle tombe.** À l'atterrissage, le club choisit
la vitesse que la balle garde en continuant (`CLUBS[].rollMs` / `rollMax`) :
le moteur freine, le jeu lui rend la vitesse que le club entretient, tick après
tick, en décélération linéaire — le roulement est donc le même quelle que soit
la friction du serveur. Le putter roule énormément, l'Iron et le Driver
« assez beaucoup », le Wedge pique et s'arrête. Le **sable** (bunker) et la
**glace** coupent le roulement : ils ont leur propre physique.

(Le Clubhouse n'est plus dans le Shop : ces gestes restent au propriétaire, par
la console.)

Les items distribués sont **renommés** : `giveItem(joueur, item, 1, attributes)`
avec `attributes = { customDisplayName: "Putter", customDescription: "…" }`.
Sans ça, l'inventaire affiche « Iron Hoe » et le joueur ne sait pas qu'il tient
un club. `Rename my clubs` retire l'item nu (`removeItemName`) et redonne la
version nommée, pour les inventaires remplis avant cette version.

**Les quatre clubs n'existent que pendant une partie.** Ils arrivent quand une
partie démarre (`session.start`, via `api.findItem` pour ne pas empiler les
doublons) et repartent quand elle s'arrête ou se termine (`session.stop`,
`session.finish` → `clubs.removeAll`). Hors partie on construit, on marche, on
ne frappe pas : l'inventaire reste celui du constructeur, sans houe ni clé qui
traînent.

```
Arriver dans le monde      → aucun club
Ouvrir un trou, pratiquer  → les quatre, nommés (« Clubs: Putter, Iron, … »)
Quitter / finir la course  → les quatre sont rangés
```

Deux règles, vérifiées côté code :

1. **pas de club en main → pas de charge** (message d'aide, au plus une fois
   toutes les 4 s pour ne pas noyer le chat) ;
2. **pas près de sa balle → pas de charge** ; si le joueur s'éloigne pendant la
   charge, le coup est annulé au relâchement et **aucun coup n'est compté**.

Frapper la balle d'un adversaire reste possible, mais seulement depuis sa
propre balle : c'est la balle la plus proche dans le rayon de frappe qui prend
le coup (et le score va à son propriétaire).

## Le vent

Un seul vent pour tout le monde (c'est une course : le même temps pour tous).
Il tourne toutes les 45 s et **pousse la balle en l'air** — d'autant plus qu'elle
est haute : au sol, aucune poussée ; à 16 blocs, la poussée maximale. Un wedge
(arc très haut) est donc bien plus sensible qu'un putter qui roule.

**Il s'affiche dans le panneau de droite** (`api.setClientOption(joueur,
"RightInfoText", …)`), pas dans le chat. Ce panneau a **trois étages** :

```
Golf Rush                     ← le titre, plus gros que tout le reste (22 px, gras)
Sunset Links                  ← la map en cours (ou, hors partie, l'indication grise)
Hole 2/3 · 4 strokes

Wind west · 6.2 b/s           ← le vent, en petit dessous
higher shots drift more
```

Hors manche, la deuxième ligne est une **indication en gris**
(`MESSAGES.colours.dim`) : `Open the shop and start a course.` — le panneau ne
reste jamais vide, et il dit toujours quoi faire. Elle disparaît pendant une
partie, remplacée par la map, le trou et les coups, qui suivent chaque coup et
chaque trou sans qu'on rouvre quoi que ce soit.

Un vent qui tourne toutes les 45 s mettait une ligne au milieu de chaque partie :
le panneau de droite se lit sans rien interrompre, et il reste affiché jusqu'au
changement suivant (`/gr wind off` y écrit « Wind off »). Un joueur qui arrive
reçoit le panneau complet (titre, indication, vent) à son arrivée.

```
/gr wind              ← direction (boussole), vitesse, état
/gr wind gust         ← tourne le vent tout de suite
/gr wind off / on     ← coupe le vent et ses particules, ou les remet
```

La seconde indication **visible** est une volée de **particules blanches** autour
de chaque joueur en course : elles naissent en amont et traversent l'espace du
joueur dans le sens du vent (`playParticleEffect`, texture `drift`). Les réglages
sont dans `WIND` (`src/config.js`) : `minSpeed`/`maxSpeed`, `changeMs`,
`turnDeg`, `gain` (accélération), `fullHeight` et le bloc `particles`.

**Aucun téléport après un coup** : se déplacer vite jusqu'à sa balle fait
partie du jeu (un coup trop long se paie à la course). La flèche au sol reste
braquée sur la balle et `/gr status` donne la distance.

Pendant un trou, une **flèche d'écran** (`setDirectionArrow`) pointe vers le
trou qu'on joue : la fin du parcours en cours. Elle ne propose jamais le
parcours suivant — quand la partie se termine, elle s'en va, et la dernière
ligne annonce seulement le score.

---

## Le parcours généré (`Quick Create`)

Un clic sur **Quick Create** (la première case de Play), et il n'y a rien à
construire, rien à exporter. Le clic
lui-même ne calcule **rien** — il ne taille pas le parcours : une map coûte une
centaine de millisecondes de calcul (plan, trois tracés, tabliers, bunkers), et
un rappel de Shop qui les passait sur place finissait en
`InternalError: interrupted` dès qu'on cliquait deux fois. Il fait deux choses,
et une seule ligne de retour `Course 1 · cutting the ground… stand by, you will
be taken to the tee.` :

- il **crée la map tout de suite** (un seed, une taille, un nom, un
  emplacement) et **y téléporte le joueur** — debout sur une **plaque
  temporaire** au milieu de la zone (`src/game/standby.js`), il voit son terrain
  se tailler autour de lui au lieu d'attendre dans le Shop. La plaque est posée
  à la hauteur du futur sol, avec le bloc du sol : le terrain la recouvre en
  arrivant, il n'en reste rien ;
- il programme le travail au tick suivant : le **sol** commence à sortir de
  terre tout de suite (c'est la génération habituelle, une dizaine de secondes),
  et le **tracé du parcours** se calcule **en morceaux, à côté** — un pas par
  tick (`layoutSteps`), parce qu'un parcours de 256 × 256 coûte de 15 à 150 ms
  selon le seed, trois fois le budget d'un tick du moteur (`World code tick:
  internalError: Interrupted`). L'herbe attend les trous
  (`zones.markPendingLayout`) ; quand tout est là, la manche démarre et le
  téléporte **pour de bon** à son départ — même s'il est tombé entre-temps,
  `standby` le rattrape sur sa plaque.

Un second clic pendant la construction répond `Your map is being built — one
moment.` et ne relance rien : **une seule map se génère à la fois** — la garde
tombe quand la manche démarre. Ensuite :

1. **un seed** (`actions.mapSeed`) et **une taille** : 256 × 256 (`GEN.playSize`) ;
2. **le terrain** : collines, lacs de sable et d'eau (`src/core/gen.js`) ;
3. **les trous** (`layoutForPlan`) : trois départs sur un anneau à 84 % de la
   demi-taille, les greens à 74 % du rayon de l'anneau — les deux près du bord.
   Chaque trou garde **son tiers de la carte**, en laissant un vide de chaque
   côté de sa frontière : les trois parcours sont **opposés**, chacun sur son
   côté, et le milieu du terrain reste libre. Chaque trou a de la place :
   tablier de départ de **10 blocs** de rayon, anneau de **20** autour du trou,
   green de **11**. Un point noyé est ramené sur la terre ferme (`drySpot`,
   recherche en couronnes) ; et si un lac barre un secteur, le parcours
   **tourne** (les trois trous ensemble, donc les secteurs restent disjoints)
   jusqu'à ce que les trois tracés passent à sec ;
4. **les routes** (`sectorRoute`) : chaque route est une **spirale dans son
   propre secteur** du disque — elle tourne de 120° autour du green, du départ
   vers le trou, en ondulant. Les secteurs sont **disjoints** et une route ne
   revient jamais en arrière : deux routes d'une même map **ne peuvent pas se
   croiser**, pas même se toucher (63 à 75 blocs entre deux axes à 256 × 256,
   pour des bandes de 9). Le tracé n'est **pas** enregistré : il vient du plan
   (seed + positions des trois trous) et de son **secteur**, et la peinture le
   retrouve au bloc près — c'est elle qui peignait autre chose autrefois, et
   faisait se croiser les chemins d'une map dont le plan, lui, était propre.
   **Aucune route ne touche l'eau — jamais**, et c'est garanti deux fois. Pendant
   le tracé, un point qui tombe dans la marge d'un lac corrige son **rayon** — il
   rentre vers le centre ou sort un peu, jamais son cap —, donc il **fait le tour
   du lac** dans son secteur. Mais ce séchage-là s'arrête aux bords du couloir
   (l'écart s'éteint près des marques, pour ne pas rejoindre la route voisine) :
   un lac posé pile sur ces bords y laissait encore passer un point. Alors le
   **dernier mot est au lac** — un point encore mouillé s'écarte du rivage en
   s'éloissant *ou* en se rapprochant du centre, autant de blocs qu'il faut, sans
   limite de couloir ; c'est au plan de vérifier ensuite qu'il ne frôle pas la
   route d'un autre trou (`routeFits`). Et si aucune des 72 rotations de l'anneau
   ne donne trois tracés secs, c'est la plus sèche qui part — mais elle non plus
   ne touche pas l'eau. Mesure : sur 300 seeds, l'axe d'une route reste à **9
   blocs** au moins du rivage (la marge de la bande peinte), et **aucune colonne
   peinte n'est sur l'eau** ;
5. **les bunkers** (`marks.bunkerOperations`) : **un ou deux disques de sable**
   autour de chaque green, de **14 à 20 blocs de diamètre**, à 18 blocs du trou —
   jamais dans l'eau (le code essaie les angles jusqu'à un coin sec ; un disque
   qui touche la plage est **refusé** — la berge descend de deux blocs sous le
   sable, le bunker pendrait au-dessus du vide —, quitte à ce que ce trou n'ait
   pas de bunker de ce côté). Le sable
   est posé **au ras de l'herbe**, à la hauteur lue dans le plan : pas un bloc de
   vide, pas une poche d'air, pas un sable isolé. La hauteur ne se relit jamais
   sur place — sinon la case creusée avant abaissait la surface de sa voisine, et
   le bord se creusait de deux blocs (le trou qu'on voyait entre le sable et
   l'herbe) ;
6. **la manche** démarre au trou 1, et le joueur reçoit une seule ligne :
   `Hole 1/3 · par 8 · 133 blocks · Course 1`.

Le **par** vient de la longueur de la route (`parForLength`), pas de la ligne
droite — et il est **doublé** : un trou de ces maps ne se joue pas en deux
coups de référence (il faut contourner, viser entre deux collines, sortir d'un
bunker), et un « par 4 » se terminait en huit coups. Le par va donc de 6 à 14,
et un écart au par veut dire quelque chose. Le rough est de l'herbe **sur toutes les faces** (`Overgrown Grass
Block`) avec ses touffes (`Grass`) : pas un bloc de terre apparent, même dans
les pentes. Le fairway est **le même bloc**, tondu — c'est la tonte qui se voit,
et elle seule ; le green est de l'herbe de jungle. Les bosquets de maple évitent
l'eau et les plages, et ne poussent jamais sur une colonne tondue
(`marks.mowedColumns` : le rough et le fairway étant le même bloc, c'est une
liste de colonnes — pas une couleur — qui dit où le parcours passe).

![Une map générée, vue de dessus](docs/generated-map-preview.png)

*Le seed 1, vu du ciel : trois trous **opposés**, chacun sur son côté de la
carte, leurs routes tondues (une couleur par trou, pour les distinguer ici), leurs
greens, les bunkers de sable, et le milieu du terrain laissé libre. Image rendue
depuis `src/core/gen.js` — elle n'est pas peinte à la main, comme le terrain.*

**Les maps générées s'ajoutent, elles ne se remplacent pas.** Chacune est nommée
`Course 1`, `Course 2`… — le plus grand numéro déjà pris dans le lobby, plus un,
donc 1 sur un serveur neuf — et reste dans le lobby comme une map bâtie à la
main : elle a **sa case dans Play**, se rejoue à volonté, et
part avec son auteur dans sa sauvegarde personnelle (`store.saveOwnMaps`), donc
elle revient avec lui sur un autre serveur. **Aucun maximum** : chaque clic pose
une map de plus, et leurs blocs restent où ils sont, à 100 000 blocs des autres.

Cette liste qui grossit ne tient pas dans une seule écriture de base : Bloxd
refuse un argument trop long (`InternalError: Argument too large` — une erreur
qui ne se rattrape **pas**, qui coupe le tick du clic). Elle est donc rangée
**en morceaux** : jamais plus de 800 caractères par appel, les morceaux dans des
clés numérotées (`clé#1`, `clé#2`…) et un en-tête `chunks:<n>` dans la clé
d'origine (`src/game/store.js`). Une valeur courte garde son JSON tel quel — les
bases déjà remplies se relisent sans rien changer.

---

## Zones procédurales (`Play`, et `Create → Generate a zone`)

**Quick Create** est un cas particulier de la même machine : un seed, une taille de
**256 × 256** (`GEN.playSize`), une génération, trois trous et leurs routes, et
la manche démarre. `Create → Generate a zone` fait la même chose **sans trous** :
une zone nue, que le joueur marque lui-même.

Le bouton construit une zone **très loin** de toutes les autres (X et Z dans
±100 000) : deux zones ne peuvent pas se superposer. La liste déroulante de
Create choisit la taille (`GEN.size`, 128 par défaut, 48 → 256) ; la zone ne se
génère qu'en appuyant sur **Generate**.

**Tout vient du seed.** Une map, c'est un **seed**, une **taille**, et les deux
positions que le joueur marque (départ, trou). Rien n'est tiré au sort :

- `spotForSeed(seed)` place la zone : X et Z dans ±100 000, Y entre 1 000 et
  100 000 (`GEN.range`). Le même seed tombe **toujours** au même endroit ;
- le relief est du bruit (`hash2D` + `smoothNoise`) semé par ce seed : mêmes
  collines, colonne pour colonne ;
- les tabliers, l'anneau du green et le tracé du chemin sont semés par
  `mixSeeds(seed de la map, positions marquées)` : les mêmes marques aux mêmes
  endroits redonnent exactement les mêmes blocs, et un autre trou donne un
  autre tracé.

Le seed s'écrit avec `Create → Map seed` (un nombre, ou un mot : « golf » donne
toujours le même nombre) ; il est enregistré dans la map (`course.seed`) et
sort avec `/gr dump`, donc une zone se rejoue à l'identique à partir de
`seed + size + holes`. Aucun `Math.random` dans `src/core/gen.js`,
`src/game/generator.js`, `src/game/paint.js` ni `src/game/actions.js` — un test
le vérifie (`tests/gen.test.js`).

**Au départ, une zone n'est rien d'autre que des collines de rough** :

- **Des collines** : `GEN.hills.waves` collines en travers de la zone, 0 →
  `GEN.hills.amplitude` blocs. L'amplitude suit la taille du terrain
  (`reliefShape`) : 4 blocs sur une zone de 128, **8 sur celle de 256** — deux
  fois plus hautes et deux fois plus larges, donc la même pente douce. Deux
  cases voisines ne diffèrent jamais de plus d'un bloc : c'est un terrain qu'on
  marche, pas une falaise.
- **Parfois un lac** (`GEN.lakes`, une zone sur deux) : la surface de l'eau est
  posée un bloc **sous le point le plus bas du rivage** — elle ne peut pas
  déborder —, le lit descend de `depth` blocs, et **tout ce qui est sous l'eau
  est du sable** (`Sand` sur toute la colonne immergée, pas seulement la
  dernière couche). Une plage de deux blocs fait le tour du lac : une marche
  d'un bloc au bord, jamais une falaise. Le sol, lui, **descend jusqu'au lit**
  sous la rive (`lakeFloorNear`) : à l'endroit où la berge rencontre une pente
  qui monte, la colonne se remplit entre le lit et la falaise voisine au lieu de
  s'arrêter à la hauteur de la berge — sans ça, il restait **quelques blocs
  d'air** entre le bord du lac et la pente, une fissure qui suivait tout le
  rivage (jusqu'à 148 colonnes sur une seule map). Les lacs sont pour la **map de Play**
  (256 × 256) : sous cette taille, l'anneau des départs est trop mince pour
  qu'un tracé fasse le tour de l'eau sans sortir de son secteur — une zone de
  test (48/64/96) comme une zone de création (128/192) reste donc **sèche**. Et
  jamais de lac sur le point d'arrivée du joueur.
- **Du rough partout** : de l'herbe sur toutes les faces (`Overgrown Grass Block`), avec sa
  végétation (`Grass`) sur toutes les cases +1, sur `GEN.thick` couches (2). Ni
  couloir, ni green : la forme du parcours vient après, et le fairway est la
  même herbe **tondue** — donc sans les touffes.
- **Le rough et le fairway freinent à l'atterrissage** : la balle qui touche
  l'herbe **perd sa puissance divisée par 2.5** — elle garde 40 % de sa vitesse
  horizontale, une fois, au contact. Elle ne dévale donc plus les collines
  pendant trente blocs ; une balle qui *roule* ensuite n'est plus freinée — et
  c'est là que le **roulement du club** prend le relais (voir [Les
  clubs](#les-clubs)). Le green et le sable ne changent rien à ça ; le sable
  arrête le roulement, lui.
- **Construction par petits paquets** : les blocs sont posés par `setBlockRect`,
  1 500 blocs par tick au maximum (`GEN.budget`) — le serveur ne fige pas. Une
  zone de 256 × 256 fait ~200 000 blocs : une dizaine de secondes.
- **Le sol est vérifié avant ton arrivée** : une fois la zone posée, la
  génération **relit ses colonnes** — une sur quatre d'abord, puis **toutes** —
  et repose immédiatement toute colonne vide, avec ses huit voisines. Une zone
  n'est jamais laissée trouée, et le joueur reçoit une ligne :
  `Zone ready · Procedural Zone 1 · mark the tee, then the hole.`
  `GEN.budget.verifyPerTick` (1 500) règle le nombre de colonnes relues par
  tick. Un lac est vérifié comme le reste : le sable du lit **et** l'eau
  au-dessus.
- **Pas un arbre à ce moment-là** : la forêt se plante après, quand ton herbe
  est posée (voir plus bas).
- **Le joueur est téléporté au milieu de la zone à la fin**, pas pendant : il
  n'y a pas de sol avant.
- **Les chunks sont chargés avant d'être écrits** : une zone à 60 000 blocs du
  joueur est dans des chunks que le moteur ne garde pas en mémoire. La
  génération demande donc chaque chunk (`api.getBlock` dans le chunk), attend
  qu'il soit là (`isBlockInLoadedChunk`), et ne pose un rectangle que dans un
  chunk chargé — sinon l'écriture serait perdue **sans erreur**. Voir
  `src/game/chunks.js`.

La zone sort de terre **sans trou** : c'est le joueur qui décide où elle
commence et où elle finit, en marchant. Elle porte un nom provisoire
(**Procedural Zone 1**, **2**, …) que `Name the map` remplace par celui que
le joueur tape.

### Les arbres

La zone sort nue ; la forêt pousse **à la toute fin**, quand tu as posé ton
herbe. `Mark the hole` peint le dernier tablier, le chemin et le green, et son
dernier bloc déclenche la plantation (`src/game/forest.js`).

Et **chaque nouvelle marque rafraîchit la forêt**, dans cet ordre :

```
1. retirer   les arbres dont le tronc se retrouve dans l'herbe fraîche sont
             débités (seuls les blocs de leur essence, ton herbe ne craint rien)
2. replacer  les arbres prévus qui manquent repoussent
```

**Une balle qui s'arrête dans un arbre en ressort** : tronc ou feuilles, ou
posée sur une cime — elle est reposée sur le sol libre le plus proche (un
message : `Ball dropped out of the tree.`). Personne ne peut jouer un coup
depuis l'intérieur d'une cime, et la balle y resterait coincée jusqu'à la fin du
trou.

`Mark the tee` ne fait que la première étape (l'herbe n'est pas finie) ;
`Mark the hole` fait les deux. Une zone se construit donc trou après trou sans
jamais laisser un tronc dans un green : déplace un départ ou un trou, et la
forêt se réorganise autour.

**Très peu d'arbres, et par bosquets** : un vrai parcours de golf n'est pas
une forêt. Une grille de `GEN.trees.groveGap` (50) blocs ; une case sur vingt
reste vide (`GEN.trees.groveChance`, 0.95) ; dans chaque case retenue, un centre
tiré par le seed et **quatre ou cinq arbres serrés** dans un disque de
`GEN.trees.groveRadius` (6) blocs, à `GEN.trees.minGap` (3) blocs les uns des
autres. Un terrain de 256 × 256 en porte une centaine — soit **~4 arbres par
50 × 50 blocs** — là où une grille serrée en poserait deux mille.

```
tronc        1 → 3 blocs au-dessus du sol          Maple Log
houppier     5 × 5 sur DEUX couches, centré         Maple Leaves
             3 × 3 sur une couche
sommet       la croix   010
                        111
                        010
```

**Une seule essence : le maple.** Comme tout le reste, c'est
**déterministe** : le même seed replante exactement le même bosquet au même
endroit. `GEN.trees.clearing` (4) garde un rond vide au milieu de la zone, là où
tu arrives.

Trois détails qui comptent :

- **les feuilles se plantent avant les troncs** (`GEN.budget.treesPerTick`, 20
  arbres par tick). Les houppiers se recouvrant, un tronc planté en même temps
  que sa couronne finirait sous celle du voisin ;
- **les quatre coins du houppier sont demandés au moteur avant d'écrire** : 5
  blocs de large, ça chevauche deux chunks en X comme en Z, et une écriture dans
  un chunk non chargé serait perdue sans erreur ;
- **on ne retraite que le changement** : le générateur retient quels arbres sont
  debout (par zone), donc une nouvelle marque déplace quelques arbres, jamais
  les 37 000 blocs de la forêt.

Rien n'est annoncé pour les arbres : c'est du décor, et une ligne de plus
noyait le retour du bouton. Le journal (`api.log`) garde la trace de chaque
passe (`forest: N planted, M cleared`) pour le diagnostic.

### Tes maps te suivent

Une map n'est pas ses blocs : c'est un **seed**, une **taille** et des **trous**.
C'est pour ça qu'elle voyage.

- **À chaque changement** — un trou ajouté, un nom publié, une map supprimée — la
  map est écrite deux fois : dans la base du lobby (tout le monde la voit tout de
  suite) et dans **ta base de joueur** (`golfrush.maps.v1`). Cette seconde copie
  te suit d'un serveur à l'autre.
- **Quand tu arrives** sur un serveur, tes maps y reviennent : elles sont de
  nouveau dans **Play** pour tout le monde, avec leurs noms et leurs trous.
- **Quand quelqu'un les joue**, si le monde n'a pas leur terrain (serveur
  redémarré, autre serveur), la map se **reconstruit depuis son seed** : le sol,
  puis l'herbe de chaque trou (tablier, chemin, anneau, green, marques), puis la
  forêt. Une dizaine de secondes la première fois, et une seule fois par monde —
  ensuite la partie démarre tout de suite.

Le chat te le dit : `Your maps are back: Sunset Links · everyone can play them`.
Le terrain revient au bloc près ; les arbres, eux, peuvent différer de quelques
unités (ceux qui poussent autour de l'herbe), sans importance.

### Le départ et la fin, marqués en marchant

```
Create → Mark the tee      ← là où on se tient : un Block of Gold sous les pieds,
                             et un tablier d'herbe normale de forme organique autour
Create → Mark the hole     ← là où on se tient : un Finish Block, un grand anneau
                             d'herbe normale (r13), puis un green d'herbe de jungle (r6)
                             → les deux marques = le trou est gardé, la map devient jouable
```

**Les deux cercles sont reliés par un chemin tracé à partir du seed** : ligne
droite, arc qui bombe d'un côté, ou S qui serpente — la forme dépend uniquement
du seed de la map et des deux positions choisies, donc deux trous ne se
ressemblent jamais (et le même trou se retrace à l'identique). C'est une
bande d'herbe normale de `2 × pathHalfWidth + 1` blocs de large (9 par défaut)
qui part du tablier du départ et s'arrête juste avant le green, pour rejoindre
l'anneau sans le recouvrir. Le tracé se fait au moment où la deuxième marque
tombe (départ puis trou, ou trou puis départ — le même résultat dans les deux
sens) et le style s'annonce en clair : « straight path », « curved path » ou
« S-shaped path ».

**Le relief ne bouge jamais** : marquer un départ ou un trou lit le bloc de
surface de chaque colonne et l'**échange** — rien n'est ajouté, rien n'est
creusé, rien n'est rehaussé (`src/game/paint.js`). Les disques sont organiques
(rayon modulé par deux cosinus, semé par la position) et se peignent par paquets
de 200 colonnes par tick (`GEN.budget.paintPerTick`), toujours dans des chunks
chargés. Le
`Block of Gold` et le `Finish Block` sont posés **en dernier**, après les
tabliers, sinon ils seraient recouverts — et **reposés** après la peinture du
chemin : la bande naît sur le départ, donc elle aurait repeint la colonne du
bloc d'or en herbe de chemin. Pour la même raison, la colonne exacte du départ
est retirée des cases du chemin (le tablier d'herbe autour, lui, peut être
recouvert : c'est de l'herbe sur de l'herbe).

Tout est réglable dans `GEN.pads` (rayons, `wobble`, `pathHalfWidth`) et
`GEN.blocks` (`rough`, `vegetation`, `fairway`, `green`, `sand`, `water`, `tee`,
`finish`).

Bouton ouvert à **tous les joueurs** (il écrit des milliers de blocs), une seule
génération à la fois : le second joueur est prévenu que la première n'est pas
finie. Le plan est calculé par `src/core/gen.js` (pur, testé),
posé par `src/game/generator.js`, et les marques par `src/game/paint.js`.

---

## Construire un parcours

> **Plus besoin de construire pour jouer** : `Play` génère tout (voir
> [Le parcours généré](#le-parcours-généré-play)). Ce qui suit sert à tailler
> une map à la main, avec les boutons de Create.

Une map est une liste de trous ; un trou est **deux blocs et un par** :

| Champ | Sens |
| --- | --- |
| `tee` | le bloc **sur lequel le joueur se tient** au départ (comme les pads Concrete de Dungeon Break) |
| `hole` | le bloc du trou : la case où la balle doit s'arrêter |
| `par` | nombre de coups attendu |

### En marchant, avec les boutons de Create (recommandé)

```
Create → Map seed 42              ← le numéro de la map (chiffres seulement)
Create → Generate a zone, 48      ← crée la map ET t'y téléporte
(se placer sur le bloc de départ)
Create → Mark the tee             ← Block of Gold + tablier d'herbe
(se placer sur le bloc du trou)
Create → Mark the hole            ← Finish Block + anneau d'herbe + green
                                  → le trou est posé (par provisoire 3)
Create → Name the map,
         « Sunset Links »         ← le nom se tape (la map se jouait déjà)
                                  → la partie démarre : ton par = tes coups − 1
```

Pas de bouton « New map » : générer une zone **crée** la map et y téléporte le
joueur.

### Le mode du parcours : la forme et la largeur

**Le mode se choisit AVANT de construire** : *Create → Path mode*, une liste de
**treize modes**, puis `Apply`. Il est retenu dans la map (« Path mode · Large
Zigzag ») et c'est lui qui trace le premier trou — et tous les suivants. Appliqué
sur une map qui a déjà des trous, il les **refait tous d'un coup**.

Six formes, deux largeurs pour la plupart :

| Forme | Tracé |
| --- | --- |
| **Line** | tout droit du départ au green |
| **Curve** | un arc qui bombe d'un côté |
| **S** | une sinusoïde douce |
| **Slalom** | trois virages alternés |
| **Zigzag** | cinq diagonales, angles francs |
| **Whirl** | un tour complet, la boucle au milieu du trou |

| Largeur | Bande |
| --- | --- |
| **Narrow** | 5 blocs |
| **Normal** | 9 blocs |
| **Large** | 17 blocs |

Soit `Narrow Line`, `Normal Line`, `Large Line`, `Normal/Large Curve`,
`Normal/Large S`, `Normal/Large Slalom`, `Normal/Large Zigzag` et
`Normal/Large Whirl`.

Appliquer un mode **efface l'ancien tracé** avant de dessiner le nouveau : les
colonnes de l'ancien chemin redeviennent du rough, l'herbe repousse dessus,
puis le nouveau tracé part du départ, passe par les mêmes tabliers, le même
anneau et le même green. Rien ne se superpose, et les arbres suivent (ceux du
nouveau chemin s'en vont, ceux de l'ancien reviennent). Une zone neuve part en
**Normal Line** ; une map d'une version précédente garde son tracé tiré du seed
tant qu'aucun mode ne lui est appliqué. Le mode est enregistré avec la map : il
survit à la sauvegarde, au rechargement et à la reconstruction du terrain.

**Tout le monde construit.** Chaque joueur génère sa zone, la marque, la nomme :
aucun bouton de Create n'est réservé au propriétaire du monde.

**Un seul chantier à la fois, et c'est le dernier.** Generate crée la map *et*
la met en chantier : les boutons suivants (tee, trou, Path mode, Name, Delete)
tombent dessus sans rien choisir — il n'y a plus de liste de maps dans Create.
Générer une autre zone change de chantier toute seule. Ce que le nom partage,
c'est le droit de *jouer* une map, pas celui de la modifier : celles des autres
joueurs ne se marquent ni ne se suppriment, et elles n'entrent jamais dans le
chantier d'un autre.

Deux joueurs qui génèrent en même temps ne tombent jamais sur le même terrain :
le bouton **Map seed** propose le premier seed libre, recalculé à chaque fois,
sauf si le joueur tape le sien.

**Une map se joue dès qu'elle a un trou — par tout le monde.** Il n'y a rien à
« publier » : le premier trou posé, et la map a sa **case dans Play**
pour tous les joueurs du monde, et marcher sur son départ lance la manche. Son
auteur peut donc essayer son parcours, mais les autres aussi, tout de suite :
c'est le meilleur test, et c'est ce qu'on veut d'une map qu'on vient de faire.
Une map **sans** trou ne se joue pas (elle n'a ni départ ni fin) : elle
n'apparaît nulle part.

**Valider, c'est jouer — et le par vient du jeu.** `Name the map` apparaît dès
que la map a un trou : il demande un nom au clavier, l'écrit et **lance la partie
dessus** — le joueur part de son départ et joue sa manche de validation. À la
fin, le par de la map est le **total joué moins un coup** (un seul trou : 4 coups
joués → par 3 ; plusieurs trous : la somme des pars vaut le total − 1, répartie
au prorata des coups). Rien à chiffrer à la main — c'est pour ça que le bouton
**Add the hole** et sa saisie de coups ont disparu. Le nom s'annonce en une
ligne, et le geste se répète pour **renommer** — le bouton devient alors *Rename
the map*. Un trou ajouté après le nommage garde le par provisoire (3) : la manche
de validation n'a lieu qu'une fois, au premier nom.

Répète pour chaque trou, puis `/gr dump` (console du propriétaire) affiche la
table prête à coller dans [`src/config.js`](src/config.js) (une map pas encore
nommée y garde `published: false`, ce qui ne l'empêche pas de se jouer : c'est
l'étiquette du bouton). Les maps sont aussi sauvegardées dans la base du lobby :
elles survivent à un redémarrage même sans rebuild.

Chaque lobby note **où il a posé chaque map** (`spot`, dans sa base) : c'est ce
qui lui permet de retrouver ses collines après un redémarrage sans les refaire, et
de recevoir une map qu'il n'a jamais construite en lui donnant un emplacement à
lui — tiré des données de la map, au large des zones déjà posées, les trous
suivant du même décalage. Il garde ainsi les maps de tous les joueurs qui passent,
jusqu'à `maxLobbyMaps` (32) : au-delà, il oublie les plus anciennes.

Le **premier trou** d'une map sert de plaque de départ : monter sur son bloc
lance la partie, sans commande (comme les pads de difficulté de Dungeon Break).
Le parcours démarre alors tout seul pour le joueur qui passe dessus.

### Où apparaît la balle

Au départ de chaque trou, le joueur est téléporté au-dessus du bloc `tee`, puis
la balle est posée **au hasard dans un cercle** autour de ce point
(`ballSpawnRadius`, 3 blocs par défaut). Si la case tirée n'est pas de l'air —
un mur, une marche, un buisson — le code **monte de 1 en Y** jusqu'à trouver de
l'air (40 blocs au maximum, puis repli au centre du départ). La flèche au sol
indique où elle est.

### Recaculer les pars

Une map **construite en jeu** n'a pas besoin de ça : son par vient de la manche
de validation jouée à la publication. Pour celles de `config.js` et les maps
d'avant, `/gr autopar` (console du propriétaire) recalcule chaque par à partir de la distance réelle
`tee → hole` et de la portée d'un coup plein (`shotEstimate`, 90 blocs) :

```
par = 2 + ceil(distance / shotEstimate), borné 3 → 7
```

Les pars d'un parcours généré viennent de la **longueur de la route**, pas de la
ligne droite : `2 + longueur / shotEstimate` (90 blocs, la portée d'un coup
plein), borné 3 → 7, **puis doublé** (`parForLength`) — donc 6 → 14. Une route
qui serpente fait 1,3 à 1,8 fois la distance directe : un trou de 133 blocs joue
**par 8 ou 10**. Un trou de ces maps ne se joue pas en deux coups de référence
(contourner un lac, viser entre deux collines, sortir d'un bunker), et un
« par 4 » se terminait en huit coups : le par affiché suit le jeu réel.

Les maps **bâties à la main** gardent leur par (`Mark the tee` / `Mark the
hole`, puis la manche de validation, et `/gr autopar` pour recalculer depuis
les distances réelles).

### À la main

`COURSES` est **vide, et le reste** : aucune coordonnée de terrain n'est écrite
dans `src/config.js`. Une map se génère (`Play`), et le bouton Create sert à en
tailler une soi-même (une zone nue, puis on marque départ et trou en marchant).

Le trou est détecté dans un rayon de `captureRadius` (1.8 bloc par défaut)
autour du **centre** du bloc marqué, et seulement si la balle arrive à moins de
`captureSpeed` (3.5 blocs/s) : une balle trop rapide passe par-dessus. C'est ce
qui rend un putt dosé plus fort qu'un putt frappé.

---

## Le terrain

Le bloc sous la balle est lu à chaque tick et change son comportement :

| Bloc | Effet |
| --- | --- |
| `Grass`, `Dirt`, `Stone`, `Concrete…` | normal |
| `Sand`, `Red Sand` | bunker : freinage supplémentaire (`sandDrag`) |
| `Gravel`, `Snow` | léger freinage |
| `Ice`, `Packed Ice`, `Blue Ice` | la vitesse se conserve (`iceGlide`) |
| `Slime Block` | impulsion verticale (`bounceImpulse`) |
| `Water`, `Lava` | pénalité : +1 coup, balle ramenée au dernier point sûr |

Un bloc inconnu se comporte comme du gazon : une map exotique ne casse jamais.
La table est dans `TERRAIN` (`src/config.js`).

---

## Régler le jeu sans rebuild

Les constantes physiques sont des **points de départ**, pas des vérités : la
façon dont un mob réagit à une impulsion dépend du moteur. D'où la boucle de
réglage en jeu :

```
Play → Practice                      ← une balle à côté de toi, rien n'est construit
/gr set maxSpeed 38                  ← frappe plus fort
/gr set chargeMs 1000                ← charge plus lente
/gr set baseLoft 0.35                ← arc plus haut
/gr settings                         ← « Now … · default … » pour chaque clé
```

La catégorie **Tuning** n'est plus dans le Shop : les réglages se font par la
console du propriétaire (`/gr set`, `/gr settings`, `/gr defaults`, `/gr reset`),
et sont écrits dans la base du lobby à chaque changement.

| Clé | Rôle | Défaut |
| --- | --- | --- |
| `chargeMs` | durée de maintien pour 100 % | 850 |
| `minPower` | puissance d'un clic sec | 0.12 |
| `maxSpeed` | vitesse (blocs/s) à 100 % | 55 |
| `baseLoft` | sinus de l'angle à l'horizontale | 0.30 |
| `aimLoft` | influence de la visée verticale | 0.55 |
| `hitRange` | portée du coup | 5 |
| `restSpeed` / `restTicks` | seuil et durée d'arrêt | 0.6 / 8 |
| `captureRadius` / `captureSpeed` | taille du trou / vitesse d'entrée | 1.8 / 3.5 |
| `fallDepth` | chute = balle perdue | 25 |
| `ballSpawnRadius` | rayon du cercle où apparaît la balle | 3 |
| `shotEstimate` | portée d'un coup plein, pour les pars | 90 |
| `sandDrag` / `iceGlide` / `bounceImpulse` | matériaux | 0.93 / 0.997 / 7 |
| `penalty` | coups par pénalité | 1 |
| `maxLobbyMaps` | maps attrapées qu'un lobby garde en mémoire | 32 |
| `bringMinHoleDistance` | distance minimale au trou pour « Bring my ball » | 2 |
| `protectBlocks` | protège le parcours des joueurs | true |

Les réglages sont stockés dans la base du lobby (`Create → Reload from the
database` les relit). Ils reviennent aux valeurs de `src/config.js` par
`/gr reset` (console du propriétaire).

---

## Le monde ouvert : le complexe de golf

Un **second World Code**, à part, pour un **autre** monde :
[`world-code/openWorld.js`](world-code/openWorld.js). Colle-le dans un monde
vide, et il n'y a rien d'autre à faire : les joueurs arrivent au milieu d'une
grande map de **1 000 × 1 000 blocs** remplie de **parcours de golf**, et se
baladent de trou en trou.

```
la taille      1 000 × 1 000 = 1 million de colonnes, entourées de montagnes
les parcours   ~96 greens de toutes tailles : Ø 30 au milieu, Ø 100 au bord,
               144 aux quatre coins — plus on s'éloigne du milieu, plus c'est grand
le trou        un `Finish Block`, un mât, un fanion rouge, et des bunkers de sable
le spawn       [20, 10, 20], sur une plaine plate de 18 blocs, sans un parcours
les départs    AUCUN : on pose sa balle de practice où on veut et on joue vers le green
le bord        une montagne de 54 blocs sur les 30 derniers blocs : infranchissable
```

**Un parcours, c'est quoi ?** Un plateau parfaitement plat, tondu
(`Overgrown Grass Block`), avec au centre un **green** plus vert
(`Overgrown Jungle Grass Block`), au milieu du green le **trou**
(`Finish Block`) surmonté d'un **mât** et d'un **fanion rouge**, et autour du
green deux ou trois **bunkers** de sable. Rien n'y pousse, il n'y plonge jamais
d'eau : un parcours se reconnaît de loin, et il est toujours jouable. Le green
fait 42 % du parcours : 12 blocs de diamètre sur un petit, 60 sur un parcours
de coin.

**Comment ils sont placés.** Quatre anneaux, du milieu vers le bord, plus les
quatre coins posés en premier. Un parcours n'est gardé que s'il ne touche
personne (`gap` blocs d'herbe entre deux), s'il tient entièrement dans le monde
et s'il ne mord pas sur la plaine du spawn. Le résultat : ~96 parcours, 36 % de
la surface, et une promenade continue d'un green à l'autre.

**Il n'y a pas de départ.** On ne joue pas un parcours du tee au trou : on pose
sa balle là où on est (la balle de practice du jeu), on regarde le drapeau, et
on joue. Le `par` n'existe pas, il n'y a rien à valider : juste des greens, des
drapeaux et de l'herbe.

### Le monde n'est pas construit d'avance : il est CALCULÉ

Une colonne ne dépend que de ses coordonnées et du seed (`OPEN.seed`,
`src/openworld/config.js`) : deux joueurs voient exactement le même monde,
aujourd'hui comme demain, et rien n'est stocké nulle part. Il sort **par chunks
de 32 × 32 colonnes**, quelques centaines de blocs par tick.

**La carte se construit toute seule : personne n'a besoin de marcher.** Les
1 024 chunks du monde sont mis en file une fois (du spawn vers le bord), et
chacun est demandé au moteur par une simple lecture (`api.getBlock(x, y, z)`
dans le chunk, qui le charge) avant d'être écrit — exactement la méthode du jeu
pour bâtir une map au loin. Les chunks **autour des joueurs** passent devant :
on voit toujours son propre coin se remplir en premier, puis la carte continue
sans personne.

**Et c'est toujours exactement la même carte.** L'ordre de construction ne
change rien : chaque chunk est écrit une seule fois, à partir de fonctions
pures de `(x, z)` et du seed. Un monde construit par un joueur qui reste au
spawn et un monde construit par un joueur qui se balade au loin donnent les
mêmes blocs, au bloc près — c'est vérifié par un test.

**Un chunk déjà là n'est pas refait.** Une carte bâtie par une version
précédente — ou par une session précédente — est déjà en place : la
reconstruire serait 5 000 écritures par chunk pour rien. Avant d'écrire, la
génération lit **deux colonnes témoins** du chunk (le bloc de surface attendu
en `[8, 8]` et en `[24, 24]`, entre autres) ; si **les deux** sont déjà ce
qu'elles doivent être, le chunk est **sauté** entier, sans écrire un bloc. Le
panneau le dit : `55 were already built · skipped`. Le chunk du spawn fait
exception — il est toujours refait, c'est là qu'on atterrit.

| Ce qui est chargé | Taille |
| --- | --- |
| **Un chunk** | 32 × 32 colonnes, ~5 000 blocs, 4 à 5 ticks |
| **Autour d'un joueur** (construit en premier) | `7 × 7` chunks = **224 × 224 blocs**, soit 50 176 colonnes et ~275 000 blocs — **13 secondes** |
| **La carte entière** | **1 024 chunks** = 1 000 × 1 000 blocs, 1 million de colonnes, **~5,5 millions de blocs** — ~4 minutes à 1 200 blocs par tick |
| **Mémoire du monde** (`keepChunks`) | 4 096 chunks = 4 194 304 colonnes — au-delà, les plus anciens sont oubliés (et se reforment si on y retourne) |
| **Débit** | 1 200 blocs par tick = 24 000 blocs/s ≈ 4 chunks/s, pour une marche à 6 blocs/s |

| Réglage (`src/openworld/config.js`) | Ce qu'il fait |
| --- | --- |
| `seed` | **tout** le terrain — le seul vrai réglage |
| `world.size` | le côté du carré (1 000), et `wall`/`wallHeight` la montagne du bord |
| `courses.*` | les parcours : rayons mini/maxi, anneaux, coins, écart, green, bunkers, blocs |
| `spawn`, `groundY` | le point d'arrivée, et le bloc du sol sous ses pieds |
| `flat`, `blend` | la plaine du spawn, puis la distance sur laquelle elle rejoint le relief |
| `amplitude`, `peak`, `peakFrom`, `scale` | les collines, et la hauteur des crêtes |
| `sea`, `beach` | le niveau de l'eau, et la largeur des plages |
| `rock`, `snow` | où la roche commence, où la neige prend |
| `treeGap`, `forestFrom`, `treeChance`, `trunk` | la forêt : densité, bosquets, hauteur des troncs |
| `radiusChunks`, `blocksPerTick` | ce qui reste construit autour de chaque joueur, et le budget par tick |
| `panelEveryTicks` | à quelle fréquence la sidebar se réécrit (4 ticks = 5 fois par seconde) |

### Le panneau de droite : la construction en direct

Le monde ouvert n'a qu'une interface : la **sidebar** de Bloxd, réécrite cinq
fois par seconde (`panelEveryTicks`), et seulement quand quelque chose change.
Elle dit tout ce que fait la génération, et où est le trou le plus proche :

```
Open World
[#####-----] 48%              ← la carte entière
Ground · chunk 55%            ← la phase, et le chunk en cours
491 / 1,024 chunks · 49 around you
1.2k blocks/tick · 24k/s      ← le débit
Queue 533 · ~2m 10s to fill   ← ce qui reste, et combien de temps
55 were already built · skipped  ← des chunks d'une version précédente
Session 24 chunks · 135k blocks
Memory 24 / 4.1k chunks
1,000 × 1,000 · 96 courses    ← le monde, et ses parcours
312, 14, -88 · forest · nearest 64 wide, 22 away
```

La dernière ligne dit où tu es : `on a green`, `on a fairway`, `forest`,
`lake`, `snow`… et, si tu n'es sur aucun parcours, la taille du plus proche et
sa distance. Sur un parcours, c'est **sa** taille qui s'affiche :
`360, 10, 360 · on a green, 144 wide`.

Le panneau n'utilise que les clés de style que Bloxd accepte (`color`,
`fontWeight`, `fontSize`, `opacity` — voir `TextStyle` dans sa doc) : le gras
est un `fontWeight: "bold"`, pas une clé inventée, et un test le vérifie.

La phase est l'une de celles-ci : `Spawn pad` (le plancher d'arrivée),
`Ground` (les colonnes du chunk), `Trees` (les arbres), `Waiting for a chunk`
(Bloxd n'a pas encore livré le chunk demandé) ou `Idle` (tout est là autour de
toi). Une erreur, s'il y en a une, remplace la dernière ligne et passe en rouge.

**Le spawn est [20, 10, 20], exactement** : le bloc du sol est en `y = 9`, la
plaine est plate dans un rayon de 18 blocs (puis rejoint le relief en douceur,
jamais plus de deux blocs d'écart entre deux colonnes voisines). Un petit
plancher est posé tout de suite autour du spawn, avant même la génération : un
joueur qui arrive **ne tombe jamais** dans le vide, même si les chunks ne sont
pas encore chargés. Il est ensuite tenu en place quelques ticks, le temps que le
sol soit écrit sous ses pieds.

**On ne perce pas le décor** : le sol est une coquille de quatre blocs, et
`onPlayerAttemptChangeBlock` refuse de la modifier — un trou dedans serait une
chute dans le vide. Un joueur passé sous le monde (téléportation ratée, trou
dans une version précédente) revient au spawn tout seul, et un joueur sorti du
carré est ramené dedans.

> Le fichier est généré depuis `src/openworld/` (`npm run build`, comme
> `worldCode.js` — les deux sortent ensemble). `terrain.js`, `courses.js` et
> `panel.js` sont **purs** : ils ne touchent à aucune `api`, et c'est eux que
> les tests vérifient (hauteurs, eau, arbres, spawn plat, parcours, montagne du
> bord, contenu du panneau).

---

## Développement

```bash
npm install
npm run build     # src/ → world-code/worldCode.js ET world-code/openWorld.js
npm run check     # vérifie que les deux bundles sont à jour, et que tout compile
npm test          # tests unitaires + parties complètes sur les bundles réels
npm run watch     # reconstruit les deux à chaque sauvegarde
```

L'architecture et les limites vérifiées de l'API sont dans
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) ; les règles de travail dans
[`AGENT_RULES.md`](AGENT_RULES.md).

---

## Ce qui reste à vérifier en jeu

Le code est testé de bout en bout contre une `api` simulée, mais trois choses
ne peuvent se vérifier qu'en jeu et sont donc **réglables** :

1. **la force d'une impulsion** sur un mob (`maxSpeed`) — commence par
   `Play → Practice`, puis `Create → Recompute the pars` ;
2. **la friction du moteur** : si la balle s'arrête trop vite ou trop lentement,
   ajuste `restSpeed`/`restTicks` puis les matériaux — et, pour la distance que
   la balle fait après l'atterrissage, le **roulement de chaque club**
   (`CLUBS[].rollMs` / `rollMax`) ;
3. **`setClientOption(playerId, "groundArrowPath", …)`** : flèche au sol côté
   client (documentée depuis mai 2026). Si ta version l'ignore, la balle reste
   jouable mais il faut la chercher à la vue — `/gr status` donne sa
   distance ;
4. **le nametag riche** (`nameTagInfo` : contenu, sous-titre, bordure) : si un
   champ est refusé, seule la décoration tombe, le nom reste.

5. **les chunks** : `api.getBlock` déclenche bien le chargement, et le chunk est
   prêt au tick suivant. Si une zone générée arrive vide, c'est là qu'il faut
   regarder (`src/game/chunks.js`, réglage `retryTicks`) ;
6. **le temps de génération d'une map de 256 × 256** (~200 000 blocs à
   1 500 blocs/tick) : si le serveur saccade pendant le clic `Quick Create`, baisse
   `GEN.budget.blocksPerTick` — le terrain sortira plus lentement, sans trou ;
7. **le monde ouvert** (`openWorld.js`) : la vitesse de génération est réglée
   par `blocksPerTick` (1 200) et sa portée par `radiusChunks` (3 chunks). Si
   le terrain arrive derrière le joueur qui court, monte les deux — chaque
   chunk coûte environ 5 000 blocs, donc 4 à 5 ticks. Si la **montagne du bord**
   s'avère franchissable en sautant, augmente `wall.wallHeight` (54) ou réduis
   `wall` (30) pour la rendre verticale ;
8. **les deux items natifs** de la course : `Splash Knockback Potion` et
   `Snowdash`, donnés par `api.giveItem` avec un `customDisplayName`. Si ton
   Bloxd ne connaît pas ces noms, l'item n'arrive pas (aucune erreur) — il suffit
   alors de corriger les noms dans `RACE_NATIVES` (`src/config.js`). Les six
   items de sabotage, eux, ne dépendent d'aucun item : ce sont des boutons.

Signale ce qui se comporte mal : chaque bouton du Shop fait une chose précise,
c'est facile à pointer.
