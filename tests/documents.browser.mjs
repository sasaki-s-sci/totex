import assert from "node:assert/strict";

/** Run against Vite with a Playwright page; the fixture also exercises StrictMode cleanup. */
export async function verifyDocuments(page, base = "http://127.0.0.1:18422") {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${base}/tests/fixtures/documents.html`);
  const pdf = page.getByRole("region", { name: "PDF", exact: true });
  const dxf = page.getByRole("region", { name: "DXF", exact: true });
  await pdf.getByRole("img", { name: "sample.pdf — 1" }).waitFor();
  await page.waitForFunction(() => !document.querySelector('[role="status"]'));
  assert.equal(
    await pdf.getByRole("img", { name: "sample.pdf — 1" }).evaluate((canvas) => {
      const pixels = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
      return pixels.some((value, index) => index % 4 !== 3 && value < 100);
    }),
    true,
  );
  const scroller = pdf.locator(".file-preview__pdf-scroll");
  const next = pdf.getByRole("button", { name: "Next page" });
  const previous = pdf.getByRole("button", { name: "Previous page" });
  const first = pdf.getByRole("img", { name: "sample.pdf — 1" });
  const bounds = await pdf.boundingBox();
  assert.deepEqual(await scroller.boundingBox(), bounds, "The PDF fills its pane without a header");
  assert.deepEqual(await dxf.locator(".file-preview__dxf").boundingBox(), await dxf.boundingBox());
  const tools = pdf.locator(".file-preview__document-tools");
  const visible = () =>
    next.evaluate((button) => {
      for (let node = button; node; node = node.parentElement) {
        if (getComputedStyle(node).opacity === "0") return false;
      }
      return true;
    });
  await scroller.hover();
  assert.equal(await visible(), false);
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height - 12);
  assert.equal(await visible(), true, "The lower edge reveals the controls");
  assert.deepEqual(await scroller.boundingBox(), bounds, "The controls do not shift the page");
  await page.mouse.move(0, 0);
  await next.focus();
  assert.equal(await visible(), true, "Keyboard focus reveals the same controls");
  assert.ok((await tools.boundingBox()).y > bounds.y + bounds.height / 2);
  await scroller.focus();
  await scroller.hover();
  await page.mouse.wheel(0, Math.ceil((await first.boundingBox()).height) + 40);
  await pdf.getByText("2 / 4", { exact: true }).waitFor();
  const words = pdf.getByText("Second page", { exact: true });
  assert.ok(
    await words.evaluate((word) => {
      const bounds = word.closest(".file-preview__pdf-scroll").getBoundingClientRect();
      const text = word.getBoundingClientRect();
      return text.top >= bounds.top && text.bottom <= bounds.bottom;
    }),
    "Wheel scrolling brings the selectable text of the next page into view",
  );
  await words.dblclick();
  assert.match(await page.evaluate(() => getSelection()?.toString()), /Second|page/);
  await page.mouse.wheel(0, 4000);
  await page.waitForFunction(() => document.querySelector('[aria-label="Next page"]').disabled);
  await pdf.getByRole("img", { name: "sample.pdf — 4" }).waitFor();
  assert.equal(await first.count(), 0, "Distant pages release their canvases");
  await page.mouse.wheel(0, -4000);
  await page.waitForFunction(() => document.querySelector('[aria-label="Previous page"]').disabled);
  assert.equal(await next.isEnabled(), true);
  await tools.hover();
  await next.click();
  const second = pdf.getByRole("img", { name: "sample.pdf — 2" });
  await second.waitFor();
  await pdf.getByText("2 / 4", { exact: true }).waitFor();
  assert.equal(await previous.isEnabled(), true);
  await page.waitForFunction(() => !document.querySelector('[role="status"]'));
  const width = await second.evaluate((canvas) => canvas.style.width);
  await pdf.getByRole("button", { name: "Zoom in", exact: true }).click();
  await page.waitForFunction(
    (previous) => document.querySelector('[aria-label="sample.pdf — 2"]').style.width !== previous,
    width,
  );
  assert.equal(
    await pdf.getByText("2 / 4", { exact: true }).count(),
    1,
    "Zoom keeps the page being read",
  );
  await pdf.getByRole("button", { name: "Fit to width" }).click();
  await page.waitForFunction(
    (previous) => document.querySelector('[aria-label="sample.pdf — 2"]').style.width === previous,
    width,
  );
  assert.equal(await dxf.locator("canvas").count(), 1);
  assert.equal(await dxf.getByRole("button", { name: "Fit to view" }).isEnabled(), true);
  const drawing = dxf.locator("canvas");
  const beforeZoom = await drawing.screenshot();
  await drawing.hover();
  await page.mouse.wheel(0, -200);
  const afterZoom = await drawing.screenshot();
  assert.equal(beforeZoom.equals(afterZoom), false, "DXF zoom changes the drawing");
  const box = await drawing.boundingBox();
  if (!box) throw new Error("Missing DXF canvas");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 30, { steps: 5 });
  await page.mouse.up();
  assert.equal(afterZoom.equals(await drawing.screenshot()), false, "DXF pan changes the drawing");
  await dxf.getByRole("button", { name: "Fit to view" }).click();
  await dxf.evaluate((element) => {
    element.style.width = "420px";
  });
  await page.waitForFunction(
    () => document.querySelector(".file-preview__dxf canvas").style.width === "420px",
  );
  await page.getByRole("button", { name: "Toggle viewers" }).click();
  assert.equal(await page.locator("canvas").count(), 0);
  await page.getByRole("button", { name: "Toggle viewers" }).click();
  await page.waitForFunction(
    () =>
      document.querySelector('[aria-label="sample.pdf — 1"]') &&
      document.querySelector(".file-preview__dxf canvas") &&
      !document.querySelector('[role="status"]'),
  );
  await page.getByRole("button", { name: "Toggle broken" }).click();
  await pdf.getByRole("alert").waitFor();
  assert.equal(errors.length, 0, errors.join("\n"));
}
