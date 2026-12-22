const crypto = require("crypto");
const config = require("../config");
const { HttpError } = require("./http");

/** Minimal Razorpay client (REST + signature checks), no SDK needed. */

function isConfigured() {
  return Boolean(config.razorpay.keyId && config.razorpay.keySecret);
}

function requireConfigured() {
  if (!isConfigured()) throw new HttpError(503, "Payments are not set up yet (Razorpay keys missing on the server).");
}

/** Creates an order. `amountRupees` is converted to paise. */
async function createOrder(amountRupees, receipt, notes = {}) {
  requireConfigured();
  const auth = Buffer.from(`${config.razorpay.keyId}:${config.razorpay.keySecret}`).toString("base64");
  let res;
  try {
    res = await fetch("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
      body: JSON.stringify({ amount: amountRupees * 100, currency: "INR", receipt, notes }),
    });
  } catch {
    throw new HttpError(502, "Couldn't reach the payment gateway. Please try again.");
  }
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.id) {
    console.error("Razorpay order failed:", res.status, body?.error?.description);
    throw new HttpError(502, "Couldn't start the payment. Please try again.");
  }
  return body; // { id, amount, currency, ... }
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** Checkout success: signature = HMAC_SHA256(order_id + "|" + payment_id, key_secret). */
function verifyPaymentSignature(orderId, paymentId, signature) {
  requireConfigured();
  const expected = crypto.createHmac("sha256", config.razorpay.keySecret).update(`${orderId}|${paymentId}`).digest("hex");
  return safeEqual(expected, signature);
}

/** Webhook: X-Razorpay-Signature = HMAC_SHA256(raw body, webhook_secret). */
function verifyWebhookSignature(rawBody, signature) {
  if (!config.razorpay.webhookSecret || !signature) return false;
  const expected = crypto.createHmac("sha256", config.razorpay.webhookSecret).update(rawBody).digest("hex");
  return safeEqual(expected, signature);
}

module.exports = { isConfigured, createOrder, verifyPaymentSignature, verifyWebhookSignature };
