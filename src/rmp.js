/**
 * RateMyProfessors public GraphQL client — on-demand only.
 *
 * Data reality (verified 2026-12-24): RMP has no official public API.
 * Its own website calls POST https://www.ratemyprofessors.com/graphql
 * with the public header `Authorization: Basic dGVzdDp0ZXN0` (test:test).
 * This client makes small, cached, rate-limited lookups for one school /
 * professor at a time — never bulk scraping. Respect RMP's Terms of
 * Service; data © RateMyProfessors / its users, attribution required.
 */

export const RMP_ENDPOINT = "https://www.ratemyprofessors.com/graphql";
export const ATTRIBUTION =
  "Data: RateMyProfessors (ratemyprofessors.com), unofficial endpoint, on-demand lookup. Not affiliated with RateMyProfessors.";
export const TOS_NOTE =
  "Unofficial endpoint; may break or be blocked. Use for personal research, cache aggressively, do not mass-scrape or republish datasets. Check RMP Terms before commercial use.";

// PittRank weighted score: Bayesian shrinkage toward prior mean 3.7, prior n=10.
// A 5.0 from 2 ratings ranks below a 4.6 from 300 — as it should.
export const PRIOR_MEAN = 3.7;
export const PRIOR_N = 10;
export function weightedScore(avgRating, numRatings) {
  const n = numRatings || 0;
  if (!n || avgRating == null) return null;
  return Math.round(((avgRating * n + PRIOR_MEAN * PRIOR_N) / (n + PRIOR_N)) * 1000) / 1000;
}

export function schoolNodeId(legacyId) {
  return Buffer.from(`School-${legacyId}`).toString("base64");
}

const cache = new Map();
const CACHE_TTL_MS = 1000 * 60 * 60 * 24; // 24h
let lastCallAt = 0;
const MIN_INTERVAL_MS = 350; // polite pacing, ~3 req/s max

export function _clearCache() { cache.clear(); }

export async function graphql(query, variables, deps = {}) {
  const fetchImpl = deps.fetchImpl || fetch;
  const key = JSON.stringify([query, variables]);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.data;
  const wait = Math.max(0, MIN_INTERVAL_MS - (Date.now() - lastCallAt));
  if (wait && !deps.fetchImpl) await new Promise((r) => setTimeout(r, wait));
  lastCallAt = Date.now();
  const res = await fetchImpl(RMP_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Basic dGVzdDp0ZXN0",
      "User-Agent": "profrank-mcp/0.1 (+https://github.com/hunnerchristian4-rgb/profrank)",
    },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`RateMyProfessors returned HTTP ${res.status}`);
  const json = await res.json();
  if (json.errors?.length) throw new Error(`RateMyProfessors GraphQL: ${json.errors[0].message}`);
  cache.set(key, { at: Date.now(), data: json.data });
  return json.data;
}

const SCHOOL_FIELDS = "id legacyId name city state numRatings avgRating";
const TEACHER_FIELDS =
  "id legacyId firstName lastName department numRatings avgRating avgDifficulty wouldTakeAgainPercent school { legacyId name }";

export function normalizeProfessor(node) {
  return {
    name: `${node.firstName} ${node.lastName}`,
    department: node.department || null,
    school: node.school?.name || null,
    avgRating: node.avgRating,
    avgDifficulty: node.avgDifficulty,
    wouldTakeAgainPercent:
      node.wouldTakeAgainPercent != null && node.wouldTakeAgainPercent >= 0
        ? Math.round(node.wouldTakeAgainPercent * 10) / 10
        : null,
    numRatings: node.numRatings,
    weightedScore: weightedScore(node.avgRating, node.numRatings),
    url: `https://www.ratemyprofessors.com/professor/${node.legacyId}`,
    legacyId: node.legacyId,
  };
}

export async function searchSchools(text, { limit = 10 } = {}, deps = {}) {
  const data = await graphql(
    `query($q: SchoolSearchQuery!, $n: Int!) { newSearch { schools(query: $q, first: $n) { resultCount edges { node { ${SCHOOL_FIELDS} } } } } }`,
    { q: { text }, n: Math.min(limit, 50) },
    deps
  );
  const conn = data.newSearch.schools;
  return {
    total: conn.resultCount ?? conn.edges.length,
    schools: conn.edges.map(({ node }) => ({
      ...node,
      url: `https://www.ratemyprofessors.com/school/${node.legacyId}`,
    })),
    attribution: ATTRIBUTION,
  };
}

// RMP's connection accepts large pages (verified 2026-12-26: first=1000
// returns 1000 edges) and standard Relay cursor pagination via
// pageInfo { hasNextPage endCursor } + after. Page at 1000 so even a
// 5,000-professor school is ~5 polite, cached requests — not 50.
export const PAGE_SIZE = 1000;
// Safety cap so a pathological school can't loop forever; far above any
// real school's professor count. Callers can lower it via maxPool.
export const MAX_POOL = 20000;

export async function searchProfessors(text, { schoolLegacyId, limit = 20 } = {}, deps = {}) {
  const query = { text };
  if (schoolLegacyId) query.schoolID = schoolNodeId(schoolLegacyId);
  const wanted = limit === Infinity ? MAX_POOL : Math.max(0, limit);
  const professors = [];
  const seen = new Set();
  let after = null;
  let total = null;
  let pages = 0;
  while (professors.length < wanted) {
    const n = Math.min(PAGE_SIZE, wanted - professors.length);
    const data = await graphql(
      `query($q: TeacherSearchQuery!, $n: Int!, $after: String) { newSearch { teachers(query: $q, first: $n, after: $after) { resultCount pageInfo { hasNextPage endCursor } edges { cursor node { ${TEACHER_FIELDS} } } } } }`,
      { q: query, n, after },
      deps
    );
    const conn = data.newSearch.teachers;
    pages += 1;
    total = conn.resultCount ?? total;
    for (const { node } of conn.edges) {
      if (seen.has(node.legacyId)) continue; // guard against overlapping pages
      seen.add(node.legacyId);
      professors.push(normalizeProfessor(node));
    }
    const next = conn.pageInfo?.endCursor;
    if (!conn.pageInfo?.hasNextPage || !next || next === after || conn.edges.length === 0) break;
    after = next;
    if (total != null && professors.length >= total) break;
  }
  return {
    total: total ?? professors.length,
    fetched: professors.length,
    pages,
    truncated: total != null && professors.length < total && professors.length >= wanted,
    professors,
    attribution: ATTRIBUTION,
  };
}

/**
 * Rank professors at one school, optionally for one course.
 * Fetches EVERY professor at the school via cursor pagination
 * (1000/page, cached, rate-limited; safety cap MAX_POOL) so department
 * rankings are complete, not limited to the first 100 search results.
 * Course filtering uses each professor's rating class tags via a
 * per-professor lookup capped at 30 checks (on-demand, cached).
 */
export async function rankProfessors(
  { schoolLegacyId, course, department, limit = 25, minRatings = 3, maxPool = MAX_POOL } = {},
  deps = {}
) {
  if (!schoolLegacyId) throw new Error("schoolLegacyId required (use search_schools first)");
  const { professors, total, fetched, pages, truncated } = await searchProfessors("", {
    schoolLegacyId,
    limit: maxPool,
  }, deps);
  let pool = professors.filter((p) => p.numRatings >= minRatings && p.weightedScore != null);
  if (department) {
    const d = department.toLowerCase();
    pool = pool.filter((p) => (p.department || "").toLowerCase().includes(d));
  }
  pool.sort((a, b) => b.weightedScore - a.weightedScore);
  if (course) {
    const wanted = course.replace(/\s+/g, "").toUpperCase();
    const checked = [];
    // Highest-weighted first, so the 30 per-professor course checks
    // cover the professors most likely to top the ranking.
    for (const p of pool.slice(0, 30)) {
      const courses = await professorCourses(p.legacyId, deps).catch(() => []);
      if (courses.some((c) => c.replace(/\s+/g, "").toUpperCase() === wanted)) {
        checked.push({ ...p, course });
      }
    }
    pool = checked;
  }
  return {
    schoolLegacyId,
    course: course || null,
    department: department || null,
    formula: `weighted = (avgRating*n + ${PRIOR_MEAN}*${PRIOR_N}) / (n + ${PRIOR_N})`,
    pool: {
      totalProfessors: total,
      fetched,
      pages,
      eligible: pool.length,
      complete: !truncated,
    },
    ranked: pool.slice(0, limit).map((p, i) => ({ rank: i + 1, ...p })),
    attribution: ATTRIBUTION,
    note: course
      ? "Ranked over every professor at this school (cursor-paginated); course match from rating class tags checked for the 30 highest-weighted eligible professors; small samples excluded by minRatings."
      : truncated
        ? `Ranked over ${fetched} of ${total} professors at this school (safety cap reached).`
        : `Ranked over all ${fetched} professors at this school (cursor-paginated, ${pages} page${pages === 1 ? "" : "s"}).`,
  };
}

export async function professorCourses(legacyId, deps = {}) {
  const id = Buffer.from(`Teacher-${legacyId}`).toString("base64");
  const data = await graphql(
    `query($id: ID!) { node(id: $id) { ... on Teacher { courseCodes { courseName courseCount } } } }`,
    { id },
    deps
  );
  return (data.node?.courseCodes || []).map((c) => c.courseName);
}

export async function compareProfessors(names, { schoolLegacyId } = {}, deps = {}) {
  const results = [];
  for (const name of names.slice(0, 10)) {
    const { professors } = await searchProfessors(name, { schoolLegacyId, limit: 5 }, deps);
    results.push(professors[0] || { name, found: false });
  }
  results.sort((a, b) => (b.weightedScore ?? -1) - (a.weightedScore ?? -1));
  return { compared: results, attribution: ATTRIBUTION };
}
