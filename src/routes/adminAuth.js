const express = require("express");
const bcrypt = require("bcryptjs");
const adminUsers = require("../db/adminUsers");
const limiter = require("../middleware/loginLimiter");
const { requireAdmin, issueSession, clearSession } = require("../middleware/adminAuth");
const passwords = require("../lib/passwords");
const { badRequest, HttpError } = require("../lib/http");

const router = express.Router();

// Compared against when the email doesn't exist, so response time doesn't reveal valid emails.
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 12);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// POST /api/admin/auth/login
router.post("/login", async (req, res, next) => {
  try {
    const email = String(req.body?.email ?? "").trim().toLowerCase();
    const password = String(req.body?.password ?? "");
    if (!EMAIL_RE.test(email) || password.length < 6 || password.length > 128) {
      return res.status(400).json({ error: "Enter a valid email and password." });
    }
    if (limiter.isBlocked(req, email)) {
      return res.status(429).json({ error: "Too many attempts. Try again in 15 minutes." });
    }

    const admin = await adminUsers.findByEmail(email);
    const ok = await bcrypt.compare(password, admin ? admin.password_hash : DUMMY_HASH);
    if (!admin || !ok) {
      limiter.recordFail(req, email);
      return res.status(401).json({ error: "Incorrect email or password." });
    }
    if (!admin.is_active) return res.status(403).json({ error: "This account is disabled. Contact the site owner." });

    limiter.reset(req, email);
    await adminUsers.touchLastLogin(admin.id);
    issueSession(res, admin);
    res.json({ admin: adminUsers.toSelf(admin) });
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/auth/me: who am I (used to verify the session on every panel load)
router.get("/me", requireAdmin, (req, res) => {
  res.json({ admin: adminUsers.toSelf(req.admin) });
});

// POST /api/admin/auth/logout
router.post("/logout", (req, res) => {
  clearSession(res);
  res.json({ ok: true });
});

// POST /api/admin/auth/logout-all: signs this admin out on every device
router.post("/logout-all", requireAdmin, async (req, res, next) => {
  try {
    await adminUsers.bumpTokenVersion(req.admin.id);
    clearSession(res);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// POST /api/admin/auth/change-password  { currentPassword, newPassword }
// Any admin can change their own password. Other devices are logged out; this one stays logged in.
router.post("/change-password", requireAdmin, async (req, res) => {
  const current = String(req.body?.currentPassword ?? "");
  const next = passwords.checkNewPassword(req.body?.newPassword);
  const admin = req.admin;
  if (limiter.isBlocked(req, admin.email)) throw new HttpError(429, "Too many wrong attempts. Try again in 15 minutes.");
  if (!current || !(await passwords.verify(current, admin.password_hash))) {
    limiter.recordFail(req, admin.email);
    throw badRequest("Current password is incorrect.");
  }
  if (await passwords.verify(next, admin.password_hash)) throw badRequest("New password must be different from the current one.");
  limiter.reset(req, admin.email);
  await adminUsers.setPassword(admin.id, await passwords.hash(next));
  issueSession(res, await adminUsers.findById(admin.id)); // fresh cookie with the new token version
  res.json({ ok: true });
});

module.exports = router;
