/** Validates and prepares a game from the admin form (incl. saving uploaded images to disk). */
const v = require("../lib/validate");
const { badRequest } = require("../lib/http");
const { sanitizeHtml, isEmptyHtml } = require("../lib/sanitizeHtml");

const PLATFORMS = ["mobile", "pc", "console", "cross_platform"];
const TONES = ["primary", "accent", "success", "warning", "danger"];
const TEAM_SIZES = [1, 2, 3, 4, 5, 6, 8, 10];
const MAX_DESCRIPTION_CHARS = 200_000;

/** Plain fields only (no files written). */
function parseGameFields(body, { isNew }) {
  const b = body || {};
  const game = {
    name: v.str(b.name, "Name", { min: 2, max: 60 }),
    shortName: v.str(b.shortName, "Short name", { min: 2, max: 16 }),
    platform: v.oneOf(b.platform, "Platform", PLATFORMS),
    tone: v.oneOf(b.tone, "Badge colour", TONES),
    teamSizes: [...new Set(v.arr(b.teamSizes, "Team size", { min: 1, max: TEAM_SIZES.length }).map((n) => v.oneOf(n, "Team size", TEAM_SIZES)))].sort((x, y) => x - y),
    maps: [...new Set(v.arr(b.maps, "Map / mode", { min: 1, max: 50 }).map((m) => v.str(m, "Map / mode", { min: 1, max: 60 })))],
    uidLabel: v.str(b.uidLabel, "Player ID label", { min: 2, max: 30 }),
    uidPlaceholder: v.str(b.uidPlaceholder, "Player ID example", { max: 40, required: false }),
    active: v.bool(b.active, "Active"),
  };
  if (isNew) game.id = v.str(b.id, "Game ID", { min: 2, max: 20, pattern: /^[a-z0-9]{2,20}$/, patternMsg: "Game ID must be 2–20 lowercase letters or numbers." });
  return game;
}

/** Cleans the rich-text description; returns null when it's empty. Images inside are uploaded later. */
function cleanDescription(raw) {
  if (raw == null || raw === "") return null;
  if (typeof raw !== "string") throw badRequest("Description is not valid.");
  if (raw.length > 20_000_000) throw badRequest("Description is too long.");
  const html = sanitizeHtml(raw);
  return isEmptyHtml(html) ? null : html;
}

/** Final length check, after images were replaced by their (short) Cloudinary URLs. */
function checkDescriptionLength(html) {
  if (html && html.length > MAX_DESCRIPTION_CHARS) throw badRequest("Description is too long.");
  return html;
}

module.exports = { parseGameFields, cleanDescription, checkDescriptionLength, PLATFORMS, TONES, TEAM_SIZES };
