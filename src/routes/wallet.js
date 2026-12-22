/** Player wallet: balance + history, Add money (Razorpay), withdrawal requests. */
const express = require("express");
const pool = require("../db/pool");
const config = require("../config");
const razorpay = require("../lib/razorpay");
const { requirePlayer } = require("../middleware/playerAuth");
const { inTransaction, applyTx, pendingWithdrawals, summary, toWithdrawal } = require("../services/wallet");
const { str, int, oneOf, idParam } = require("../lib/validate");
const { badRequest, conflict, notFound, HttpError } = require("../lib/http");

const router = express.Router();

function limits() {
  const w = config.wallet;
  return { paymentsEnabled: razorpay.isConfigured(), minDeposit: w.minDeposit, maxDeposit: w.maxDeposit, minWithdrawal: w.minWithdrawal };
}

/**
 * Credits a paid Razorpay order to the wallet exactly once (used by checkout verify and the webhook).
 * `paidPaise` (webhook) must match the order amount.
 */
async function creditOrder(orderId, paymentId, paidPaise) {
  return inTransaction(async (conn) => {
    const [[o]] = await conn.query("SELECT * FROM payment_orders WHERE razorpay_order_id = ? FOR UPDATE", [orderId]);
    if (!o) throw notFound("Payment order not found.");
    if (paidPaise != null && Number(paidPaise) !== o.amount * 100) throw badRequest("Paid amount doesn't match the order.");
    if (o.status === "paid") return { playerId: o.player_id, already: true };
    await applyTx(conn, o.player_id, o.amount, {
      type: "deposit",
      description: `Added money (Razorpay ${paymentId})`,
      reference: `rzp:${paymentId}`,
    });
    await conn.query("UPDATE payment_orders SET status = 'paid', razorpay_payment_id = ?, paid_at = UTC_TIMESTAMP() WHERE id = ?", [paymentId, o.id]);
    return { playerId: o.player_id, already: false };
  });
}

router.use(requirePlayer);

// GET /api/wallet: balance, pending withdrawals, history, limits
router.get("/", async (req, res) => {
  res.json({ wallet: await summary(req.player.id), limits: limits() });
});

// POST /api/wallet/deposit/order  { amount }  → Razorpay order for checkout
router.post("/deposit/order", async (req, res) => {
  const { minDeposit, maxDeposit } = config.wallet;
  const amount = int(req.body?.amount, "Amount", { min: minDeposit, max: maxDeposit });
  const p = req.player;
  const order = await razorpay.createOrder(amount, `w_${p.id}_${Date.now()}`, { player_id: String(p.id) });
  await pool.query("INSERT INTO payment_orders (player_id, razorpay_order_id, amount) VALUES (?, ?, ?)", [p.id, order.id, amount]);
  res.json({
    order: { id: order.id, amount: order.amount, currency: order.currency },
    keyId: config.razorpay.keyId,
    prefill: { name: p.name, email: p.email, contact: p.phone || "" },
  });
});

// POST /api/wallet/deposit/verify  { razorpay_order_id, razorpay_payment_id, razorpay_signature }
router.post("/deposit/verify", async (req, res) => {
  const orderId = str(req.body?.razorpay_order_id, "Order id", { min: 1, max: 64 });
  const paymentId = str(req.body?.razorpay_payment_id, "Payment id", { min: 1, max: 64 });
  const signature = str(req.body?.razorpay_signature, "Signature", { min: 1, max: 256 });
  if (!razorpay.verifyPaymentSignature(orderId, paymentId, signature)) throw badRequest("Payment could not be verified. If money was deducted, it will be added automatically or refunded by your bank.");
  const [[o]] = await pool.query("SELECT player_id FROM payment_orders WHERE razorpay_order_id = ?", [orderId]);
  if (!o || o.player_id !== req.player.id) throw notFound("Payment order not found.");
  await creditOrder(orderId, paymentId);
  res.json({ wallet: await summary(req.player.id), limits: limits() });
});

// POST /api/wallet/withdrawals  { amount, method: "upi"|"bank", upiId | accountName, accountNumber, ifsc }
router.post("/withdrawals", async (req, res) => {
  const b = req.body ?? {};
  const amount = int(b.amount, "Amount", { min: config.wallet.minWithdrawal, max: 1_000_000 });
  const method = oneOf(b.method, "Method", ["upi", "bank"]);
  const details =
    method === "upi"
      ? { upi_id: str(b.upiId, "UPI ID", { min: 5, max: 60, pattern: /^[\w.-]{2,}@[a-zA-Z]{2,}$/, patternMsg: "Enter a valid UPI ID (like name@bank)." }) }
      : {
          account_name: str(b.accountName, "Account holder name", { min: 2, max: 100 }),
          account_number: str(b.accountNumber, "Account number", { min: 9, max: 18, pattern: /^\d+$/, patternMsg: "Account number must be digits only." }),
          ifsc: str(b.ifsc, "IFSC", { min: 11, max: 11, pattern: /^[A-Za-z]{4}0[A-Za-z0-9]{6}$/, patternMsg: "Enter a valid IFSC code." }).toUpperCase(),
        };
  await inTransaction(async (conn) => {
    const [[p]] = await conn.query("SELECT wallet_balance FROM players WHERE id = ? FOR UPDATE", [req.player.id]);
    const available = p.wallet_balance - (await pendingWithdrawals(conn, req.player.id));
    if (amount > available) throw new HttpError(402, `You can withdraw at most ₹${Math.max(0, available)} right now.`);
    await conn.query("INSERT INTO withdrawal_requests (player_id, amount, method, upi_id, account_name, account_number, ifsc) VALUES (?, ?, ?, ?, ?, ?, ?)", [
      req.player.id, amount, method, details.upi_id || null, details.account_name || null, details.account_number || null, details.ifsc || null,
    ]);
  });
  res.status(201).json({ wallet: await summary(req.player.id), limits: limits() });
});

// POST /api/wallet/withdrawals/:id/cancel: player cancels their own pending request
router.post("/withdrawals/:id/cancel", async (req, res) => {
  const id = idParam(req.params.id);
  const [r] = await pool.query("UPDATE withdrawal_requests SET status = 'rejected', admin_note = 'Cancelled by player', processed_at = UTC_TIMESTAMP() WHERE id = ? AND player_id = ? AND status = 'pending'", [id || 0, req.player.id]);
  if (!r.affectedRows) throw conflict("This request can't be cancelled.");
  res.json({ wallet: await summary(req.player.id), limits: limits() });
});

module.exports = router;
module.exports.creditOrder = creditOrder;
module.exports.toWithdrawal = toWithdrawal;
