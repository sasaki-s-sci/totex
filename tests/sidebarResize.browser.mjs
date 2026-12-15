import assert from "node:assert/strict";
import { installCanvasNative } from "./fixtures/canvas-native.mjs";

/** Real sidebars, editor, terminal and iframe; only native IPC is replaced. */
export async function verifySidebarResize(page, base = "http://127.0.0.1:18422") {
  await installCanvasNative(page);
  await page.addInitScript(() => {
    if (window.top !== window) return;
    const tiny = location.search.includes("tiny-widths");
    localStorage.setItem("totex.panel.width", tiny ? "5" : "420");
    localStorage.setItem("totex.sidebarWidth", tiny ? "5" : "288");
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  const editor = page.getByRole("textbox", { name: "note.txt", exact: true });
  const terminal = page.locator('[data-terminal="terminal-one"] .xterm-helper-textarea');
  const panel = (id) => page.locator(`#${id}`);
  const grip = (id) => panel(id).getByRole("separator", { name: "Width", exact: true });
  const width = (id) =>
    panel(id).evaluate((node) => Number.parseFloat(getComputedStyle(node).width));
  const focused = (node) => node.evaluate((node) => document.activeElement === node);
  const reset = async (query = "") => {
    await page.goto(
      `${base}/tests/fixtures/pages.html?canvas&grouped&mixed&terminal-resize${query}`,
    );
    await editor.waitFor();
    await terminal.waitFor();
    await page.locator('[data-canvas-pane="live"] iframe').waitFor();
  };
  const start = async (id, y = 750) => {
    const box = await grip(id).boundingBox();
    const x = box.x + box.width / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    return x;
  };
  const released = async (id, expected) => {
    assert.equal(await grip(id).evaluate((node) => node.hasPointerCapture(1)), false);
    await page.mouse.move(850, 700);
    assert.equal(await width(id), expected, "A released drag cannot resize on later pointer moves");
    assert.equal(await page.evaluate(() => document.body.style.userSelect), "");
  };

  await reset();
  for (const id of ["folder-sidebar", "cli-sidebar"]) {
    const direction = id === "folder-sidebar" ? 1 : -1;
    for (const input of [editor, terminal]) {
      await input.focus();
      const before = await width(id);
      const x = await start(id);
      assert.equal(await focused(input), true, "Grabbing either sidebar preserves typing focus");
      await page.mouse.move(x + direction * 24, 750, { steps: 6 });
      await page.mouse.up();
      assert.equal(await width(id), before + 24);
      assert.equal(await focused(input), true, "Releasing either sidebar preserves typing focus");
      await released(id, before + 24);
    }

    await grip(id).focus();
    const before = await width(id);
    await page.keyboard.press("ArrowRight");
    assert.equal(await width(id), before + direction * 16);
    await page.keyboard.press("ArrowLeft");
    assert.equal(await width(id), before);
    assert.equal(await focused(grip(id)), true, "Keyboard resizing keeps the separator focused");
  }

  for (const id of ["folder-sidebar", "cli-sidebar"]) {
    await reset();
    await editor.focus();
    const before = await width(id);
    const frame = await page.locator('[data-canvas-pane="live"] iframe').first().boundingBox();
    const destination = { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 };
    await start(id, destination.y);
    assert.equal(
      await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.tagName, destination),
      "IFRAME",
      "The next pointer move crosses the embedded page, outside the sidebar",
    );
    await page.mouse.move(destination.x, destination.y);
    await page.mouse.up();
    const after = await width(id);
    assert.ok(after > before, "Dragging across the iframe still resizes the sidebar");
    await released(id, after);
    assert.equal(await focused(editor), true);
  }

  for (const id of ["folder-sidebar", "cli-sidebar"]) {
    for (const ending of ["pointercancel", "lostpointercapture", "blur", "buttons", "outside"]) {
      await reset();
      await terminal.focus();
      const x = await start(id);
      await page.mouse.move(x + 24, 750);
      const before = await width(id);
      if (ending === "outside") {
        await page.mouse.move(x + 24, -40);
        await page.mouse.up();
      } else if (ending === "lostpointercapture") {
        await grip(id).evaluate((node) => node.releasePointerCapture(1));
      } else if (ending === "blur") {
        await page.evaluate(() => window.dispatchEvent(new Event("blur")));
      } else {
        await grip(id).dispatchEvent(ending === "buttons" ? "pointermove" : ending, {
          pointerId: 1,
          isPrimary: true,
          buttons: 0,
        });
      }
      await page.mouse.move(x + 80, 750);
      await page.mouse.up();
      assert.equal(await width(id), before, `${ending} ends resizing immediately`);
      await released(id, before);
      assert.equal(await focused(terminal), true, `${ending} preserves terminal focus`);
    }
  }

  await reset();
  await editor.focus();
  const left = await width("folder-sidebar");
  const box = await grip("folder-sidebar").boundingBox();
  await page.mouse.move(box.x + box.width / 2, 750);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(box.x + 60, 750);
  await page.mouse.up({ button: "right" });
  assert.equal(await width("folder-sidebar"), left, "Only the primary button starts resizing");

  const center = () =>
    page
      .locator("main")
      .first()
      .evaluate((node) => node.getBoundingClientRect().width);
  const fill = async (id) => {
    await start(id);
    await page.mouse.move(id === "folder-sidebar" ? 1440 : 0, 750);
    await page.mouse.up();
    assert.equal(await center(), 0);
  };

  await reset();
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.waitForFunction(() => localStorage.getItem("totex.panel.width") === "350");
  assert.equal(await width("folder-sidebar"), 240);
  assert.equal(await width("cli-sidebar"), 350);
  await page.setViewportSize({ width: 1440, height: 900 });
  assert.equal(await width("folder-sidebar"), 240);
  assert.equal(await width("cli-sidebar"), 350);

  for (const [id, other] of [
    ["folder-sidebar", "cli-sidebar"],
    ["cli-sidebar", "folder-sidebar"],
  ]) {
    await reset();
    const oppositeWidth = await width(other);
    await fill(id);
    assert.equal(await width(id), 1440 - oppositeWidth);
    assert.equal(await width(other), oppositeWidth, "Dragging one side keeps the other in place");
    for (const side of [id, other]) {
      assert.ok(
        await grip(side).evaluate((node) => {
          const box = node.getBoundingClientRect();
          return node === document.elementFromPoint(box.x + box.width / 2, 750);
        }),
        "Both grips accept pointer input at their shared edge",
      );
    }
    await grip(id).focus();
    const expand = id === "folder-sidebar" ? "ArrowRight" : "ArrowLeft";
    await page.keyboard.press(expand);
    assert.equal(await width(id), 1440 - oppositeWidth);
    await page.keyboard.press(expand === "ArrowRight" ? "ArrowLeft" : "ArrowRight");
    assert.equal(await center(), 16);
  }

  await fill("cli-sidebar");
  for (const narrow of [901, 460]) {
    await page.setViewportSize({ width: narrow, height: 900 });
    await page.waitForFunction(() =>
      [
        ["folder-sidebar", "totex.sidebarWidth"],
        ["cli-sidebar", "totex.panel.width"],
      ].every(([id, key]) => {
        const actual = document.getElementById(id).getBoundingClientRect().width;
        return Math.abs(actual - Number(localStorage.getItem(key))) < 0.02;
      }),
    );
    assert.equal(await center(), 0);
    const left = await width("folder-sidebar");
    const right = await width("cli-sidebar");
    assert.ok(left > 0 && right > 0 && Math.abs(left + right - narrow) < 0.02);
    await page.setViewportSize({ width: 1440, height: 900 });
    assert.equal(await width("folder-sidebar"), left);
    assert.equal(await width("cli-sidebar"), right);
    assert.equal(await center(), 1440 - narrow);
    if (narrow === 901) await fill("cli-sidebar");
  }

  // Even if the webview temporarily shrinks below the window minimum, both panels recover.
  for (const narrow of [350, 10]) {
    await page.setViewportSize({ width: narrow, height: 900 });
    const left = await width("folder-sidebar");
    const right = await width("cli-sidebar");
    assert.ok(left > 0 && right > 0 && Math.abs(left + right - narrow) < 0.02);
    assert.equal(
      await terminal.evaluate((input) => input.closest("[data-terminal]").clientWidth),
      260,
      "Transient widths cannot reflow the terminal into a few columns",
    );
    await grip("cli-sidebar").press("ArrowRight");
    await page.setViewportSize({ width: 1440, height: 900 });
    assert.equal(await width("folder-sidebar"), 200);
    assert.equal(await width("cli-sidebar"), 260);
    assert.deepEqual(
      await page.evaluate(() => [
        localStorage.getItem("totex.sidebarWidth"),
        localStorage.getItem("totex.panel.width"),
      ]),
      ["200", "260"],
    );
  }
  await reset("&tiny-widths");
  assert.equal(await width("folder-sidebar"), 200, "Recover a collapsed saved folder width");
  assert.equal(await width("cli-sidebar"), 260, "Recover a collapsed saved terminal width");

  for (const [id, hide, show] of [
    ["folder-sidebar", "Hide page sidebar", "Show page sidebar"],
    ["cli-sidebar", "Collapse root folders", "Expand root folders"],
  ]) {
    await reset();
    await page.getByRole("button", { name: hide, exact: true }).click();
    await fill(id);
    assert.equal(await width(id), 1440);
    await page.getByRole("button", { name: show, exact: true }).click();
    assert.equal(await center(), 0);
    assert.ok(
      Math.abs((await width("folder-sidebar")) + (await width("cli-sidebar")) - 1440) < 0.02,
    );
  }
  return "Sidebar focus, captured drag, full-width expansion, independent grips and retained widths after window contraction";
}
