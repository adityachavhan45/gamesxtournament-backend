/**
 * Razorpay webhook. Credits the wallet even if the player closed the browser before checkout finished.
 * Mounted with express.raw() (the signature is over the exact raw body).
 */
const express = require("express");
const razorpay = require("../lib/razorpay");
const { creditOrder } = require("./wallet");

const router = express.Router();

// POST /api/payments/razorpay/webhook
router.post("/razorpay/webhook", async (req, res) => {
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from("");
  if (!razorpay.verifyWebhookSignature(raw, req.get("x-razorpay-signature"))) return res.status(400).json({ error: "Invalid signature." });
  let event;
  try {
    event = JSON.parse(raw.toString("utf8"));
  } catch {
    return res.status(400).json({ error: "Invalid body." });
  }
  const payment = event?.payload?.payment?.entity;
  if ((event.event === "payment.captured" || event.event === "order.paid") && payment?.order_id && payment?.id) {
    try {
      await creditOrder(payment.order_id, payment.id, payment.amount);
    } catch (err) {
      // Unknown order (e.g. another app on the same Razorpay account) → acknowledge so Razorpay stops retrying.
      if (err.status !== 404) throw err;
    }
  }
  res.json({ ok: true });
});

module.exports = router;
