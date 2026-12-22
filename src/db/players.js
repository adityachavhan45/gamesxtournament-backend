const pool = require("./pool");
const { parseJson } = require("../lib/http");

/** Player accounts live ONLY in the `players` table (admins are in admin_users). */
const COLUMNS = "id, name, email, phone, password_hash, google_uid, avatar_url, ign, game_ids, is_banned, token_version, created_at";

async function findByEmail(email) {
  const [rows] = await pool.query(`SELECT ${COLUMNS} FROM players WHERE email = ? LIMIT 1`, [email]);
  return rows[0] || null;
}

async function findById(id) {
  const [rows] = await pool.query(`SELECT ${COLUMNS} FROM players WHERE id = ? LIMIT 1`, [id]);
  return rows[0] || null;
}

async function findByGoogleUid(uid) {
  const [rows] = await pool.query(`SELECT ${COLUMNS} FROM players WHERE google_uid = ? LIMIT 1`, [uid]);
  return rows[0] || null;
}

async function insert({ name, email, phone, googleUid, avatarUrl, ign, gameIds }) {
  const [res] = await pool.query(
    "INSERT INTO players (name, email, phone, google_uid, avatar_url, ign, game_ids) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [name, email, phone || null, googleUid || null, avatarUrl || null, ign || null, JSON.stringify(gameIds || {})],
  );
  return res.insertId;
}

/** Links a Google account to an existing player (same verified email). Keeps an existing avatar. */
async function linkGoogle(id, googleUid, avatarUrl) {
  await pool.query("UPDATE players SET google_uid = ?, avatar_url = COALESCE(avatar_url, ?) WHERE id = ?", [googleUid, avatarUrl || null, id]);
}

async function touchLastLogin(id) {
  await pool.query("UPDATE players SET last_login_at = UTC_TIMESTAMP() WHERE id = ?", [id]);
}

async function bumpTokenVersion(id) {
  await pool.query("UPDATE players SET token_version = token_version + 1 WHERE id = ?", [id]);
}

async function updateProfile(id, { name, phone, ign, gameIds }) {
  await pool.query("UPDATE players SET name = ?, phone = ?, ign = ?, game_ids = ? WHERE id = ?", [name, phone || null, ign || null, JSON.stringify(gameIds), id]);
}

/** Shape the frontend's `User` type expects. */
function toSelf(row) {
  return {
    id: String(row.id),
    name: row.name,
    email: row.email,
    phone: row.phone || "",
    role: "player",
    ign: row.ign || "",
    gameIds: parseJson(row.game_ids, {}),
    banned: !!row.is_banned,
    avatarUrl: row.avatar_url || undefined,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

module.exports = { findByEmail, findById, findByGoogleUid, insert, linkGoogle, touchLastLogin, bumpTokenVersion, updateProfile, toSelf };
