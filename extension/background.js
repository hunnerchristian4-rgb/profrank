// ProfRank background service worker.
//
// Single responsibility: answer one professor lookup at a time from the
// content script, with a chrome.storage cache in front of the Rate My
// Professors GraphQL endpoint and a hard rate limit in front of that.
//
// This is deliberately NOT a scraper: no crawling, no pagination, no
// prefetching of names the user has not seen, and repeat lookups for the
// same instructor are served from cache for CACHE_TTL_MS.

const RMP_GRAPHQL_URL = "https://www.ratemyprofessors.com/graphql";
// Public client credential the RMP web app itself sends ("test:test").
// It is not a user credential and grants no account access.
const RMP_AUTH = "Basic dGVzdDp0ZXN0";

const CACHE_PREFIX = "profrank:prof:";
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MIN_REQUEST_INTERVAL_MS = 600; // >=600ms between network calls
const MAX_REQUESTS_PER_MINUTE = 20;

const TEACHER_SEARCH_QUERY = `
  query ProfRankTeacherSearch($text: String!, $schoolID: ID) {
    newSearch {
      teachers(query: { text: $text, schoolID: $schoolID }) {
        edges {
          node {
            id
            legacyId
            firstName
            lastName
            department
            school { name }
            avgRating
            avgDifficulty
            numRatings
            wouldTakeAgainPercent
          }
        }
      }
    }
  }
`;

// --- Rate limiting: serialize network calls through one promise chain. ---
let queue = Promise.resolve();
let lastRequestAt = 0;
let requestTimestamps = [];

function rateLimited(task) {
  const run = async () => {
    const now = Date.now();
    requestTimestamps = requestTimestamps.filter((t) => now - t < 60_000);
    if (requestTimestamps.length >= MAX_REQUESTS_PER_MINUTE) {
      throw new Error("rate-limited: too many lookups this minute");
    }
    const wait = Math.max(0, lastRequestAt + MIN_REQUEST_INTERVAL_MS - now);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastRequestAt = Date.now();
    requestTimestamps.push(lastRequestAt);
    return task();
  };
  // Keep the chain alive even when one lookup fails.
  const result = queue.then(run, run);
  queue = result.catch(() => {});
  return result;
}

function cacheKey(name, school) {
  const norm = (s) => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");
  return `${CACHE_PREFIX}${norm(name)}|${norm(school)}`;
}

async function readCache(key) {
  const stored = await chrome.storage.local.get(key);
  const entry = stored[key];
  if (!entry) return null;
  if (Date.now() - entry.fetchedAt > CACHE_TTL_MS) {
    await chrome.storage.local.remove(key);
    return null;
  }
  return entry.result;
}

async function writeCache(key, result) {
  await chrome.storage.local.set({ [key]: { fetchedAt: Date.now(), result } });
}

function pickBestMatch(edges, name, school) {
  const nodes = (edges || []).map((e) => e.node).filter(Boolean);
  if (!nodes.length) return null;
  const wanted = name.trim().toLowerCase();
  const schoolWanted = String(school || "").trim().toLowerCase();

  const score = (n) => {
    const full = `${n.firstName} ${n.lastName}`.toLowerCase();
    const reversed = `${n.lastName}, ${n.firstName}`.toLowerCase();
    let s = 0;
    if (full === wanted || reversed === wanted) s += 4;
    else if (full.includes(wanted) || wanted.includes(full)) s += 2;
    if (schoolWanted && n.school?.name?.toLowerCase().includes(schoolWanted)) s += 3;
    // Prefer the profile with actual evidence behind it on ties.
    s += Math.min((n.numRatings || 0) / 100, 1);
    return s;
  };
  return [...nodes].sort((a, b) => score(b) - score(a))[0];
}

async function fetchProfessor(name, school, schoolId) {
  const response = await fetch(RMP_GRAPHQL_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: RMP_AUTH,
    },
    body: JSON.stringify({
      query: TEACHER_SEARCH_QUERY,
      variables: { text: name, schoolID: schoolId || null },
    }),
  });
  if (!response.ok) throw new Error(`RMP GraphQL HTTP ${response.status}`);
  const payload = await response.json();
  if (payload.errors?.length) {
    throw new Error(`RMP GraphQL: ${payload.errors[0].message || "unknown error"}`);
  }
  const edges = payload.data?.newSearch?.teachers?.edges;
  const node = pickBestMatch(edges, name, school);
  if (!node) return { found: false, name };

  return {
    found: true,
    name: `${node.firstName} ${node.lastName}`,
    department: node.department || null,
    school: node.school?.name || null,
    avgRating: node.avgRating ?? null,
    avgDifficulty: node.avgDifficulty ?? null,
    numRatings: node.numRatings ?? 0,
    wouldTakeAgainPercent:
      node.wouldTakeAgainPercent != null && node.wouldTakeAgainPercent >= 0
        ? Math.round(node.wouldTakeAgainPercent)
        : null,
    profileUrl: node.legacyId
      ? `https://www.ratemyprofessors.com/professor/${node.legacyId}`
      : null,
    source: "Rate My Professors",
  };
}

async function lookupProfessor({ name, school, schoolId }) {
  const cleanName = String(name || "").trim();
  if (!cleanName) return { ok: false, placeholder: true, error: "empty name" };

  const key = cacheKey(cleanName, school || schoolId);
  const cached = await readCache(key);
  if (cached) return { ok: true, cached: true, result: cached };

  try {
    const result = await rateLimited(() => fetchProfessor(cleanName, school, schoolId));
    await writeCache(key, result);
    return { ok: true, cached: false, result };
  } catch (err) {
    // The badge degrades to a placeholder; a failed lookup never breaks
    // the catalog page and is never retried in a loop.
    return { ok: false, placeholder: true, error: String(err?.message || err) };
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "PROFRANK_LOOKUP") {
    lookupProfessor(message).then(sendResponse);
    return true; // async response
  }
  if (message?.type === "PROFRANK_CLEAR_CACHE") {
    chrome.storage.local.get(null).then(async (all) => {
      const keys = Object.keys(all).filter((k) => k.startsWith(CACHE_PREFIX));
      await chrome.storage.local.remove(keys);
      sendResponse({ ok: true, cleared: keys.length });
    });
    return true;
  }
  if (message?.type === "PROFRANK_CACHE_STATS") {
    chrome.storage.local.get(null).then((all) => {
      const entries = Object.entries(all).filter(([k]) => k.startsWith(CACHE_PREFIX));
      sendResponse({ ok: true, cachedProfessors: entries.length });
    });
    return true;
  }
  return false;
});
