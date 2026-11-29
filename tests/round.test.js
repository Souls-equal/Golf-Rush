import test from "node:test";
import assert from "node:assert/strict";

import {
  addPenalty,
  addStroke,
  advanceHole,
  completeHole,
  createRound,
  currentHole,
  estimatePar,
  parsFromStrokes,
  holeCount,
  rank,
  totalPar,
  totalStrokes,
  totals,
} from "../src/core/round.js";
import { formatDuration, formatToPar } from "../src/utils/math.js";

const COURSE = {
  id: "test",
  name: "Test",
  holes: [
    { tee: [0, 10, 0], hole: [10, 10, 0], par: 3 },
    { tee: [0, 10, 5], hole: [10, 10, 5], par: 4 },
  ],
};

test("une partie neuve commence au trou 1, sans coup", () => {
  const round = createRound("test", 1000);
  assert.equal(round.holeIndex, 0);
  assert.equal(round.current, 0);
  assert.equal(round.strokes.length, 0);
  assert.equal(round.done, false);
  assert.equal(holeCount(COURSE), 2);
  assert.equal(currentHole(round, COURSE).par, 3);
});

test("les coups s'accumulent et le trou se clôt une seule fois", () => {
  const round = createRound("test", 0);
  addStroke(round);
  addStroke(round);
  addStroke(round);
  addStroke(round);
  const result = completeHole(round, 3);
  assert.equal(result.strokes, 4);
  assert.equal(result.par, 3);
  assert.equal(result.diff, 1);
  assert.equal(round.current, 0, "le trou clôturé ne doit pas rester dans le compteur courant");
  /* Un second appel ne crée pas un second trou. */
  assert.equal(completeHole(round, 3), null);
  assert.equal(round.strokes.length, 1);
});

test("un trou sans aucun coup compte quand même 1 (on ne met pas 0)", () => {
  const round = createRound("test", 0);
  const result = completeHole(round, 3);
  assert.equal(result.strokes, 1);
});

test("les pénalités coûtent un coup et sont comptées", () => {
  const round = createRound("test", 0);
  addStroke(round);
  addPenalty(round);
  assert.equal(round.current, 2);
  assert.equal(round.penalties, 1);
});

test("le parcours avance puis se termine", () => {
  const round = createRound("test", 0);
  addStroke(round);
  completeHole(round, 3);
  assert.equal(advanceHole(round, COURSE), true);
  assert.equal(round.holeIndex, 1);
  assert.equal(round.current, 0);

  addStroke(round);
  addStroke(round);
  completeHole(round, 4);
  assert.equal(advanceHole(round, COURSE), false);
  assert.equal(round.done, true);
  assert.equal(advanceHole(round, COURSE), false, "un parcours terminé ne redémarre pas tout seul");
});

test("total, par et écart au par", () => {
  const round = createRound("test", 0);
  addStroke(round);
  addStroke(round);
  addStroke(round);
  addStroke(round);
  completeHole(round, 3);
  advanceHole(round, COURSE);
  addStroke(round);
  addStroke(round);

  assert.equal(totalStrokes(round), 6);
  assert.equal(totalPar(round, COURSE), 7);
  const sum = totals(round, COURSE, 65_000);
  assert.equal(sum.strokes, 6);
  assert.equal(sum.toPar, -1);
  assert.equal(sum.holesPlayed, 1);
  assert.equal(sum.holesTotal, 2);
  assert.equal(sum.timeMs, 65_000);
});

test("le classement trie au temps, puis aux coups", () => {
  const list = rank([
    { name: "b", timeMs: 90_000, strokes: 30 },
    { name: "a", timeMs: 60_000, strokes: 40 },
    { name: "c", timeMs: 60_000, strokes: 35 },
  ]);
  assert.deepEqual(
    list.map((entry) => entry.name),
    ["c", "a", "b"],
  );
});

test("affichage du temps et de l'écart au par", () => {
  assert.equal(formatDuration(0), "0:00");
  assert.equal(formatDuration(59_400), "0:59");
  assert.equal(formatDuration(125_000), "2:05");
  assert.equal(formatToPar(0), "E");
  assert.equal(formatToPar(-2), "-2");
  assert.equal(formatToPar(3), "+3");
});

test("le par estimé suit la distance, borné 3 → 7", () => {
  assert.equal(estimatePar(0, 90), 3);
  assert.equal(estimatePar(42, 90), 3);
  assert.equal(estimatePar(97, 90), 4);
  assert.equal(estimatePar(400, 90), 7);
  assert.equal(estimatePar(9000, 90), 7);
  assert.equal(estimatePar(180, 90), 4);
  assert.equal(estimatePar(190, 90), 5);
});

test("le par d'une map vient de la manche : le total joué moins un coup", () => {
  /* Un seul trou : exactement un coup sous le total. */
  assert.deepEqual(parsFromStrokes([4]), [3]);
  assert.deepEqual(parsFromStrokes([1]), [1]);
  assert.deepEqual(parsFromStrokes([9]), [8]);

  /* Plusieurs trous : la somme vaut total - 1, au prorata des coups joués. */
  assert.deepEqual(parsFromStrokes([3, 3]), [3, 2]);
  assert.deepEqual(parsFromStrokes([8, 3]), [7, 3]);

  const pars = parsFromStrokes([4, 2, 6]);
  assert.equal(pars.reduce((a, b) => a + b, 0), 11, "the pars do not add up");
  assert.deepEqual(pars, [4, 2, 5]);

  /* Jamais de par 0 ni négatif, même sur une manche catastrophique. */
  assert.deepEqual(parsFromStrokes([1, 1, 1]), [1, 1, 1]);
  assert.deepEqual(parsFromStrokes([]), []);
});
