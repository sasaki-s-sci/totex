import assert from "node:assert/strict";
import { test } from "node:test";
import {
  dropEdge,
  fitSplit,
  gridBoundaries,
  insertSplit,
  moveSplit,
  paneDropAt,
  paneGrid,
  readLayouts,
  reconcileSplit,
  splitRects,
  tileSplit,
} from "../src/canvas/layout.ts";
import { adjacentPane } from "../src/canvas/model.ts";

const ids = ["a", "b", "c", "d"];
const initial = tileSplit(ids, 1);

test("new files split the canvas or a target on every edge without replacing content", () => {
  for (const edge of ["left", "right", "top", "bottom"]) {
    for (const target of [undefined, "b"]) {
      const next = insertSplit(initial, "new", edge, target);
      coversCanvas(next, [...ids, "new"]);
      const rect = splitRects(next).new;
      assert.equal(rect.width * rect.height, target ? 0.125 : 0.5);
    }
    assert.equal(insertSplit(null, "new", edge), "new");
    assert.equal(insertSplit(initial, "a", edge), initial);
    coversCanvas(insertSplit(initial, "new", edge, "removed"), [...ids, "new"]);
  }
});

test("moving a pane trades slots or splits a target after freeing the original slot", () => {
  const resized = { ...initial, ratio: 0.625, first: { ...initial.first, ratio: 0.75 } };
  const before = splitRects(resized);
  const swapped = moveSplit(resized, "a", { target: "d" });
  coversCanvas(swapped);
  assert.deepEqual(splitRects(swapped), { ...before, a: before.d, d: before.a });
  for (const edge of ["left", "right", "top", "bottom"]) {
    const outer = moveSplit(resized, "a", { edge });
    coversCanvas(outer);
    const rect = splitRects(outer).a;
    assert.equal(rect.width * rect.height, 0.5);
    const nested = moveSplit(resized, "c", { target: "d", edge });
    coversCanvas(nested);
    const { a, b, c, d } = splitRects(nested);
    assert.deepEqual(a, before.a);
    assert.deepEqual(b, before.b);
    if (edge === "left" || edge === "right") {
      assert.equal(c.left < d.left, edge === "left");
      assert.equal(c.top, d.top);
    } else {
      assert.equal(c.top < d.top, edge === "top");
      assert.equal(c.left, d.left);
    }
  }
  assert.deepEqual(splitRects(resized), before);
});

test("drops never duplicate a missing source or dock against a removed or identical target", () => {
  assert.equal(moveSplit(initial, "a", { target: "a" }), initial);
  assert.equal(moveSplit(initial, "a", { target: "a", edge: "top" }), initial);
  assert.equal(moveSplit(initial, "a", { target: "gone", edge: "left" }), initial);
  assert.equal(moveSplit(initial, "gone", { target: "b" }), initial);
  assert.equal(moveSplit(initial, "gone", { edge: "bottom" }), initial);
  assert.equal(moveSplit("a", "a", { edge: "bottom" }), "a");
});

test("pane drags hit the stationary slots and keep narrow centers usable", () => {
  const slots = splitRects(initial);
  const bounds = { left: 100, top: 20, width: 600, height: 400 };
  const drop = (clientX, clientY) => paneDropAt(slots, "a", bounds, { clientX, clientY });
  assert.equal(drop(90, 200), null);
  assert.equal(drop(160, 120), null);
  assert.deepEqual(drop(590, 26), { edge: "top" });
  assert.deepEqual(drop(406, 120), { target: "b", edge: "left" });
  assert.deepEqual(drop(525, 120), { target: "b", edge: undefined });
  bounds.width = 80;
  assert.deepEqual(drop(160, 120), { target: "b", edge: undefined });
  assert.deepEqual(drop(172, 120), { target: "b", edge: "right" });
});

function coversCanvas(tree, expected = ids) {
  const rects = splitRects(tree);
  assert.deepEqual(Object.keys(rects).sort(), [...expected].sort());
  assert.ok(
    Math.abs(Object.values(rects).reduce((area, rect) => area + rect.width * rect.height, 0) - 1) <
      1e-9,
  );
  const grid = paneGrid(tree, expected, 1);
  const occupied = new Set();
  for (const cell of grid.cells) {
    for (let x = cell.column; x < cell.column + cell.span; x++) {
      for (let y = cell.row; y < cell.row + cell.rowSpan; y++) {
        const key = `${x}:${y}`;
        assert.ok(!occupied.has(key), `Overlapping grid cell ${key}`);
        occupied.add(key);
      }
    }
  }
  assert.equal(occupied.size, grid.columns * grid.rows);
}

test("pane edges support nested splits, spanning panes and spatial keyboard movement", () => {
  const half = insertSplit("b", "a", "left");
  const split = insertSplit(half, "c", "top", "b");
  assert.deepEqual(splitRects(split), {
    a: { left: 0, top: 0, width: 0.5, height: 1 },
    c: { left: 0.5, top: 0, width: 0.5, height: 0.5 },
    b: { left: 0.5, top: 0.5, width: 0.5, height: 0.5 },
  });
  coversCanvas(split, ["a", "b", "c"]);
  const grid = paneGrid(split, ["a", "b", "c"], 1);
  assert.deepEqual(
    gridBoundaries(grid).filter((grip) => grip.axis === "rows"),
    [{ axis: "rows", boundary: 1, start: 1, end: 2 }],
  );
  assert.equal(adjacentPane(3, 2, "ArrowDown", 1, grid), 1);
  assert.equal(adjacentPane(3, 1, "ArrowLeft", 1, grid), 0);
  assert.equal(adjacentPane(3, 0, "ArrowLeft", 1, grid), 0);
});

test("swaps, replacements, removals and additions keep the remaining layout usable", () => {
  const tree = insertSplit(tileSplit(["a", "b", "d"], 1), "c", "left");
  const original = splitRects(tree);
  const swapped = reconcileSplit(tree, ids, ["b", "a", "c", "d"]);
  assert.deepEqual(splitRects(swapped).a, original.b);
  assert.deepEqual(splitRects(swapped).b, original.a);
  const replaced = reconcileSplit(tree, ids, ["a", "b", "new", "d"]);
  assert.deepEqual(splitRects(replaced).new, original.c);
  coversCanvas(reconcileSplit(tree, ids, ["a", "b", "d"]), ["a", "b", "d"]);
  coversCanvas(reconcileSplit(tree, ids, [...ids, "new"]), [...ids, "new"]);
  assert.equal(reconcileSplit(tree, ids, []), null);
});

test("resized groups retain saved proportions when a pane has no measurement", () => {
  const resized = fitSplit(initial, {
    a: { left: 0, top: 0, width: 1, height: 0.6 },
    c: { left: 0, top: 0.6, width: 0.7, height: 0.4 },
    d: { left: 0.7, top: 0.6, width: 0.3, height: 0.4 },
  });
  assert.equal(resized.ratio, 0.6);
  assert.equal(resized.first.ratio, 0.5, "The unmeasured branch retains its saved ratio");
  assert.equal(resized.second.ratio, 0.7);
  const visible = reconcileSplit(resized, [], ["a", "c", "d"]);
  assert.deepEqual(splitRects(visible).a, { left: 0, top: 0, width: 1, height: 0.6 });
});

test("snapping uses the current resized proportions of unaffected panes", () => {
  const resized = fitSplit(initial, {
    a: { left: 0, top: 0, width: 0.7, height: 0.6 },
    b: { left: 0.7, top: 0, width: 0.3, height: 0.6 },
    c: { left: 0, top: 0.6, width: 0.7, height: 0.4 },
    d: { left: 0.7, top: 0.6, width: 0.3, height: 0.4 },
  });
  const next = insertSplit(resized, "new", "left");
  coversCanvas(next, [...ids, "new"]);
  const rects = splitRects(next);
  assert.ok(Math.abs(rects.c.width / rects.d.width - 7 / 3) < 1e-9);
});

test("stored layouts validate shape, unique IDs and finite ratios", () => {
  assert.deepEqual(readLayouts(JSON.parse(JSON.stringify({ terminal: initial }))), {
    terminal: initial,
  });
  for (const value of [null, [], "wrong"]) assert.deepEqual(readLayouts(value), {});
  for (const ratio of [0, 1, Infinity, NaN, "0.5"]) {
    assert.deepEqual(readLayouts({ bad: { axis: "columns", first: "a", second: "b", ratio } }), {});
  }
  assert.deepEqual(readLayouts({ bad: { axis: "rows", first: "a", second: "a", ratio: 0.5 } }), {});
  const degenerate = { axis: "columns", first: "a", second: "b", ratio: 1e-300 };
  assert.ok(paneGrid(degenerate, ["a", "b"], 1).cells.every((cell) => cell.span > 0));
});

test("drop targets distinguish edges, corners, margins and pane centers", () => {
  assert.equal(dropEdge(1, 50, 100, 100), "left");
  assert.equal(dropEdge(99, 50, 100, 100), "right");
  assert.equal(dropEdge(50, 1, 100, 100), "top");
  assert.equal(dropEdge(50, 99, 100, 100), "bottom");
  assert.equal(dropEdge(-20, 50, 100, 100), "left");
  assert.equal(dropEdge(50, 50, 100, 100), null);
  assert.equal(dropEdge(5, 10, 20, 20), "left");
});
