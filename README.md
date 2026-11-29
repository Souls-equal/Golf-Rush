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

Le code **n'écrit aucun bloc**, nulle part : ni pour jouer, ni pour le tutoriel.
Le parcours est celui que tu construis. Tout le texte vu en jeu est en anglais.

**Le parcours livré fait 14 trous** (par 63), déjà dans `src/config.js` : marche
sur le bloc de départ du trou 1 et la course commence.

---

## Installer dans Bloxd

1. Ouvre le **World Code** (`F8` par défaut) dans ton monde.
2. Colle l'intégralité de [`world-code/worldCode.js`](world-code/worldCode.js).
3. Sauvegarde, entre dans le monde, tape `/gr help`.
4. Pour tester tout de suite **sans rien construire** : `/gr practice`.
   Une balle apparaît à côté de toi, une flèche la pointe, et rien n'est
   construit : le tutoriel utilise le sol que tu as sous les pieds.

> Le fichier `world-code/worldCode.js` est généré depuis `src/`. Ne l'édite pas
> à la main : `npm run build` l'écrase.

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
| Finir le parcours | une flèche d'écran pointe vers le tee du parcours suivant |

## Les clubs

Un club est un **item Bloxd tenu en main** : c'est lui qui décide de la
puissance, de l'arc et de la précision du coup.

| Club | Item à tenir | Comportement |
| --- | --- | --- |
| **Putter** | `Iron Hoe` | court, très plat, **aucune dispersion** : la balle roule |
| **Iron** | `Iron Hammer` | l'équilibre : bonne distance, visée serrée |
| **Driver** | `Homing Beacon` | 120 % de puissance, arc large, **5° de dispersion** |
| **Wedge** | `Wrench` | arc très haut, courte distance, retombe vite |

```
/gr clubs          ← la liste, l'item et ce que fait chaque club
/gr clubs give     ← reçoit les clubs manquants
/gr clubs rename   ← remplace les items nus déjà possédés par les clubs nommés
```

Les items distribués sont **renommés** : `giveItem(joueur, item, 1, attributes)`
avec `attributes = { customDisplayName: "Putter", customDescription: "…" }`.
Sans ça, l'inventaire affiche « Iron Hoe » et le joueur ne sait pas qu'il tient
un club. `/gr clubs rename` retire l'item nu (`removeItemName`) et redonne la
version nommée, pour les inventaires remplis avant cette version.

Les quatre clubs sont aussi **donnés automatiquement** à l'arrivée (20 ticks
après le join) s'ils manquent dans l'inventaire — via `api.findItem`, pour ne
pas empiler les doublons à chaque reconnexion.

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
Il tourne toutes les 45 s, s'annonce en clair, et **pousse la balle en l'air** —
d'autant plus qu'elle est haute : au sol, aucune poussée ; à 16 blocs, la
poussée maximale. Un wedge (arc très haut) est donc bien plus sensible qu'un
putter qui roule.

```
/gr wind        ← direction (boussole), vitesse, état
/gr wind now    ← provoque une rafale immédiate (propriétaire)
/gr wind off    ← coupe le vent et les particules
/gr wind on     ← le remet
```

La seule indication **visible** est une volée de **particules blanches** autour
de chaque joueur en course : elles naissent en amont et traversent l'espace du
joueur dans le sens du vent (`playParticleEffect`, texture `drift`). Les réglages
sont dans `WIND` (`src/config.js`) : `minSpeed`/`maxSpeed`, `changeMs`,
`turnDeg`, `gain` (accélération), `fullHeight` et le bloc `particles`.

**Aucun téléport après un coup** : se déplacer vite jusqu'à sa balle fait
partie du jeu (un coup trop long se paie à la course). La flèche au sol reste
braquée sur la balle et `/gr status` donne la distance.

Quand le parcours est fini, une **flèche d'écran** (`setDirectionArrow`, avec le
nom du parcours suivant et la distance) pointe vers le départ où aller — celui
du parcours suivant dans la liste, ou le même s'il n'y en a qu'un.

| Commande | Effet |
| --- | --- |
| `/gr start [map]` | lancer une partie (ou marcher sur le bloc de départ d'une map) |
| `/gr stop` · `/gr again` | abandonner · rejouer |
| `/gr status` | trou, coups, distance au trou, chrono |
| `/gr ball` | ramener sa balle à ses pieds (+1 coup) |
| `/gr clubs` | les quatre clubs, leur item, et `give` / `rename` |
| `/gr wind` | direction et vitesse du vent (`now`, `off`, `on` pour le propriétaire) |
| `/gr random [taille]` | génère une zone procédurale au hasard et t'y téléporte (propriétaire) |
| `/gr top` · `/gr pb` | classement de la session · records personnels |
| `/gr practice` | mode entraînement : rien n'est construit, rien n'est compté |

---

## Zones procédurales (`/gr random`)

Une commande construit une zone complète **très loin** des parcours construits à
la main, pour que deux parcours ne puissent jamais se superposer :

```
/gr random          ← zone de 128 × 128
/gr random 96       ← taille choisie (48 → 192)
```

- **Position aléatoire** : X et Z dans ±100 000, Y entre 1 000 et 100 000
  (`GEN.range`).
- **Palette** : sol du fairway en `Overgrown Pine Grass Block` avec une couche
  de `Pine Grass` juste au-dessus (la végétation), green en `Overgrown Jungle
  Grass Block` (contour organique autour du trou), le reste en `Overgrown Grass
  Block`.
- **Construction par petits paquets** : les blocs sont posés par `setBlockRect`,
  900 blocs par tick au maximum (`GEN.budget`) — le serveur ne fige pas.
- **Le joueur est téléporté à la fin**, pas pendant : il n'y a pas de sol avant.
- Le trou est **enregistré comme parcours** (`gen-1`, `gen-2`, …) : marcher sur
  le départ lance la partie, ou `/gr start gen-1`. `/gr delmap gen-1` l'oublie.

Commande réservée au propriétaire (elle écrit des milliers de blocs), une seule
génération à la fois. Tout le tracé (forme du green, largeur du fairway, relief
du rough, épaisseur du sol) est dans `GEN` (`src/config.js`) ; le plan est calculé
par `src/core/gen.js` (pur, testé) et posé par `src/game/generator.js`.

---

## Construire un parcours

Une map est une liste de trous ; un trou est **deux blocs et un par** :

| Champ | Sens |
| --- | --- |
| `tee` | le bloc **sur lequel le joueur se tient** au départ (comme les pads Concrete de Dungeon Break) |
| `hole` | le bloc du trou : la case où la balle doit s'arrêter |
| `par` | nombre de coups attendu |

### En marchant (recommandé)

```
/gr new links Mon parcours      ← crée la map
/gr use links                   ← map à éditer
(se placer sur le bloc de départ)
/gr tee
(se placer sur le bloc du trou)
/gr holepos
/gr add 3                       ← ajoute le trou, par 3
```

Répète pour chaque trou, puis `/gr dump` affiche la table prête à coller dans
[`src/config.js`](src/config.js). Les maps sont aussi sauvegardées dans la base
du lobby : elles survivent à un redémarrage même sans rebuild.

`/gr pos` affiche le bloc sous tes pieds et la ligne à coller.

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

`/gr autopar` recalcule chaque par à partir de la distance réelle
`tee → hole` et de la portée d'un coup plein (`shotEstimate`, 90 blocs) :

```
par = 2 + ceil(distance / shotEstimate), borné 3 → 7
```

Les 14 pars livrés viennent de ce calcul (42 blocs → par 3, 400 blocs → par 7).
Une fois `maxSpeed` calibré en jeu, relance `/gr autopar` puis `/gr dump` si tu
veux figer la table dans `src/config.js`.

### À la main

```js
export const COURSES = [
  {
    id: "meadow",
    name: "Meadow Run",
    holes: [
      { tee: [12, 21, 8], hole: [46, 21, 30], par: 3 },
      { tee: [48, 21, 34], hole: [90, 21, 12], par: 4 },
    ],
  },
];
```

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
/gr practice              ← une balle à côté de toi, rien n'est construit
/gr set maxSpeed 38      ← frappe plus fort
/gr set chargeMs 1000    ← charge plus lente
/gr set baseLoft 0.35    ← arc plus haut
/gr settings             ← tout voir
/gr dump                 ← (pour les maps) / les valeurs restent en base
```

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
| `protectBlocks` | protège le parcours des joueurs | true |

Les réglages sont stockés dans la base du lobby (`/gr reload` les relit).
`/gr reset` revient aux valeurs de `src/config.js`.

---

## Développement

```bash
npm install
npm run build     # src/ → world-code/worldCode.js
npm run check     # vérifie que le bundle est à jour et que tout compile
npm test          # tests unitaires + parties complètes sur le bundle réel
npm run watch     # reconstruit à chaque sauvegarde
```

L'architecture et les limites vérifiées de l'API sont dans
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) ; les règles de travail dans
[`AGENT_RULES.md`](AGENT_RULES.md).

---

## Ce qui reste à vérifier en jeu

Le code est testé de bout en bout contre une `api` simulée, mais trois choses
ne peuvent se vérifier qu'en jeu et sont donc **réglables** :

1. **la force d'une impulsion** sur un mob (`maxSpeed`) — commence par `/gr practice`, puis `/gr autopar` ;
2. **la friction du moteur** : si la balle s'arrête trop vite ou trop lentement,
   ajuste `restSpeed`/`restTicks` puis les matériaux ;
3. **`setClientOption(playerId, "groundArrowPath", …)`** : flèche au sol côté
   client (documentée depuis mai 2026). Si ta version l'ignore, la balle reste
   jouable mais il faut la chercher à la vue — `/gr status` donne sa distance ;
4. **le nametag riche** (`nameTagInfo` : contenu, sous-titre, bordure) : si un
   champ est refusé, seule la décoration tombe, le nom reste.

Signale ce qui se comporte mal : c'est le rôle des commandes `/gr`.
