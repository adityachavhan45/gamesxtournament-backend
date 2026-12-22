/** Admin: players list (with wallet balance), ban/unban, update funds, wallet history. */
const express = require("express");
const pool = require("../db/pool");
const players = require("../db/players");
const { requireAdmin } = require("../middleware/adminAuth");
const { inTransaction, applyTx, summary } = require("../services/wallet");
const { str, int, oneOf, bool, idParam } = require("../lib/validate");
const { notFound } = require("../lib/http");

const router = express.Router();
router.use(requireAdmin);

function toAdminPlayer(row) {
  return { ...players.toSelf(row), walletBalance: row.wallet_balance, pendingWithdrawal: Number(row.pending_withdrawal || 0) };
}

const LIST_SQL = `SELECT p.*, (SELECT COALESCE(SUM(w.amount), 0) FROM withdrawal_requests w WHERE w.player_id = p.id AND w.status = 'pending') AS pending_withdrawal FROM players p`;

async function load(req) {
  const id = idParam(req.params.id);
  const [[row]] = await pool.query(`${LIST_SQL} WHERE p.id = ?`, [id || 0]);
  if (!row) throw notFound("Player not found.");
  return row;
}

// GET /api/admin/players?search=
router.get("/", async (req, res) => {
  const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 60) : "";
  const args = [];
  let where = "";
  if (search) {
    const q = `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    where = "WHERE p.name LIKE ? OR p.email LIKE ? OR p.phone LIKE ? OR p.ign LIKE ?";
    args.push(q, q, q, q);
  }
  const [rows] = await pool.query(`${LIST_SQL} ${where} ORDER BY p.id DESC LIMIT 1000`, args);
  res.json({ players: rows.map(toAdminPlayer) });
});

// GET /api/admin/players/:id/wallet: balance + full history for one player
router.get("/:id/wallet", async (req, res) => {
  const row = await load(req);
  res.json({ player: toAdminPlayer(row), wallet: await summary(row.id, { txLimit: 500, forAdmin: true }) });
});

// POST /api/admin/players/:id/wallet  { type: "prize"|"admin_credit"|"admin_debit", amount, note, tournamentId? }
router.post("/:id/wallet", async (req, res) => {
  const row = await load(req);
  const b = req.body ?? {};
  const type = oneOf(b.type, "Type", ["prize", "admin_credit", "admin_debit"]);
  const amount = int(b.amount, "Amount", { min: 1, max: 1_000_000 });
  const note = str(b.note, "Reason", { min: 3, max: 150 });
  const tournamentId = b.tournamentId ? idParam(b.tournamentId) : null;
  const label = type === "prize" ? "Prize" : type === "admin_credit" ? "Added by admin" : "Deducted by admin";
  await inTransaction((conn) =>
    applyTx(conn, row.id, type === "admin_debit" ? -amount : amount, {
      type,
      description: `${label}: ${note}`,
      tournamentId,
      adminId: req.admin.id,
      insufficientMessage: `Player has only ₹${row.wallet_balance}; can't deduct ₹${amount}.`,
    }),
  );
  const fresh = await load(req);
  res.json({ player: toAdminPlayer(fresh), wallet: await summary(fresh.id, { txLimit: 500, forAdmin: true }) });
});

// POST /api/admin/players/:id/ban  { banned: boolean } : banning also logs them out everywhere
router.post("/:id/ban", async (req, res) => {
  const row = await load(req);
  const banned = bool(req.body?.banned, "Banned");
  await pool.query("UPDATE players SET is_banned = ?, token_version = token_version + ? WHERE id = ?", [banned ? 1 : 0, banned ? 1 : 0, row.id]);
  res.json({ player: toAdminPlayer(await load(req)) });
});

module.exports = router;
