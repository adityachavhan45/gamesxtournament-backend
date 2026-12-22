const jwt = require("jsonwebtoken");
const config = require("../config");
const adminUsers = require("../db/adminUsers");

const COOKIE_NAME = "gx_admin";
const COOKIE_PATH = "/api/admin";

function cookieOptions() {
  return {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: "lax",
    path: COOKIE_PATH,
    maxAge: config.adminSessionHours * 60 * 60 * 1000,
  };
}

/** The token holds only the admin id + a version number, never the role. */
function issueSession(res, admin) {
  const token = jwt.sign({ sub: String(admin.id), tv: admin.token_version }, config.jwtSecret, {
    expiresIn: `${config.adminSessionHours}h`,
    audience: "gx-admin",
  });
  res.cookie(COOKIE_NAME, token, cookieOptions());
}

function clearSession(res) {
  const { maxAge, ...opts } = cookieOptions();
  void maxAge;
  res.clearCookie(COOKIE_NAME, opts);
}

/** Loads the admin from the database on every request (role is read from the DB, not the token). */
async function requireAdmin(req, res, next) {
  try {
    const token = req.cookies?.[COOKIE_NAME];
    if (!token) return res.status(401).json({ error: "Please log in." });
    let payload;
    try {
      payload = jwt.verify(token, config.jwtSecret, { audience: "gx-admin" });
    } catch {
      clearSession(res);
      return res.status(401).json({ error: "Session expired. Please log in again." });
    }
    const admin = await adminUsers.findById(payload.sub);
    if (!admin || !admin.is_active || admin.token_version !== payload.tv) {
      clearSession(res);
      return res.status(401).json({ error: "Session expired. Please log in again." });
    }
    req.admin = admin;
    next();
  } catch (err) {
    next(err);
  }
}

/**
 * Use after requireAdmin. Normal admins get a plain 404, so they can't
 * even tell that super-admin-only features exist.
 */
function requireSuperAdmin(req, res, next) {
  if (req.admin?.role !== "super_admin") return res.status(404).json({ error: "Not found." });
  next();
}

module.exports = { requireAdmin, requireSuperAdmin, issueSession, clearSession };
