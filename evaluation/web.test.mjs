import { test } from "node:test";
import assert from "node:assert/strict";
import { rank } from "../web/rank.mjs";
const pages = [
  "How We Retain Information\n10% of what we READ\n20% of what we HEAR",
  "The budget was approved. Travel costs are capped at $75.",
].map((text, i) => ({ text, page: i + 1 }));
test("selects the reading row over a table heading", () => {
  assert.equal(
    rank(pages, "How much information do we retain from what we read?")[0]
      .answer,
    "10% of what we READ",
  );
});
test("extracts only the relevant sentence with citation", () => {
  const hit = rank(pages, "What is the travel cost cap?")[0];
  assert.equal(hit.page, 2);
  assert.equal(hit.answer, "Travel costs are capped at $75.");
});
test("unrelated questions have no matches", () =>
  assert.deepEqual(rank(pages, "Who discovered Neptune?"), []));
