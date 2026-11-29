#!/usr/bin/env node
// tools/build-world-code.mjs
//
// Le World Code de Bloxd est UN seul script, collé dans F8, limité à 512 000
// caractères. Les sources de `src/` sont faites pour être lues (commentaires,
// indentation, noms explicites) ; ce script les assemble en un fichier compact
// dans `world-code/worldCode.js`, versionné pour être copié depuis GitHub.
//
// Usage :
//   npm run build    écrit world-code/worldCode.js
//   npm run check    vérifie qu'il est à jour, sans écrire (utilisé par la CI)
//   npm run watch    reconstruit à chaque sauvegarde
//
// Le bundle n'est accepté que s'il contient encore tout ce que Bloxd lit
// depuis l'extérieur du code : les affectations de callbacks. Un renommage qui
// casserait un callback se voit ici, pas en jeu.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ENTRY = path.join(ROOT, "src", "worldCode.js");
const OUT_DIR = path.join(ROOT, "world-code");
const OUT_FILE = path.join(OUT_DIR, "worldCode.js");

const CHECK_ONLY = process.argv.includes("--check");
const WATCH = process.argv.includes("--watch");

/* La limite de Bloxd pour le World Code. Le dépasser en local vaut mieux que
 * le découvrir en collant le code en jeu. */
const WORLD_LIMIT = 512_000;

/* Tout ce que le moteur appelle et que ce code définit. Le build échoue si une
 * de ces affectations disparaît : un callback absent ne lève aucune erreur en
 * jeu, il ne se passe simplement jamais rien. */
const CALLBACKS = [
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
];

/* Appels d'API sans lesquels le jeu ne peut pas fonctionner : la balle
 * (impulsion), la caméra (visée) et la barre de charge. */
const REQUIRED_CALLS = ["attemptSpawnMob", "setVelocity", "getPlayerFacingInfo", "initiateMiddleScreenBar"];

function validate(code) {
  if (/^\s*(?:import|export)\b/m.test(code)) {
    throw new Error("Le World Code généré ne doit contenir aucun import/export.");
  }
  for (const callback of CALLBACKS) {
    const assignment = new RegExp(`(?:^|[;,\\s{}])${callback}\\s*=`);
    if (!assignment.test(code)) {
      throw new Error(`Callback perdu au bundling : ${callback}`);
    }
  }
  for (const call of REQUIRED_CALLS) {
    if (!code.includes(call)) {
      throw new Error(`api.${call} n'est appelé nulle part dans le bundle.`);
    }
  }
  if (code.length > WORLD_LIMIT) {
    throw new Error(`Le World Code fait ${code.length} caractères, au-delà de la limite Bloxd (${WORLD_LIMIT}).`);
  }
}

function options(write) {
  return {
    entryPoints: [ENTRY],
    outfile: OUT_FILE,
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

function getOutput(result) {
  const output = result.outputFiles?.find((file) => path.resolve(file.path) === OUT_FILE);
  if (!output) throw new Error("esbuild n'a pas produit world-code/worldCode.js");
  const code = output.text.trim() + "\n";
  validate(code);
  return code;
}

function writeOutput(code) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(OUT_FILE, code, "utf8");
  console.log(`world-code/worldCode.js écrit (${code.length.toLocaleString("en-US")} caractères).`);
}

if (WATCH) {
  if (CHECK_ONLY) throw new Error("Utiliser --watch ou --check, pas les deux.");
  const context = await esbuild.context({
    ...options(false),
    plugins: [
      {
        name: "write-validated-world-code",
        setup(build) {
          build.onEnd((result) => {
            if (result.errors.length) return;
            try {
              writeOutput(getOutput(result));
            } catch (error) {
              console.error(error.message || error);
            }
          });
        },
      },
    ],
  });
  await context.watch();
  console.log("Watch actif : src/ → world-code/worldCode.js");
} else if (CHECK_ONLY) {
  const result = await esbuild.build({ ...options(false), write: false });
  const code = getOutput(result);
  const current = fs.existsSync(OUT_FILE) ? fs.readFileSync(OUT_FILE, "utf8") : "";
  if (current.trim() !== code.trim()) {
    console.error("world-code/worldCode.js n'est pas à jour : lancer `npm run build`.");
    process.exit(1);
  }
  console.log("world-code/worldCode.js est à jour.");
} else {
  const result = await esbuild.build({ ...options(false), write: false });
  writeOutput(getOutput(result));
}
