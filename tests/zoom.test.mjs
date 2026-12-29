import assert from "node:assert/strict";
import { test } from "node:test";
import { paneResizeKey, zoomed, zoomKey } from "../src/lib/zoom.ts";

test("resource zoom accepts Ctrl/Command plus, minus and reset without stealing Alt or composition", () => {
  const event = { key: "+", code: "Equal", ctrlKey: true, metaKey: false, altKey: false };
  for (const key of ["+", "="]) assert.equal(zoomKey({ ...event, key }), 1);
  assert.equal(zoomKey({ ...event, key: ";", code: "Semicolon" }), 1);
  assert.equal(zoomKey({ ...event, ctrlKey: false, key: ";", code: "Semicolon" }, true), null);
  assert.equal(zoomKey({ ...event, ctrlKey: false }, true), 1);
  assert.equal(zoomKey({ ...event, key: "_", code: "Minus" }), null);
  assert.equal(zoomKey({ ...event, key: "-" }), -1);
  assert.equal(zoomKey({ ...event, key: "0" }), 0);
  assert.equal(zoomKey({ ...event, key: "Add", code: "NumpadAdd" }), 1);
  assert.equal(zoomKey({ ...event, key: "Subtract", code: "NumpadSubtract" }), -1);
  assert.equal(zoomKey({ ...event, ctrlKey: false, metaKey: true }), 1);
  for (const change of [{ ctrlKey: false }, { altKey: true }, { isComposing: true }, { key: "a" }])
    assert.equal(zoomKey({ ...event, ...change }), null);
  assert.equal(zoomed(zoomed(1, 1), -1), 1);
  assert.equal(zoomed(1, -1), 0.8);
  assert.equal(zoomed(8, 1), 8);
  assert.equal(zoomed(0.25, -1), 0.25);
  assert.equal(zoomed(8, 0), 1);
});

test("pane resize recognizes shifted US and JIS minus keys separately from zoom", () => {
  const held = { ctrlKey: true, shiftKey: true, metaKey: false, altKey: false };
  for (const [key, code] of [
    ["+", "Equal"],
    ["+", "Semicolon"],
    ["=", "Equal"],
    ["Add", "NumpadAdd"],
  ])
    assert.equal(paneResizeKey({ ...held, key, code }), 1);
  for (const [key, code] of [
    ["_", "Minus"],
    ["=", "Minus"],
    ["-", "Minus"],
    ["Subtract", "NumpadSubtract"],
  ])
    assert.equal(paneResizeKey({ ...held, key, code }), -1);
  for (const skip of [
    { ctrlKey: false },
    { shiftKey: false },
    { altKey: true },
    { isComposing: true },
    { metaKey: true },
  ])
    assert.equal(paneResizeKey({ ...held, key: "_", code: "Minus", ...skip }), null);
});
