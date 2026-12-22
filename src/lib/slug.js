/** "Sunday BGMI Scrims #3!" → "sunday-bgmi-scrims-3" */
function slugify(text, max = 70) {
  return String(text || "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/g, "");
}

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Returns `base`, or `base-2`, `base-3`…, the first one `isTaken` says is free.
 * `isTaken(slug)` must return true when another record already uses it.
 */
async function uniqueSlug(base, isTaken) {
  const root = base || "item";
  for (let n = 1; n < 1000; n++) {
    const candidate = n === 1 ? root : `${root.slice(0, 75)}-${n}`;
    if (!(await isTaken(candidate))) return candidate;
  }
  return `${root.slice(0, 60)}-${Date.now().toString(36)}`;
}

module.exports = { slugify, uniqueSlug, SLUG_RE };
