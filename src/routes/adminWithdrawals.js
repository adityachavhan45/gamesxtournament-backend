/**
 * Admin: withdrawal requests. Pay the player yourself (UPI/bank), then mark the request completed,
 * that's when the amount leaves their wallet. Rejecting leaves the wallet unchanged.
 */
const express = require("express");
const pool = require("../db/pool");
const { requireAdmin } = require("../middleware/adminAuth");
const { inTransaction, applyTx, toWithdrawal } = require("../services/wallet");
const { str, idParam } = require("../lib/validate");
const { conflict, notFound } = require("../lib/http");

const router = express.Router();
router.use(requireAdmin);

const SELECT = `SELECT w.*, p.name AS player_name, p.email AS player_email, p.phone AS player_phone, p.wallet_balance
  FROM withdrawal_requests w JOIN players p ON p.id = w.player_id`;

function toAdmin(row) {
  return {
    ...toWithdrawal(row),
    player: { id: String(row.player_id), name: row.player_name, email: row.player_email, phone: row.player_phone || "", walletBalance: row.wallet_balance },
  };
}

async function loadOne(id) {
  const [[row]] = await pool.query(`${SELECT} WHERE w.id = ?`, [id]);
  if (!row) throw notFound("Withdrawal request not found.");
  return row;
}

// GET /api/admin/withdrawals?status=pending|completed|rejected
router.get("/", async (req, res) => {
  const status = ["pending", "completed", "rejected"].includes(req.query.status) ? req.query.status : null;
  const [rows] = await pool.query(`${SELECT} ${status ? "WHERE w.status = ?" : ""} ORDER BY w.status = 'pending' DESC, w.id DESC LIMIT 500`, status ? [status] : []);
  const [[c]] = await pool.query("SELECT COUNT(*) AS n, COALESCE(SUM(amount), 0) AS total FROM withdrawal_requests WHERE status = 'pending'");
  res.json({ withdrawals: rows.map(toAdmin), pending: { count: Number(c.n), total: Number(c.total) } });
});

// POST /api/admin/withdrawals/:id/complete  { note? }  e.g. UPI transaction reference
router.post("/:id/complete", async (req, res) => {
  const id = idParam(req.params.id) || 0;
  const note = str(req.body?.note, "Note", { max: 200, required: false });
  await inTransaction(async (conn) => {
    const [[w]] = await conn.query("SELECT * FROM withdrawal_requests WHERE id = ? FOR UPDATE", [id]);
    if (!w) throw notFound("Withdrawal request not found.");
    if (w.status !== "pending") throw conflict(`This request is already ${w.status}.`);
    await applyTx(conn, w.player_id, -w.amount, {
      type: "withdrawal",
      description: `Withdrawal to ${w.method === "upi" ? `UPI ${w.upi_id}` : `bank a/c ••${String(w.account_number).slice(-4)}`}`,
      reference: `withdrawal:${w.id}`,
      adminId: req.admin.id,
      insufficientMessage: "The player's wallet no longer has enough balance for this withdrawal. Reject it instead.",
    });
    await conn.query("UPDATE withdrawal_requests SET status = 'completed', admin_note = ?, processed_by = ?, processed_at = UTC_TIMESTAMP() WHERE id = ?", [note || null, req.admin.id, id]);
  });
  res.json({ withdrawal: toAdmin(await loadOne(id)) });
});

// POST /api/admin/withdrawals/:id/reject  { note }
router.post("/:id/reject", async (req, res) => {
  const id = idParam(req.params.id) || 0;
  const note = str(req.body?.note, "Reason", { min: 3, max: 200 });
  const [r] = await pool.query("UPDATE withdrawal_requests SET status = 'rejected', admin_note = ?, processed_by = ?, processed_at = UTC_TIMESTAMP() WHERE id = ? AND status = 'pending'", [note, req.admin.id, id]);
  if (!r.affectedRows) throw conflict("Only pending requests can be rejected.");
  res.json({ withdrawal: toAdmin(await loadOne(id)) });
});

module.exports = router;
