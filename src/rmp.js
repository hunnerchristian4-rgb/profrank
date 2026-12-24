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

export async function searchProfessors(text, { schoolLegacyId, limit = 20 } = {}, deps = {}) {
  const query = { text };
  if (schoolLegacyId) query.schoolID = schoolNodeId(schoolLegacyId);
  const data = await graphql(
    `query($q: TeacherSearchQuery!, $n: Int!) { newSearch { teachers(query: $q, first: $n) { resultCount edges { node { ${TEACHER_FIELDS} } } } } }`,
    { q: query, n: Math.min(limit, 100) },
    deps
  );
  const conn = data.newSearch.teachers;
  return {
    total: conn.resultCount ?? conn.edges.length,
    professors: conn.edges.map(({ node }) => normalizeProfessor(node)),
    attribution: ATTRIBUTION,
  };
}

/**
 * Rank professors at one school, optionally for one course.
 * Course filtering uses each professor's rating class tags via a
 * per-professor ratings lookup capped at `maxProfessors` (on-demand,
 * cached) — never a whole-school scrape beyond the search page.
 */
export async function rankProfessors(
  { schoolLegacyId, course, department, limit = 25, minRatings = 3 } = {},
  deps = {}
) {
  if (!schoolLegacyId) throw new Error("schoolLegacyId required (use search_schools first)");
  const { professors } = await searchProfessors("", {
    schoolLegacyId,
    limit: 100,
  }, deps);
  let pool = professors.filter((p) => p.numRatings >= minRatings && p.weightedScore != null);
  if (department) {
    const d = department.toLowerCase();
    pool = pool.filter((p) => (p.department || "").toLowerCase().includes(d));
  }
  if (course) {
    const wanted = course.replace(/\s+/g, "").toUpperCase();
    const checked = [];
    for (const p of pool.slice(0, 30)) {
      const courses = await professorCourses(p.legacyId, deps).catch(() => []);
      if (courses.some((c) => c.replace(/\s+/g, "").toUpperCase() === wanted)) {
        checked.push({ ...p, course });
      }
    }
    pool = checked;
  }
  pool.sort((a, b) => b.weightedScore - a.weightedScore);
  return {
    schoolLegacyId,
    course: course || null,
    department: department || null,
    formula: `weighted = (avgRating*n + ${PRIOR_MEAN}*${PRIOR_N}) / (n + ${PRIOR_N})`,
    ranked: pool.slice(0, limit).map((p, i) => ({ rank: i + 1, ...p })),
    attribution: ATTRIBUTION,
    note: course
      ? "Course match from rating class tags among top search results; small samples excluded by minRatings."
      : "Ranked within one search page (100) at this school; refine by department for completeness.",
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
