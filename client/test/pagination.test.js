import assert from "node:assert/strict";
import test from "node:test";
import { PAGE_SIZES, paginate } from "../src/utils/pagination.js";

const rows = Array.from({ length: 45 }, (_, index) => index + 1);

test("pages cover every record once and report the range", () => {
  assert.deepEqual(PAGE_SIZES, [10, 25, 50]);
  const first = paginate(rows, 1, 10);
  assert.deepEqual([first.from, first.to, first.total, first.pages], [1, 10, 45, 5]);
  const last = paginate(rows, 5, 10);
  assert.deepEqual([last.from, last.to, last.pageItems.length], [41, 45, 5]);
  for (const size of PAGE_SIZES) {
    const all = [];
    for (let page = 1; page <= paginate(rows, 1, size).pages; page += 1) all.push(...paginate(rows, page, size).pageItems);
    assert.deepEqual(all, rows);
  }
});

test("a page that no longer exists falls back to a valid one", () => {
  assert.equal(paginate(rows, 99, 10).page, 5);
  assert.equal(paginate(rows, 0, 10).page, 1);
  assert.deepEqual(paginate([], 3, 10), { pageItems: [], page: 1, pages: 1, size: 10, total: 0, from: 0, to: 0 });
});
