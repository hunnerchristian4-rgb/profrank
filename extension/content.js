// ProfRank content script.
//
// Finds instructor names on course-catalog pages two ways:
//   1. Explicit data attributes (data-professor / data-instructor /
//      data-faculty-name, optionally data-course-code on the same element
//      or an ancestor) — the reliable path for sites that opt in.
//   2. A conservative heuristic over likely instructor elements
//      (class/id containing instructor|professor|faculty|teacher) whose
//      text looks like a person's name, with a course code
//      (e.g. "PSCI 0300", "CS-101") nearby as supporting evidence.
//
// For each unique name it injects a small badge and asks the background
// service worker for the score. Lookups are lazy (IntersectionObserver:
// only badges that scroll into view), deduplicated per page, and capped,
// so a huge catalog page can never turn into a bulk scrape.

(() => {
  "use strict";
  if (window.__profrankInjected) return;
  window.__profrankInjected = true;

  const MAX_BADGES_PER_PAGE = 50;
  const COURSE_CODE_RE = /\b[A-Z]{2,5}[\s-]?\d{3,4}[A-Z]?\b/;
  // "Jane Smith", "Dr. Jane A. Smith", "Smith, Jane"
  const NAME_RE =
    /^(?:Dr\.?\s+)?[A-Z][a-z'’-]+(?:\s+[A-Z]\.?)?\s+[A-Z][a-z'’-]+$|^[A-Z][a-z'’-]+,\s*[A-Z][a-z'’-]+$/;
  const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "INPUT", "TEXTAREA", "SELECT", "OPTION", "NOSCRIPT"]);
  const seenNames = new Map(); // normalized name -> Promise<response>
  let badgeCount = 0;
  let settings = { enabled: true, school: "", schoolId: "" };

  const normalize = (s) => String(s || "").trim().replace(/\s+/g, " ");
  // "Smith, Jane" -> "Jane Smith" for the lookup; keep display text as-is.
  const lookupName = (raw) => {
    const name = normalize(raw).replace(/^Dr\.?\s+/i, "");
    const comma = name.match(/^([^,]+),\s*(.+)$/);
    return comma ? `${comma[2]} ${comma[1]}` : name;
  };

  function lookup(name) {
    const key = lookupName(name).toLowerCase();
    if (!seenNames.has(key)) {
      seenNames.set(
        key,
        chrome.runtime
          .sendMessage({
            type: "PROFRANK_LOOKUP",
            name: lookupName(name),
            school: settings.school || undefined,
            schoolId: settings.schoolId || undefined,
          })
          .catch((err) => ({ ok: false, placeholder: true, error: String(err) }))
      );
    }
    return seenNames.get(key);
  }

  function badgeText(response) {
    if (!response?.ok || !response.result?.found) return "ProfRank —";
    const r = response.result;
    if (r.avgRating == null || !r.numRatings) return "ProfRank —";
    return `★ ${Number(r.avgRating).toFixed(1)} (${r.numRatings})`;
  }

  function badgeTitle(response, courseCode) {
    const parts = [];
    if (courseCode) parts.push(courseCode);
    if (response?.ok && response.result?.found) {
      const r = response.result;
      parts.push(
        `${r.name}${r.school ? ` · ${r.school}` : ""}`,
        r.avgRating != null ? `Rating ${Number(r.avgRating).toFixed(1)}/5` : null,
        r.avgDifficulty != null ? `Difficulty ${Number(r.avgDifficulty).toFixed(1)}/5` : null,
        r.wouldTakeAgainPercent != null ? `${r.wouldTakeAgainPercent}% would take again` : null,
        `${r.numRatings} ratings · source: Rate My Professors`
      );
    } else {
      parts.push("No Rate My Professors match found");
    }
    return parts.filter(Boolean).join("\n");
  }

  function styleBadge(badge, response) {
    const found = response?.ok && response.result?.found && response.result.numRatings > 0;
    const rating = found ? Number(response.result.avgRating) : null;
    badge.style.cssText = [
      "display:inline-block",
      "margin-left:0.45em",
      "padding:0.05em 0.45em",
      "border-radius:999px",
      "font:600 0.78em/1.5 system-ui,sans-serif",
      "vertical-align:baseline",
      "white-space:nowrap",
      "text-decoration:none",
      `background:${rating == null ? "#e5e7eb" : rating >= 4 ? "#dcfce7" : rating >= 3 ? "#fef9c3" : "#fee2e2"}`,
      `color:${rating == null ? "#4b5563" : "#14532d"}`,
      "border:1px solid rgba(0,0,0,0.12)",
    ].join(";");
  }

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer.unobserve(entry.target);
        const { name, courseCode } = entry.target.dataset;
        lookup(name).then((response) => {
          entry.target.textContent = badgeText(response);
          entry.target.title = badgeTitle(response, courseCode || "");
          styleBadge(entry.target, response);
          const url = response?.result?.profileUrl;
          if (url && entry.target.tagName === "A") entry.target.href = url;
        });
      }
    },
    { rootMargin: "200px" }
  );

  function injectBadge(el, rawName, courseCode) {
    if (!settings.enabled || badgeCount >= MAX_BADGES_PER_PAGE) return;
    if (el.dataset.profrankBadged) return;
    el.dataset.profrankBadged = "1";
    badgeCount += 1;

    const badge = document.createElement("a");
    badge.className = "profrank-badge";
    badge.textContent = "ProfRank …"; // placeholder until the lookup lands
    badge.title = courseCode ? `${courseCode}\nLoading…` : "Loading…";
    badge.target = "_blank";
    badge.rel = "noopener noreferrer";
    badge.dataset.name = rawName;
    if (courseCode) badge.dataset.courseCode = courseCode;
    styleBadge(badge, null);
    el.insertAdjacentElement("afterend", badge);
    observer.observe(badge);
  }

  function courseCodeNear(el) {
    const own =
      el.dataset.courseCode ||
      el.closest("[data-course-code]")?.dataset.courseCode ||
      el.closest("tr, li, article, section, div")?.querySelector("[data-course-code]")?.dataset
        .courseCode;
    if (own) return normalize(own);
    const rowText = el.closest("tr, li")?.textContent || "";
    return rowText.match(COURSE_CODE_RE)?.[0] || "";
  }

  function scanDataAttributes(root) {
    root
      .querySelectorAll("[data-professor], [data-instructor], [data-faculty-name]")
      .forEach((el) => {
        if (SKIP_TAGS.has(el.tagName)) return;
        const name =
          el.dataset.professor || el.dataset.instructor || el.dataset.facultyName || el.textContent;
        if (normalize(name)) injectBadge(el, normalize(name), courseCodeNear(el));
      });
  }

  function scanHeuristic(root) {
    const candidates = root.querySelectorAll(
      '[class*="instructor" i], [class*="professor" i], [class*="faculty" i], [class*="teacher" i],' +
        '[id*="instructor" i], [id*="professor" i]'
    );
    candidates.forEach((el) => {
      if (SKIP_TAGS.has(el.tagName) || el.dataset.profrankBadged) return;
      if (el.querySelector(".profrank-badge")) return;
      // Only leaf-ish elements: a container holding a whole table is not a name.
      if (el.children.length > 2) return;
      const text = normalize(el.textContent);
      if (text.length < 5 || text.length > 40 || !NAME_RE.test(text)) return;
      injectBadge(el, text, courseCodeNear(el));
    });
  }

  function scan(root = document) {
    if (!settings.enabled) return;
    scanDataAttributes(root);
    scanHeuristic(root);
  }

  // Catalog pages often render rows after load / on filter; rescan (debounced).
  let rescanTimer = null;
  const mutationObserver = new MutationObserver((mutations) => {
    // Ignore our own badge insertions/text updates.
    const external = mutations.some((m) =>
      [...m.addedNodes].some(
        (n) => n.nodeType === 1 && !n.classList?.contains("profrank-badge")
      )
    );
    if (!external) return;
    clearTimeout(rescanTimer);
    rescanTimer = setTimeout(() => scan(), 400);
  });

  chrome.storage.sync.get({ enabled: true, school: "", schoolId: "" }, (stored) => {
    settings = { ...settings, ...stored };
    scan();
    if (document.body) {
      mutationObserver.observe(document.body, { childList: true, subtree: true });
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync") return;
    for (const [key, { newValue }] of Object.entries(changes)) settings[key] = newValue;
    if (changes.enabled?.newValue === false) {
      document.querySelectorAll(".profrank-badge").forEach((b) => b.remove());
      badgeCount = 0;
      document.querySelectorAll("[data-profrank-badged]").forEach((el) => {
        delete el.dataset.profrankBadged;
      });
    } else {
      scan();
    }
  });
})();
