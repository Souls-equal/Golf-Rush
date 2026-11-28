# Golf Rush — un jeu de golf pour Bloxd.io

Course en temps réel : tout le monde part en même temps, chacun a **sa balle**,
et il faut finir **le plus vite possible avec le moins de coups possible**. On
peut frapper la balle d'un adversaire. Le terrain compte : le sable freine, la
glace glisse, le slime renvoie, l'eau coûte un coup.

Une balle est un mob `NPC` sans IA, coiffé d'un bloc de laine et doté d'un
corps physique : c'est la seule chose dans Bloxd qui roule, rebondit et s'arrête
toute seule. Le code **n'écrit aucun bloc** : le parcours est celui que tu
construis.

---

## Installer dans Bloxd

1. Ouvre le **World Code** (`F8` par défaut) dans ton monde.
2. Colle l'intégralité de [`world-code/worldCode.js`](world-code/worldCode.js).
3. Sauvegarde, entre dans le monde, tape `/gr help`.
4. Pour tester tout de suite **sans rien construire** : `/gr demo`.
   Un trou plat apparaît devant toi, 26 blocs devant, et la partie démarre.

> Le fichier `world-code/worldCode.js` est généré depuis `src/`. Ne l'édite pas
> à la main : `npm run build` l'écrase.

---

## Jouer

| Geste | Effet |
| --- | --- |
| **Clic gauche maintenu** | charge la puissance (une barre se remplit au milieu de l'écran) |
| **Relâcher** | frappe la balle la plus proche, dans la direction de la caméra |
| Viser vers le haut / le bas | change la hauteur de l'arc (vers le bas = putt à plat) |
| S'approcher d'une autre balle | permet de la frapper aussi (le coup compte pour son propriétaire) |

Le joueur est téléporté à sa balle quand elle s'arrête, s'il en est loin
(`autoFollowDistance`, 0 pour l'obliger à marcher).

| Commande | Effet |
| --- | --- |
| `/gr start [map]` | lancer une partie (ou marcher sur le bloc de départ d'une map) |
| `/gr stop` · `/gr again` | abandonner · rejouer |
| `/gr status` | trou, coups, distance au trou, chrono |
| `/gr ball` | ramener sa balle à ses pieds (+1 coup) |
| `/gr top` · `/gr pb` | classement de la session · records personnels |
| `/gr demo` | trou d'essai (propriétaire) |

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
/gr demo                 ← terrain plat + cible à 26 blocs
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
| `maxSpeed` | vitesse (blocs/s) à 100 % | 34 |
| `baseLoft` | sinus de l'angle à l'horizontale | 0.30 |
| `aimLoft` | influence de la visée verticale | 0.55 |
| `hitRange` | portée du coup | 5 |
| `restSpeed` / `restTicks` | seuil et durée d'arrêt | 0.6 / 8 |
| `captureRadius` / `captureSpeed` | taille du trou / vitesse d'entrée | 1.8 / 3.5 |
| `fallDepth` | chute = balle perdue | 12 |
| `sandDrag` / `iceGlide` / `bounceImpulse` | matériaux | 0.93 / 0.997 / 7 |
| `autoFollowDistance` | téléport à la balle | 14 |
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

1. **la force d'une impulsion** sur un mob (`maxSpeed`) — commence par `/gr demo` ;
2. **la friction du moteur** : si la balle s'arrête trop vite ou trop lentement,
   ajuste `restSpeed`/`restTicks` puis les matériaux ;
3. **`setTargetedPlayerSettingForEveryone(ball, "canAttack", false)`** : empêche
   le clic de repousser la balle. Si l'appel n'existe pas dans ta version, le
   clic poussette simplement la balle de quelques centimètres avant la charge.

Signale ce qui se comporte mal : c'est le rôle des commandes `/gr`.
