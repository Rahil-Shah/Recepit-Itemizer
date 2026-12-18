import test from "node:test";
import assert from "node:assert/strict";
import { loadReceiptRing } from "./helpers/load-bundle.mjs";
import { createFakeDocument } from "./helpers/fake-dom.mjs";

function setup() {
  const document = createFakeDocument();
  // The legend colours its swatches through element.style.
  const create = document.createElement;
  document.createElement = (tag) => Object.assign(create(tag), { style: {} });
  const { ReceiptRing } = loadReceiptRing({ document });
  return { ReceiptRing, document };
}

const sum = (values) => values.reduce((total, value) => total + value, 0);

test("drawn spans lift a small slice to the minimum and still fill the circle", () => {
  const { ReceiptRing } = setup();
  const total = 11660.41;
  const fractions = [10000 / total, 1243.1 / total, 417.31 / total];
  const spans = ReceiptRing.UI.BudgetRingView.drawnSpans(fractions, 672.3, 35);

  assert.ok(spans.every((span) => span >= 35 - 1e-9), `every span is at least the minimum: ${spans}`);
  assert.ok(Math.abs(sum(spans) - 672.3) < 1e-9, "the spans add up to the circle");
  assert.ok(spans[0] > spans[1] && spans[1] > spans[2], "the order of sizes is kept");
});

test("drawn spans leave slices alone when none is below the minimum", () => {
  const { ReceiptRing } = setup();
  const spans = ReceiptRing.UI.BudgetRingView.drawnSpans([0.5, 0.3, 0.2], 600, 35);
  assert.deepEqual(spans, [300, 180, 120]);
});

test("a small slice draws as an arc, never as a lone dot on its neighbours", () => {
  const { ReceiptRing, document } = setup();
  const view = new ReceiptRing.UI.BudgetRingView(new ReceiptRing.Services.CurrencyFormatService());
  // The fake DOM has no replaceChildren; render only ever empties with it.
  const emptyable = () => Object.assign(document.createElement("div"), { replaceChildren() { this.children = []; } });
  const ring = emptyable();
  const legend = emptyable();
  view.render(ring, legend, {
    month: "2026-11",
    total: 11660.41,
    categories: [
      { category: "Other", amount: 10000, color: "#a8a497" },
      { category: "Home", amount: 1243.1, color: "#4a7f9c" },
      { category: "Health", amount: 220.11, color: "#d36b8a" },
      { category: "Dining", amount: 197.2, color: "#e07a4f" }
    ]
  });

  const svg = ring.children[0];
  const slices = svg.children.filter((child) => (child.getAttribute("class") ?? "").includes("budget-ring-slice"));
  assert.equal(slices.length, 3, "Health and Dining share the smaller-categories slice");
  for (const slice of slices) {
    const length = Number(slice.getAttribute("stroke-dasharray").split(" ")[0]);
    assert.ok(length >= 8 - 1e-9, `${slice.textContent} is drawn as an arc (${length})`);
  }
});
