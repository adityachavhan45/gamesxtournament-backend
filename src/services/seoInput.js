/**
 * SEO fields shared by games and tournaments.
 * The slug is the public URL (/games/<slug>, /tournaments/<slug>). Empty → generated from the name/title.
 * Lengths follow what Google typically shows: ~60 chars of title, ~160 of description.
 */
const v = require("../lib/validate");
const { badRequest, conflict } = require("../lib/http");
const { slugify, uniqueSlug, SLUG_RE } = require("../lib/slug");

const LIMITS = { slug: 80, metaTitle: 70, metaDescription: 170, focusKeyword: 60 };

/** Plain validation; the slug uniqueness check happens in resolveSlug. */
function parseSeo(body) {
  const b = body?.seo || {};
  const slugRaw = typeof b.slug === "string" ? b.slug.trim().toLowerCase() : "";
  if (slugRaw && (!SLUG_RE.test(slugRaw) || slugRaw.length < 3 || slugRaw.length > LIMITS.slug)) {
    throw badRequest("Slug must be 3–80 characters: lowercase letters, numbers and single hyphens (e.g. sunday-bgmi-scrims).");
  }
  if (/^\d+$/.test(slugRaw)) throw badRequest("Slug can't be only numbers.");
  return {
    slug: slugRaw,
    metaTitle: v.str(b.metaTitle, "Meta title", { max: LIMITS.metaTitle, required: false }) || null,
    metaDescription: v.str(b.metaDescription, "Meta description", { max: LIMITS.metaDescription, required: false }) || null,
    focusKeyword: v.str(b.focusKeyword, "Focus keyword", { max: LIMITS.focusKeyword, required: false }) || null,
    noindex: b.noindex === true,
  };
}

/** "new" is the admin's create page (/admin/games/new) and all-number slugs would be read as an id. */
const isReserved = (slug) => slug === "new" || /^\d+$/.test(slug);

/**
 * Final slug: the admin's own slug (must be free), or one generated from `source` (made unique).
 * `isTaken(slug)` → true if another record uses it.
 */
async function resolveSlug(seo, source, isTaken, currentSlug = null) {
  if (!seo.slug && currentSlug) return currentSlug; // editing and the slug field was left empty: keep the URL
  if (seo.slug) {
    if (isReserved(seo.slug)) throw badRequest(`The slug "${seo.slug}" can't be used. Choose another.`);
    if (await isTaken(seo.slug)) throw conflict(`The slug "${seo.slug}" is already used. Choose another.`);
    return seo.slug;
  }
  return uniqueSlug(slugify(source) || "item", async (s) => isReserved(s) || isTaken(s));
}

module.exports = { parseSeo, resolveSlug, LIMITS };
