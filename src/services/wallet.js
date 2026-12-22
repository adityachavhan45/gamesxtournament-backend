const pool = require("../db/pool");
const { HttpError } = require("../lib/http");

/**
 * Player wallet. Every balance change goes through `applyTx` inside a DB transaction:
 * the player row is locked (FOR UPDATE), the balance can never go below 0, and a ledger row
 * is written with the balance after it. Amounts are whole rupees.
 */

/** Runs `fn(conn)` in a transaction; rolls back on any error. */
async function inTransaction(fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const out = await fn(conn);
    await conn.commit();
    return out;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/**
 * Adds `amount` (negative = debit) to the player's wallet. Must run inside `inTransaction`.
 * A duplicate `reference` (same payment/prize/refund twice) returns { duplicate: true } and changes nothing.
 */
async function applyTx(conn, playerId, amount, { type, description, tournamentId = null, reference = null, adminId = null, insufficientMessage }) {
  if (!Number.isInteger(amount) || amount === 0) throw new HttpError(400, "Amount must be a whole number of rupees.");
  if (reference) {
    const [dup] = await conn.query("SELECT id FROM wallet_transactions WHERE reference = ? LIMIT 1", [reference]);
    if (dup.length) return { duplicate: true };
  }
  const [[p]] = await conn.query("SELECT wallet_balance FROM players WHERE id = ? FOR UPDATE", [playerId]);
  if (!p) throw new HttpError(404, "Player not found.");
  const after = p.wallet_balance + amount;
  if (after < 0) throw new HttpError(402, insufficientMessage || "Not enough balance in the wallet.");
  await conn.query("UPDATE players SET wallet_balance = ? WHERE id = ?", [after, playerId]);
  const [res] = await conn.query(
    "INSERT INTO wallet_transactions (player_id, type, amount, balance_after, tournament_id, reference, description, admin_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    [playerId, type, amount, after, tournamentId, reference, description.slice(0, 200), adminId],
  );
  return { id: res.insertId, balance: after, duplicate: false };
}

/** Sum of the player's pending withdrawal requests (money that is promised but not yet sent). */
async function pendingWithdrawals(conn, playerId) {
  const [[r]] = await conn.query("SELECT COALESCE(SUM(amount), 0) AS n FROM withdrawal_requests WHERE player_id = ? AND status = 'pending'", [playerId]);
  return Number(r.n);
}

const TX_COLUMNS = "id, type, amount, balance_after, tournament_id, description, created_at";

/** What the player reads in their own history: same entry, without mentioning the admin. The saved text stays as it is for admins. */
function playerDescription(row) {
  if (row.type === "admin_credit") return row.description.replace(/^Added by admin/, "Money added");
  if (row.type === "admin_debit") return row.description.replace(/^Deducted by admin/, "Money deducted");
  if (row.type === "refund") return row.description.replace(/\(removed by admin\)$/, "(removed from tournament)");
  return row.description;
}

function toTx(row, playerId, { forAdmin = false } = {}) {
  return {
    id: String(row.id),
    userId: String(playerId),
    type: row.type,
    amount: row.amount,
    balanceAfter: row.balance_after,
    ...(row.tournament_id ? { tournamentId: String(row.tournament_id) } : {}),
    description: forAdmin ? row.description : playerDescription(row),
    status: "success",
    createdAt: new Date(row.created_at).toISOString(),
  };
}

function toWithdrawal(row) {
  return {
    id: String(row.id),
    amount: row.amount,
    method: row.method,
    upiId: row.upi_id || undefined,
    accountName: row.account_name || undefined,
    accountNumber: row.account_number || undefined,
    ifsc: row.ifsc || undefined,
    status: row.status,
    adminNote: row.admin_note || undefined,
    processedAt: row.processed_at ? new Date(row.processed_at).toISOString() : undefined,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

/** Balance, pending withdrawals, recent ledger and withdrawals for one player. `forAdmin` keeps the "by admin" wording. */
async function summary(playerId, { txLimit = 100, forAdmin = false } = {}) {
  const [[p]] = await pool.query("SELECT wallet_balance FROM players WHERE id = ?", [playerId]);
  const pending = await pendingWithdrawals(pool, playerId);
  const [txs] = await pool.query(`SELECT ${TX_COLUMNS} FROM wallet_transactions WHERE player_id = ? ORDER BY id DESC LIMIT ?`, [playerId, txLimit]);
  const [wds] = await pool.query("SELECT * FROM withdrawal_requests WHERE player_id = ? ORDER BY id DESC LIMIT 50", [playerId]);
  const balance = p ? p.wallet_balance : 0;
  return {
    balance,
    pendingWithdrawal: pending,
    available: Math.max(0, balance - pending),
    transactions: txs.map((t) => toTx(t, playerId, { forAdmin })),
    withdrawals: wds.map(toWithdrawal),
  };
}

module.exports = { inTransaction, applyTx, pendingWithdrawals, summary, toTx, toWithdrawal, TX_COLUMNS };
