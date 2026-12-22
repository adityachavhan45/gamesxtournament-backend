const pool = require("./pool");

const COLUMNS = "id, name, email, phone, password_hash, role, is_active, token_version, created_at";

async function findByEmail(email) {
  const [rows] = await pool.query(`SELECT ${COLUMNS} FROM admin_users WHERE email = ? LIMIT 1`, [email]);
  return rows[0] || null;
}

async function findById(id) {
  const [rows] = await pool.query(`SELECT ${COLUMNS} FROM admin_users WHERE id = ? LIMIT 1`, [id]);
  return rows[0] || null;
}

async function touchLastLogin(id) {
  await pool.query("UPDATE admin_users SET last_login_at = UTC_TIMESTAMP() WHERE id = ?", [id]);
}

async function bumpTokenVersion(id) {
  await pool.query("UPDATE admin_users SET token_version = token_version + 1 WHERE id = ?", [id]);
}

/**
 * What the logged-in admin gets about THEMSELVES.
 * Only a super admin is told they are a super admin; a normal admin just sees "admin".
 * Never use this to send other admins' data to a normal admin.
 */
function toSelf(row) {
  return {
    id: String(row.id),
    name: row.name,
    email: row.email,
    phone: row.phone || "",
    role: row.role === "super_admin" ? "super_admin" : "admin",
    createdAt: new Date(row.created_at).toISOString(),
  };
}

/** For the super admin's "Admins" page. */
function toListItem(row) {
  return {
    ...toSelf(row),
    role: row.role,
    active: !!row.is_active,
    lastLoginAt: row.last_login_at ? new Date(row.last_login_at).toISOString() : null,
  };
}

async function listAll() {
  const [rows] = await pool.query(`SELECT ${COLUMNS}, last_login_at FROM admin_users ORDER BY role = 'super_admin' DESC, name`);
  return rows;
}

async function insert({ name, email, phone, passwordHash, role }) {
  const [res] = await pool.query("INSERT INTO admin_users (name, email, phone, password_hash, role) VALUES (?, ?, ?, ?, ?)", [name, email, phone || null, passwordHash, role]);
  return res.insertId;
}

/** New password + bumped token version, so every existing session of that admin is logged out. */
async function setPassword(id, passwordHash) {
  await pool.query("UPDATE admin_users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?", [passwordHash, id]);
}

/** Role changes also log that admin out, so their next login picks up the new access. */
async function setRole(id, role) {
  await pool.query("UPDATE admin_users SET role = ?, token_version = token_version + 1 WHERE id = ?", [role, id]);
}

async function remove(id) {
  const [res] = await pool.query("DELETE FROM admin_users WHERE id = ?", [id]);
  return res.affectedRows > 0;
}

async function countActiveSuperAdmins() {
  const [[row]] = await pool.query("SELECT COUNT(*) AS n FROM admin_users WHERE role = 'super_admin' AND is_active = 1");
  return Number(row.n);
}

module.exports = { findByEmail, findById, touchLastLogin, bumpTokenVersion, toSelf, toListItem, listAll, insert, setPassword, setRole, remove, countActiveSuperAdmins };
