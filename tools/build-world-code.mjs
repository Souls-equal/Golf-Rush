#!/usr/bin/env node
// tools/build-world-code.mjs
//
// Un World Code de Bloxd est UN seul script, collé dans F8, limité à 512 000
// caractères. Les sources de `src/` sont faites pour être lues (commentaires,
// indentation, noms explicites) ; ce script les assemble en fichiers compacts
// dans `world-code/`, versionnés pour être copiés depuis GitHub.
//
// Deux mondes, deux fichiers — ils ne se mélangent jamais :
//
//   src/worldCode.js            → world-code/worldCode.js   le jeu de golf
//   src/openworld/openWorld.js  → world-code/openWorld.js   le monde ouvert
//
// Usage :
//   npm run build    écrit les deux
//   npm run check    vérifie qu'ils sont à jour, sans écrire (utilisé par la CI)
//   npm run watch    reconstruit à chaque sauvegarde
//
// Un bundle n'est accepté que s'il contient encore tout ce que Bloxd lit depuis
// l'extérieur du code : les affectations de callbacks. Un renommage qui
// casserait un callback se voit ici, pas en jeu.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = path.join(ROOT, "world-code");

const CHECK_ONLY = process.argv.includes("--check");
const WATCH = process.argv.includes("--watch");

/* La limite de Bloxd pour un World Code. Le dépasser en local vaut mieux que
 * le découvrir en collant le code en jeu. */
const WORLD_LIMIT = 512_000;

const TARGETS = [
  {
    name: "le jeu",
    entry: path.join(ROOT, "src", "worldCode.js"),
    out: path.join(OUT_DIR, "worldCode.js"),
    /* Tout ce que le moteur appelle et que ce code définit. Le build échoue si
     * une de ces affectations disparaît : un callback absent ne lève aucune
     * erreur en jeu, il ne se passe simplement jamais rien. */
    callbacks: [
      "tick",
      "onPlayerJoin",
      "onPlayerLeave",
      "onPlayerClick",
      "onPlayerClickUp",
      "onPlayerDamagingMob",
      "onPlayerDamagingOtherPlayer",
      "onAttemptKillPlayer",
      "onPlayerAttemptChangeBlock",
      "onPlayerDropItem",
      "onMobDespawned",
      "onBlockStandStart",
      "playerCommand",
    ],
    /* Appels d'API sans lesquels le jeu ne peut pas fonctionner : la balle
     * (impulsion), la caméra (visée) et la barre de charge. */
    calls: ["attemptSpawnMob", "setVelocity", "getPlayerFacingInfo", "initiateMiddleScreenBar"],
  },
  {
    /* Le monde ouvert : un terrain, rien d'autre. Pas de balle, pas de shop,
     * pas de base de données — il ne lui faut que des blocs et des joueurs. */
    name: "le monde ouvert",
    entry: path.join(ROOT, "src", "openworld", "openWorld.js"),
    out: path.join(OUT_DIR, "openWorld.js"),
    callbacks: ["tick", "onPlayerJoin", "onPlayerLeave", "onPlayerAttemptChangeBlock"],
    calls: ["setBlock", "getBlock", "setPosition"],
  },
];

function validate(target, code) {
  if (/^\s*(?:import|export)\b/m.test(code)) {
    throw new Error(`${target.name} : le World Code généré ne doit contenir aucun import/export.`);
  }
  for (const callback of target.callbacks) {
    const assignment = new RegExp(`(?:^|[;,\\s{}])${callback}\\s*=`);
    if (!assignment.test(code)) {
      throw new Error(`${target.name} : callback perdu au bundling : ${callback}`);
    }
  }
  for (const call of target.calls) {
    if (!code.includes(call)) {
      throw new Error(`${target.name} : api.${call} n'est appelé nulle part dans le bundle.`);
    }
  }
  if (code.length > WORLD_LIMIT) {
    throw new Error(
      `${target.name} : ${code.length} caractères, au-delà de la limite Bloxd (${WORLD_LIMIT}).`,
    );
  }
}

function options(target, write) {
  return {
    entryPoints: [target.entry],
    outfile: target.out,
    bundle: true,
    write,
    format: "iife",
    platform: "browser",
    target: "es2020",
    // `minifyIdentifiers` reste à false : les noms restent lisibles dans le
    // code collé en jeu, ce qui rend un rapport de bug exploitable.
    minifyWhitespace: true,
    minifySyntax: true,
    minifyIdentifiers: false,
    legalComments: "none",
    charset: "ascii",
    logLevel: "warning",
  };
}

function getOutput(target, result) {
  const output = result.outputFiles?.find((file) => path.resolve(file.path) === target.out);
  if (!output) throw new Error(`esbuild n'a pas produit ${path.relative(ROOT, target.out)}`);
  const code = output.text.trim() + "\n";
  validate(target, code);
  return code;
}

function writeOutput(target, code) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(target.out, code, "utf8");
  console.log(`${path.relative(ROOT, target.out)} écrit (${code.length.toLocaleString("en-US")} caractères).`);
}

async function buildAll(write) {
  const results = [];
  for (const target of TARGETS) {
    const result = await esbuild.build(options(target, write));
    results.push([target, result]);
  }
  return results;
}

if (WATCH) {
  if (CHECK_ONLY) throw new Error("Utiliser --watch ou --check, pas les deux.");
  for (const target of TARGETS) {
    const context = await esbuild.context({
      ...options(target, false),
      plugins: [
        {
          name: "write-validated-world-code",
          setup(build) {
            build.onEnd((result) => {
              if (result.errors.length) return;
              try {
                writeOutput(target, getOutput(target, result));
              } catch (error) {
                console.error(error.message || error);
              }
            });
          },
        },
      ],
    });
    await context.watch();
    console.log(`Watch actif : ${path.relative(ROOT, target.entry)} → ${path.relative(ROOT, target.out)}`);
  }
} else if (CHECK_ONLY) {
  let stale = false;
  for (const [target, result] of await buildAll(false)) {
    const code = getOutput(target, result);
    const current = fs.existsSync(target.out) ? fs.readFileSync(target.out, "utf8") : "";
    if (current.trim() !== code.trim()) {
      console.error(`${path.relative(ROOT, target.out)} n'est pas à jour : lancer \`npm run build\`.`);
      stale = true;
    }
  }
  if (stale) process.exit(1);
  console.log("Les World Codes générés sont à jour.");
} else {
  for (const [target, result] of await buildAll(false)) {
    writeOutput(target, getOutput(target, result));
  }
}
