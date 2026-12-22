/**
 * Creates the database + admin_users table and the admin accounts listed below.
 * Passwords are written here in plain text, but seed hashes them with bcrypt
 * before saving, so the database only ever stores the encrypted hash.
 *
 *   npm run seed          -> create table, add accounts that don't exist yet (safe to re-run)
 *   npm run seed:reset    -> same, and also reset these accounts' passwords to the ones below
 */
const mysql = require("mysql2/promise");
const bcrypt = require("bcryptjs");
const config = require("./src/config");
const { ensureSchema } = require("./src/db/schema");

// ====== Admin accounts: edit email / password here ======
// role: "super_admin" or "admin". Change these passwords before going live.
const ADMIN_ACCOUNTS = [
  {
    name: "Super Admin",
    email: "adityachavhan0045@gmail.com",
    phone: null,
    password: "Aditya@808718",
    role: "super_admin",
  },
  {
    name: "Admin",
    email: "ajayrathod@gmail.com",
    phone: null,
    password: "Ajay@5555",
    role: "admin",
  },
];
// =========================================================

// Starter games (edit or delete them later in the admin panel).
const DEFAULT_GAMES = [
  { id: "bgmi", name: "Battlegrounds Mobile India", shortName: "BGMI", platform: "mobile", tone: "primary", teamSizes: [1, 2, 4], maps: ["Erangel", "Miramar", "Sanhok", "Vikendi", "Livik", "Nusa"], uidLabel: "Character ID", uidPlaceholder: "5123456789" },
  { id: "ffmax", name: "Free Fire MAX", shortName: "FF MAX", platform: "mobile", tone: "accent", teamSizes: [1, 2, 4], maps: ["Bermuda", "Purgatory", "Kalahari", "Alpine", "NeXTerra"], uidLabel: "Player UID", uidPlaceholder: "1987654321" },
  { id: "codm", name: "Call of Duty: Mobile", shortName: "COD Mobile", platform: "mobile", tone: "success", teamSizes: [1, 2, 4, 5], maps: ["Isolated", "Blackout", "Nuketown", "Firing Range"], uidLabel: "Player UID", uidPlaceholder: "6743920018347" },
  { id: "valorant", name: "Valorant", shortName: "Valorant", platform: "pc", tone: "danger", teamSizes: [1, 5], maps: ["Ascent", "Bind", "Haven", "Lotus", "Sunset"], uidLabel: "Riot ID", uidPlaceholder: "Name#TAG" },
  { id: "clashroyale", name: "Clash Royale", shortName: "Clash Royale", platform: "mobile", tone: "warning", teamSizes: [1, 2], maps: ["Arena"], uidLabel: "Player Tag", uidPlaceholder: "#9QJ0VRPL" },
  { id: "efootball", name: "eFootball", shortName: "eFootball", platform: "cross_platform", tone: "accent", teamSizes: [1], maps: ["Online match"], uidLabel: "User ID", uidPlaceholder: "ABCD-123-456-789" },
];

const RESET = process.argv.includes("--reset-passwords");

async function main() {
  const { database, ...conn } = config.db;
  if (!/^[A-Za-z0-9_]+$/.test(database)) throw new Error("DB_NAME may only contain letters, numbers and _");

  const db = await mysql.createConnection(conn);
  await db.query(`CREATE DATABASE IF NOT EXISTS \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await db.query(`USE \`${database}\``);
  await ensureSchema(db);
  console.log(`✔ Database "${database}" and tables ready (admin_users, players, games, tournaments, tournament_results, wallet, payments, registrations, withdrawals)`);

  const accounts = ADMIN_ACCOUNTS.map((a) => ({ ...a, email: a.email.trim().toLowerCase() }));
  for (const a of accounts) {
    if (!["super_admin", "admin"].includes(a.role)) throw new Error(`Invalid role for ${a.email}: ${a.role}`);
    if (!a.password || a.password.length < 8) throw new Error(`Password for ${a.email} must be at least 8 characters`);
  }
  if (!accounts.some((a) => a.role === "super_admin")) throw new Error("Add at least one super_admin account");

  for (const a of accounts) {
    const [rows] = await db.query("SELECT id FROM admin_users WHERE email = ?", [a.email]);
    const hash = await bcrypt.hash(a.password, 12);
    if (rows.length === 0) {
      await db.query("INSERT INTO admin_users (name, email, phone, password_hash, role) VALUES (?, ?, ?, ?, ?)", [a.name, a.email, a.phone, hash, a.role]);
      console.log(`✔ Created ${a.role === "super_admin" ? "super admin" : "admin"}: ${a.email}`);
    } else if (RESET) {
      // Password reset also logs that account out everywhere.
      await db.query("UPDATE admin_users SET password_hash = ?, token_version = token_version + 1, is_active = 1 WHERE id = ?", [hash, rows[0].id]);
      console.log(`✔ Password reset: ${a.email}`);
    } else {
      console.log(`• Already exists, left unchanged: ${a.email}`);
    }
  }

  // Starter games: added only if that game ID doesn't exist yet (your edits are never overwritten).
  for (const g of DEFAULT_GAMES) {
    const [rows] = await db.query("SELECT id FROM games WHERE id = ?", [g.id]);
    if (rows.length) continue;
    await db.query(
      "INSERT INTO games (id, name, short_name, platform, tone, team_sizes, maps, uid_label, uid_placeholder, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)",
      [g.id, g.name, g.shortName, g.platform, g.tone, JSON.stringify(g.teamSizes), JSON.stringify(g.maps), g.uidLabel, g.uidPlaceholder],
    );
    console.log(`✔ Added game: ${g.name}`);
  }

  console.log("\nPasswords are stored as bcrypt hashes. Log in at http://localhost:3000/admin/login");
  await db.end();
}

main().catch((err) => {
  console.error("Seed failed:", err.message);
  process.exit(1);
});
