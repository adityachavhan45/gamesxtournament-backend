const pool = require("./pool");
const { parseJson } = require("../lib/http");

const SEO_COLUMNS = "slug, meta_title, meta_description, focus_keyword, noindex";
const COLUMNS = `id, name, short_name, platform, tone, team_sizes, maps, uid_label, uid_placeholder, image, description, ${SEO_COLUMNS}, is_active, created_at, updated_at`;

/** SEO block shared with tournaments. */
function toSeo(row) {
  return {
    metaTitle: row.meta_title || "",
    metaDescription: row.meta_description || "",
    focusKeyword: row.focus_keyword || "",
    noindex: !!row.noindex,
  };
}

/** Row → the Game shape the frontend uses. */
function toGame(row) {
  return {
    id: row.id,
    name: row.name,
    shortName: row.short_name,
    platform: row.platform,
    tone: row.tone,
    teamSizes: parseJson(row.team_sizes, []),
    maps: parseJson(row.maps, []),
    uidLabel: row.uid_label,
    uidPlaceholder: row.uid_placeholder || "",
    ...(row.image ? { image: row.image } : {}),
    ...(row.description ? { description: row.description } : {}),
    active: !!row.is_active,
    slug: row.slug || row.id,
    seo: toSeo(row),
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : undefined,
  };
}

async function list({ includeInactive = false } = {}) {
  const [rows] = await pool.query(`SELECT ${COLUMNS} FROM games ${includeInactive ? "" : "WHERE is_active = 1"} ORDER BY name`);
  return rows.map(toGame);
}

/** Admin list: every game plus how many tournaments use it. */
async function listWithCounts() {
  const [rows] = await pool.query(
    `SELECT g.id, g.name, g.short_name, g.platform, g.tone, g.team_sizes, g.maps, g.uid_label, g.uid_placeholder, g.image, g.description,
            g.slug, g.meta_title, g.meta_description, g.focus_keyword, g.noindex, g.is_active, g.updated_at,
            COUNT(t.id) AS tournament_count
       FROM games g LEFT JOIN tournaments t ON t.game_id = g.id
      GROUP BY g.id ORDER BY g.name`,
  );
  return rows.map((r) => ({ ...toGame(r), tournamentCount: Number(r.tournament_count) }));
}

async function findRow(id) {
  const [rows] = await pool.query(`SELECT ${COLUMNS} FROM games WHERE id = ? LIMIT 1`, [id]);
  return rows[0] || null;
}

async function find(id) {
  const row = await findRow(id);
  return row ? toGame(row) : null;
}

/** Public lookup: by slug first, then by id (old links keep working). */
async function findByKey(key) {
  const [rows] = await pool.query(`SELECT ${COLUMNS} FROM games WHERE slug = ? OR id = ? ORDER BY slug = ? DESC LIMIT 1`, [key, key, key]);
  return rows[0] ? toGame(rows[0]) : null;
}

/** True if another game (not `exceptId`) already uses this slug, or has it as its id. */
async function slugTaken(slug, exceptId = null) {
  const [rows] = await pool.query("SELECT id FROM games WHERE (slug = ? OR id = ?) AND id <> ? LIMIT 1", [slug, slug, exceptId ?? ""]);
  return rows.length > 0;
}

/** For the sitemap: active, indexable games. */
async function listForSitemap() {
  const [rows] = await pool.query("SELECT slug, id, name, image, updated_at FROM games WHERE is_active = 1 AND noindex = 0 ORDER BY name");
  return rows.map((r) => ({ slug: r.slug || r.id, name: r.name, image: r.image || null, updatedAt: new Date(r.updated_at).toISOString() }));
}

async function tournamentCount(id) {
  const [rows] = await pool.query("SELECT COUNT(*) AS n FROM tournaments WHERE game_id = ?", [id]);
  return Number(rows[0].n);
}

/** Upcoming + live tournaments per game (home page tiles). */
async function openTournamentCounts() {
  const [rows] = await pool.query("SELECT game_id, COUNT(*) AS n FROM tournaments WHERE status IN ('upcoming','live') GROUP BY game_id");
  return Object.fromEntries(rows.map((r) => [r.game_id, Number(r.n)]));
}

function toRowValues(g) {
  const s = g.seo;
  return [g.name, g.shortName, g.platform, g.tone, JSON.stringify(g.teamSizes), JSON.stringify(g.maps), g.uidLabel, g.uidPlaceholder, g.image || null, g.description || null,
    g.slug, s.metaTitle, s.metaDescription, s.focusKeyword, s.noindex ? 1 : 0, g.active ? 1 : 0];
}

async function insert(g) {
  await pool.query(
    "INSERT INTO games (name, short_name, platform, tone, team_sizes, maps, uid_label, uid_placeholder, image, description, slug, meta_title, meta_description, focus_keyword, noindex, is_active, id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [...toRowValues(g), g.id],
  );
}

async function update(id, g) {
  await pool.query(
    "UPDATE games SET name = ?, short_name = ?, platform = ?, tone = ?, team_sizes = ?, maps = ?, uid_label = ?, uid_placeholder = ?, image = ?, description = ?, slug = ?, meta_title = ?, meta_description = ?, focus_keyword = ?, noindex = ?, is_active = ? WHERE id = ?",
    [...toRowValues(g), id],
  );
}

async function setActive(id, active) {
  const [res] = await pool.query("UPDATE games SET is_active = ? WHERE id = ?", [active ? 1 : 0, id]);
  return res.affectedRows > 0;
}

async function remove(id) {
  const [res] = await pool.query("DELETE FROM games WHERE id = ?", [id]);
  return res.affectedRows > 0;
}

module.exports = { toSeo, findByKey, slugTaken, listForSitemap, toGame, list, listWithCounts, findRow, find, tournamentCount, openTournamentCounts, insert, update, setActive, remove };
