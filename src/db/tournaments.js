const pool = require("./pool");
const { toSeo } = require("./games");
const { parseJson } = require("../lib/http");

const COLUMNS =
  "id, title, game_id, team_size, map, image, entry_fee, prize_pool, prize_breakup, survival_based, kill_based, per_kill_prize, slots, filled_slots, start_time, status, rules, room_id, room_pass, slug, meta_title, meta_description, focus_keyword, noindex, created_at, updated_at";

/** Row → Tournament. Room details are included only when `withRoom` (admin views). */
function toTournament(row, { withRoom = false } = {}) {
  const t = {
    id: String(row.id),
    title: row.title,
    game: row.game_id,
    teamSize: row.team_size,
    map: row.map,
    ...(row.image ? { image: row.image } : {}),
    entryFee: row.entry_fee,
    prizePool: row.prize_pool,
    prizeBreakup: parseJson(row.prize_breakup, []),
    survivalBased: !!row.survival_based,
    killBased: !!row.kill_based,
    perKillPrize: row.per_kill_prize,
    slots: row.slots,
    filledSlots: row.filled_slots,
    startTime: new Date(row.start_time).toISOString(),
    status: row.status,
    rules: parseJson(row.rules, []),
    slug: row.slug || String(row.id),
    seo: toSeo(row),
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : undefined,
  };
  if (withRoom && row.room_id) {
    t.roomId = row.room_id;
    t.roomPass = row.room_pass || "";
  }
  return t;
}

function toResult(row) {
  return {
    tournamentId: String(row.tournament_id),
    rank: row.position,
    teamName: row.team_name,
    // Name of the player who registered the team (missing if the team has no registration).
    ...(row.player_name ? { playerName: row.player_name } : {}),
    kills: row.kills,
    placementPoints: row.placement_points,
    totalPoints: row.total_points,
    prize: row.prize,
    killPrize: row.kill_prize,
  };
}

/** Upcoming tournaments whose start time has passed become live. Run before reads. */
async function refreshStatuses() {
  await pool.query("UPDATE tournaments SET status = 'live' WHERE status = 'upcoming' AND start_time <= UTC_TIMESTAMP()");
}

/** Public list with the same filters the tournaments page offers. */
async function listPublic({ game, teamSize, status, price, sort } = {}) {
  await refreshStatuses();
  const where = [];
  const args = [];
  if (game) {
    where.push("game_id = ?");
    args.push(game);
  }
  if (teamSize) {
    where.push("team_size = ?");
    args.push(teamSize);
  }
  if (status) {
    where.push("status = ?");
    args.push(status);
  }
  if (price === "free") where.push("entry_fee = 0");
  if (price === "paid") where.push("entry_fee > 0");
  const order = sort === "prize" ? "prize_pool DESC, start_time ASC" : "start_time ASC";
  const [rows] = await pool.query(`SELECT ${COLUMNS} FROM tournaments ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY ${order} LIMIT 500`, args);
  return rows.map((r) => toTournament(r));
}

/** Admin list: newest start first, optional search on title/map and status filter. */
async function listAdmin({ search, status } = {}) {
  await refreshStatuses();
  const where = [];
  const args = [];
  if (search) {
    where.push("(title LIKE ? OR map LIKE ?)");
    const q = `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    args.push(q, q);
  }
  if (status) {
    where.push("status = ?");
    args.push(status);
  }
  const [rows] = await pool.query(`SELECT ${COLUMNS} FROM tournaments ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY start_time DESC LIMIT 1000`, args);
  return rows.map((r) => toTournament(r, { withRoom: true }));
}

async function findRow(id) {
  await refreshStatuses();
  const [rows] = await pool.query(`SELECT ${COLUMNS} FROM tournaments WHERE id = ? LIMIT 1`, [id]);
  return rows[0] || null;
}

/** Public lookup by slug, or by numeric id for old links. */
async function findRowByKey(key) {
  if (/^\d+$/.test(key)) return findRow(Number(key));
  await refreshStatuses();
  const [rows] = await pool.query(`SELECT ${COLUMNS} FROM tournaments WHERE slug = ? LIMIT 1`, [key]);
  return rows[0] || null;
}

async function slugTaken(slug, exceptId = null) {
  const [rows] = await pool.query("SELECT id FROM tournaments WHERE slug = ? AND id <> ? LIMIT 1", [slug, exceptId ?? 0]);
  return rows.length > 0;
}

/** For the sitemap: indexable tournaments (cancelled ones are left out). */
async function listForSitemap() {
  const [rows] = await pool.query(
    "SELECT t.id, t.slug, t.title, t.status, t.start_time, t.updated_at, COALESCE(t.image, g.image) AS image FROM tournaments t LEFT JOIN games g ON g.id = t.game_id WHERE t.noindex = 0 AND t.status <> 'cancelled' ORDER BY t.start_time DESC LIMIT 5000",
  );
  return rows.map((r) => ({
    slug: r.slug || String(r.id),
    title: r.title,
    status: r.status,
    image: r.image || null,
    startTime: new Date(r.start_time).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
  }));
}

function toRowValues(t) {
  const s = t.seo;
  return [t.title, t.game, t.teamSize, t.map, t.image || null, t.entryFee, t.prizePool, JSON.stringify(t.prizeBreakup), t.survivalBased ? 1 : 0, t.killBased ? 1 : 0, t.perKillPrize, t.slots, t.startTime, t.status, JSON.stringify(t.rules),
    t.slug, s.metaTitle, s.metaDescription, s.focusKeyword, s.noindex ? 1 : 0];
}

async function insert(t, adminId) {
  const [res] = await pool.query(
    "INSERT INTO tournaments (title, game_id, team_size, map, image, entry_fee, prize_pool, prize_breakup, survival_based, kill_based, per_kill_prize, slots, start_time, status, rules, slug, meta_title, meta_description, focus_keyword, noindex, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [...toRowValues(t), adminId ?? null],
  );
  return res.insertId;
}

async function update(id, t) {
  await pool.query(
    "UPDATE tournaments SET title = ?, game_id = ?, team_size = ?, map = ?, image = ?, entry_fee = ?, prize_pool = ?, prize_breakup = ?, survival_based = ?, kill_based = ?, per_kill_prize = ?, slots = ?, start_time = ?, status = ?, rules = ?, slug = ?, meta_title = ?, meta_description = ?, focus_keyword = ?, noindex = ? WHERE id = ?",
    [...toRowValues(t), id],
  );
}

async function setStatus(id, status) {
  await pool.query("UPDATE tournaments SET status = ? WHERE id = ?", [status, id]);
}

async function setRoom(id, roomId, roomPass) {
  await pool.query("UPDATE tournaments SET room_id = ?, room_pass = ? WHERE id = ?", [roomId, roomPass, id]);
}

async function remove(id) {
  const [res] = await pool.query("DELETE FROM tournaments WHERE id = ?", [id]);
  return res.affectedRows > 0;
}

async function results(id) {
  const [rows] = await pool.query(
    `SELECT r.tournament_id, r.position, r.team_name, r.kills, r.placement_points, r.total_points, r.prize, r.kill_prize, p.name AS player_name
       FROM tournament_results r
       LEFT JOIN tournament_registrations g ON g.tournament_id = r.tournament_id AND g.team_name = r.team_name
       LEFT JOIN players p ON p.id = g.player_id
      WHERE r.tournament_id = ? ORDER BY r.position, r.id`,
    [id],
  );
  return rows.map(toResult);
}

/** Replaces all results in one transaction, optionally marking the tournament completed. */
async function replaceResults(id, rows, markCompleted) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query("DELETE FROM tournament_results WHERE tournament_id = ?", [id]);
    if (rows.length) {
      await conn.query(
        "INSERT INTO tournament_results (tournament_id, position, team_name, kills, placement_points, total_points, prize, kill_prize) VALUES ?",
        [rows.map((r) => [id, r.rank, r.teamName, r.kills, r.placementPoints, r.totalPoints, r.prize, r.killPrize])],
      );
    }
    if (markCompleted) await conn.query("UPDATE tournaments SET status = 'completed' WHERE id = ?", [id]);
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/** Totals for the public home page strip. */
async function publicStats() {
  await refreshStatuses();
  const [[t]] = await pool.query("SELECT COUNT(*) AS hosted FROM tournaments WHERE status = 'completed'");
  const [[r]] = await pool.query("SELECT COALESCE(SUM(prize), 0) AS paid FROM tournament_results");
  const [[g]] = await pool.query("SELECT COUNT(*) AS games FROM games WHERE is_active = 1");
  const [[p]] = await pool.query("SELECT COUNT(*) AS n FROM players");
  return { tournamentsHosted: Number(t.hosted), prizesDistributed: Number(r.paid), gamesSupported: Number(g.games), playersRegistered: Number(p.n) };
}

/** Upcoming + live count for the admin dashboard. */
async function activeCount() {
  await refreshStatuses();
  const [[row]] = await pool.query("SELECT COUNT(*) AS n FROM tournaments WHERE status IN ('upcoming','live')");
  return Number(row.n);
}

module.exports = { findRowByKey, slugTaken, listForSitemap, toTournament, refreshStatuses, listPublic, listAdmin, findRow, insert, update, setStatus, setRoom, remove, results, replaceResults, publicStats, activeCount };
