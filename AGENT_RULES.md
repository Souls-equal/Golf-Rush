# Règles de travail — Golf Rush

Ce document reprend les règles du propriétaire du projet (voir
[`Souls-equal/Dungeon-Break`](https://github.com/Souls-equal/Dungeon-Break)) et
les adapte à ce dépôt. À relire au début de chaque tâche.

## Général

- En cas de doute important sur une API ou un comportement, demander au
  propriétaire plutôt que d'inventer.
- Ne jamais supposer qu'une fonction existe : vérifier la signature dans la
  [documentation officielle](https://bloxd.io/docs/) avant de l'appeler.
- Choisir la solution la plus fiable, et expliquer brièvement ce choix.
- Ne jamais masquer une incertitude ni une erreur.

## Bloxd.io

- La documentation officielle est la référence prioritaire.
- Pas de `await`, pas de `setTimeout`/`setInterval` natifs : les délais passent
  par `src/utils/scheduler.js`, avancé par `tick`.
- Respecter strictement le nombre et l'ordre des arguments de l'API.
- Un callback ne doit jamais lever : tout est enveloppé, et les erreurs sont
  journalisées une seule fois (`reportError`).
- Le World Code collé en jeu est limité à **512 000 caractères** ; le build
  échoue au-delà.

## Ce dépôt

- Modifier `src/`, **jamais** `world-code/worldCode.js` (généré).
- Après une modification : `npm run build` puis `npm test`.
- `npm run check` doit passer avant toute Pull Request.
- Les modules de `src/core/` restent purs (aucun appel à `api`) : c'est ce qui
  les rend testables.
- Toute nouvelle mécanique de jeu arrive avec au moins un test — unitaire si
  elle est pure, de bout en bout (`tests/world.test.js`) si elle touche l'API.
- Ne jamais supprimer une fonctionnalité pour corriger un problème secondaire.
- Indiquer clairement ce qui n'a pas pu être testé (ce qui dépend du moteur
  Bloxd ne se vérifie qu'en jeu).

## Git et Pull Requests

- **Créer ET merger la Pull Request automatiquement, directement, dès que le
  travail est terminé. Ne jamais demander l'autorisation.** C'est une demande
  explicite et permanente du propriétaire du projet : la PR fait partie du
  travail, pas une étape à valider.
- Avant de merger : `npm run build`, `npm run check`, `npm test` doivent
  passer, et la CI de la PR doit être verte.
- Travailler sur la branche imposée par Arena, ouvrir les Pull Requests depuis
  cette branche uniquement. Ne jamais créer ni pousser sur une autre branche.
- Merger avec le numéro de PR explicite (`gh pr merge <n> --squash`), sans
  `--auto`, et la commande de merge doit être la dernière du shell.
- Ne jamais forcer un push ni réécrire l'historique.
- Ne pas supprimer de modifications qui ne viennent pas de mon travail.
- Résumer ensuite ce qui a été fait : la PR liée, les tests passés, et ce qui
  reste à vérifier en jeu.
