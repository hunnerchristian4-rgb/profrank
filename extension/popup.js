// ProfRank popup: settings live in chrome.storage.sync so the content
// script picks changes up live via chrome.storage.onChanged.
const enabledEl = document.getElementById("enabled");
const schoolEl = document.getElementById("school");
const schoolIdEl = document.getElementById("schoolId");
const statusEl = document.getElementById("status");

function setStatus(text) {
  statusEl.textContent = text;
}

async function refreshCacheStats() {
  try {
    const stats = await chrome.runtime.sendMessage({ type: "PROFRANK_CACHE_STATS" });
    if (stats?.ok) setStatus(`${stats.cachedProfessors} professor(s) cached locally.`);
  } catch {
    setStatus("");
  }
}

chrome.storage.sync.get({ enabled: true, school: "", schoolId: "" }, (stored) => {
  enabledEl.checked = stored.enabled !== false;
  schoolEl.value = stored.school || "";
  schoolIdEl.value = stored.schoolId || "";
  refreshCacheStats();
});

enabledEl.addEventListener("change", () => {
  chrome.storage.sync.set({ enabled: enabledEl.checked });
});

let saveTimer = null;
function saveTextSettings() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    chrome.storage.sync.set({
      school: schoolEl.value.trim(),
      schoolId: schoolIdEl.value.trim(),
    });
    setStatus("Saved. Reload the catalog page to re-run lookups.");
  }, 300);
}
schoolEl.addEventListener("input", saveTextSettings);
schoolIdEl.addEventListener("input", saveTextSettings);

document.getElementById("clearCache").addEventListener("click", async () => {
  const res = await chrome.runtime.sendMessage({ type: "PROFRANK_CLEAR_CACHE" });
  setStatus(res?.ok ? `Cleared ${res.cleared} cached score(s).` : "Could not clear cache.");
});
