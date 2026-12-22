const jwt = require("jsonwebtoken");
const config = require("../config");
const players = require("../db/players");

/** Separate cookie + audience from the admin session, so one can never be used as the other. */
const COOKIE_NAME = "gx_player";
const COOKIE_PATH = "/api";
const AUDIENCE = "gx-player";

function cookieOptions() {
  return {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: "lax",
    path: COOKIE_PATH,
    maxAge: config.playerSessionDays * 24 * 60 * 60 * 1000,
  };
}

function issuePlayerSession(res, player) {
  const token = jwt.sign({ sub: String(player.id), tv: player.token_version }, config.jwtSecret, {
    expiresIn: `${config.playerSessionDays}d`,
    audience: AUDIENCE,
  });
  res.cookie(COOKIE_NAME, token, cookieOptions());
}

function clearPlayerSession(res) {
  const { maxAge, ...opts } = cookieOptions();
  void maxAge;
  res.clearCookie(COOKIE_NAME, opts);
}

/** Loads the player from the `players` table on every request. Banned players are logged out. */
async function requirePlayer(req, res, next) {
  try {
    const token = req.cookies?.[COOKIE_NAME];
    if (!token) return res.status(401).json({ error: "Please log in." });
    let payload;
    try {
      payload = jwt.verify(token, config.jwtSecret, { audience: AUDIENCE });
    } catch {
      clearPlayerSession(res);
      return res.status(401).json({ error: "Session expired. Please log in again." });
    }
    const player = await players.findById(payload.sub);
    if (!player || player.token_version !== payload.tv) {
      clearPlayerSession(res);
      return res.status(401).json({ error: "Session expired. Please log in again." });
    }
    if (player.is_banned) {
      clearPlayerSession(res);
      return res.status(403).json({ error: "This account has been suspended. Contact support." });
    }
    req.player = player;
    next();
  } catch (err) {
    next(err);
  }
}

module.exports = { requirePlayer, issuePlayerSession, clearPlayerSession };
