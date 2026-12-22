const express = require("express");
const pool = require("../db/pool");
const players = require("../db/players");
const { requirePlayer, issuePlayerSession, clearPlayerSession } = require("../middleware/playerAuth");
const { verifyGoogleIdToken } = require("../lib/googleAuth");
const { str } = require("../lib/validate");
const { badRequest, HttpError } = require("../lib/http");

/**
 * Player (normal user) login, Google ONLY (no email/password for players). Uses ONLY the `players`
 * table, admin accounts are in admin_users and log in at /api/admin/auth with email + password.
 * The first Google login creates the player row; later logins update nothing but last_login_at.
 */
const router = express.Router();

const PHONE_RE = /^[6-9]\d{9}$/;
const UID_RE = /^[\p{L}\p{N}#_\-. ]+$/u;

const readName = (v) => str(v, "Name", { min: 2, max: 50 });
const readPhone = (v) => str(v, "Mobile number", { min: 10, max: 10, pattern: PHONE_RE, patternMsg: "Enter a valid 10-digit Indian mobile number." });
const readIgn = (v) => str(v, "In-game name", { min: 3, max: 24 });

/** { gameId: playerId }, only games that exist; empty values dropped. */
async function readGameIds(v) {
  if (v == null) return {};
  if (typeof v !== "object" || Array.isArray(v)) throw badRequest("Game IDs are not valid.");
  const entries = Object.entries(v).filter(([, id]) => typeof id === "string" && id.trim() !== "");
  if (entries.length > 50) throw badRequest("Too many game IDs.");
  if (!entries.length) return {};
  const [rows] = await pool.query("SELECT id FROM games WHERE id IN (?)", [entries.map(([g]) => g)]);
  const known = new Set(rows.map((r) => r.id));
  const out = {};
  for (const [game, id] of entries) {
    if (!known.has(game)) throw badRequest("Selected game doesn't exist.");
    out[game] = str(id, "Game ID", { min: 3, max: 40, pattern: UID_RE, patternMsg: "Game ID contains invalid characters." });
  }
  return out;
}

async function startSession(res, player) {
  await players.touchLastLogin(player.id);
  issuePlayerSession(res, player);
  res.json({ user: players.toSelf(player) });
}

// POST /api/auth/google  { idToken } : Firebase ID token from the Google popup, verified here.
router.post("/google", async (req, res) => {
  const g = await verifyGoogleIdToken(req.body?.idToken);
  let player = await players.findByGoogleUid(g.uid);
  if (!player) {
    const byEmail = await players.findByEmail(g.email);
    if (byEmail) {
      // Same verified email as an older (email/password) player account → link Google to it.
      await players.linkGoogle(byEmail.id, g.uid, g.picture);
    } else {
      await players.insert({ name: g.name, email: g.email, googleUid: g.uid, avatarUrl: g.picture });
    }
    player = await players.findByGoogleUid(g.uid);
  }
  if (player.is_banned) throw new HttpError(403, "This account has been suspended. Contact support.");
  await startSession(res, player);
});

// GET /api/auth/me
router.get("/me", requirePlayer, (req, res) => {
  res.json({ user: players.toSelf(req.player) });
});

// PATCH /api/auth/me  { name, phone, ign, gameIds }
router.patch("/me", requirePlayer, async (req, res) => {
  const b = req.body ?? {};
  await players.updateProfile(req.player.id, {
    name: readName(b.name),
    phone: readPhone(b.phone),
    ign: readIgn(b.ign),
    gameIds: await readGameIds(b.gameIds),
  });
  res.json({ user: players.toSelf(await players.findById(req.player.id)) });
});

// POST /api/auth/logout
router.post("/logout", (req, res) => {
  clearPlayerSession(res);
  res.json({ ok: true });
});

// POST /api/auth/logout-all
router.post("/logout-all", requirePlayer, async (req, res) => {
  await players.bumpTokenVersion(req.player.id);
  clearPlayerSession(res);
  res.json({ ok: true });
});

module.exports = router;
