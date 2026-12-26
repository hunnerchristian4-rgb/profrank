import { test } from "node:test";
import assert from "node:assert/strict";
import { weightedScore, schoolNodeId, searchSchools, rankProfessors, _clearCache } from "../src/rmp.js";
import { callTool, TOOL_NAMES } from "../src/tools.js";
import { handleMessage } from "../src/server.js";

test("weighted score shrinks small samples (PittRank formula)", () => {
  assert.equal(weightedScore(5.0, 2), 3.917); // (10+37)/12
  assert.ok(weightedScore(4.6, 300) > weightedScore(5.0, 2));
  assert.equal(weightedScore(4.0, 0), null);
});

test("school node id is base64 School-<id>", () => {
  assert.equal(Buffer.from(schoolNodeId(1247), "base64").toString(), "School-1247");
});

function mockFetch(routes) {
  return async (url, opts) => {
    const { query, variables } = JSON.parse(opts.body);
    for (const [match, data] of routes) {
      if (query.includes(match)) {
        return { ok: true, json: async () => ({ data: typeof data === "function" ? data(variables) : data }) };
      }
    }
    throw new Error("unmocked " + query);
  };
}

const teacher = (firstName, lastName, avgRating, numRatings, legacyId, department = "CS") => ({
  node: { firstName, lastName, avgRating, avgDifficulty: 3, wouldTakeAgainPercent: 80, numRatings, legacyId, department, school: { legacyId: 1247, name: "University of Pittsburgh" } },
});

test("search_schools normalizes + attribution", async () => {
  _clearCache();
  const fetchImpl = mockFetch([["schools(query", {
    newSearch: { schools: { resultCount: 1, edges: [{ node: { id: "U2Nob29sLTEyNDc=", legacyId: 1247, name: "University of Pittsburgh", city: "Pittsburgh", state: "PA", numRatings: 743, avgRating: 0 } }] } },
  }]]);
  const r = await searchSchools("Pittsburgh", {}, { fetchImpl });
  assert.equal(r.schools[0].legacyId, 1247);
  assert.match(r.attribution, /RateMyProfessors/);
});

test("rank_professors sorts by weighted, filters minRatings + course", async () => {
  _clearCache();
  const fetchImpl = mockFetch([
    ["teachers(query", {
      newSearch: { teachers: { resultCount: 3, edges: [
        teacher("New", "Star", 5.0, 2, 1),
        teacher("Vet", "Pro", 4.6, 300, 2),
        teacher("Mid", "Prof", 4.0, 50, 3),
      ] } },
    }],
    ["courseCodes", (v) => ({
      node: { courseCodes: [{ courseName: Buffer.from(v.id, "base64").toString() === "Teacher-2" ? "CS0445" : "CS0007", courseCount: 10 }] },
    })],
  ]);
  const all = await rankProfessors({ schoolLegacyId: 1247 }, { fetchImpl });
  assert.deepEqual(all.ranked.map((p) => p.name), ["Vet Pro", "Mid Prof"]); // 2-rating excluded
  const course = await rankProfessors({ schoolLegacyId: 1247, course: "CS 0445" }, { fetchImpl });
  assert.deepEqual(course.ranked.map((p) => p.name), ["Vet Pro"]);
});

test("rank_professors paginates past the first 100 (cursor)", async () => {
  _clearCache();
  // 2,500 professors over 3 pages at PAGE_SIZE=1000; the best Chemistry
  // professor sits on page 3, invisible to the old one-page version.
  const all = Array.from({ length: 2500 }, (_, i) =>
    teacher(`Prof${i}`, "X", 3.0, 10, 1000 + i, i === 2499 ? "Chemistry" : "History"));
  all[2499] = teacher("Deep", "Page", 4.9, 500, 9999, "Chemistry");
  const fetchImpl = mockFetch([
    ["teachers(query", (v) => {
      const start = v.after ? Number(Buffer.from(v.after, "base64").toString().split(":")[1]) + 1 : 0;
      const slice = all.slice(start, start + v.n);
      const end = start + slice.length - 1;
      return { newSearch: { teachers: {
        resultCount: all.length,
        pageInfo: { hasNextPage: end < all.length - 1, endCursor: Buffer.from(`arrayconnection:${end}`).toString("base64") },
        edges: slice.map((e, i) => ({ cursor: Buffer.from(`arrayconnection:${start + i}`).toString("base64"), ...e })),
      } } };
    }],
  ]);
  const r = await rankProfessors({ schoolLegacyId: 1247, department: "Chemistry" }, { fetchImpl });
  assert.equal(r.pool.totalProfessors, 2500);
  assert.equal(r.pool.fetched, 2500);
  assert.equal(r.pool.pages, 3);
  assert.equal(r.pool.complete, true);
  assert.deepEqual(r.ranked.map((p) => p.name), ["Deep Page"]);
});

test("MCP tools/list + call roundtrip", async () => {
  const list = await handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/list" });
  assert.deepEqual(list.result.tools.map((t) => t.name), TOOL_NAMES);
  assert.equal(TOOL_NAMES.length, 5);
  await assert.rejects(() => callTool("nope"), /Unknown tool/);
});
