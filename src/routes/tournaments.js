/**
 * Public tournaments (no login), plus join / my registration for logged-in players.
 * Room ID/password are only sent to a registered player, 15 minutes before the start.
 */
const express = require("express");
const tournaments = require("../db/tournaments");
const pool = require("../db/pool");
const { notFound } = require("../lib/http");
const { requirePlayer } = require("../middleware/playerAuth");
const registrations = require("../services/registrations");

const router = express.Router();

const STATUSES = ["upcoming", "live", "completed", "cancelled"];

// GET /api/tournaments?game=&teamSize=&status=&price=free|paid&sort=start|prize
router.get("/", async (req, res) => {
  const q = req.query;
  const teamSize = Number(q.teamSize);
  const filters = {
    game: typeof q.game === "string" && /^[a-z0-9]{2,20}$/.test(q.game) ? q.game : undefined,
    teamSize: Number.isInteger(teamSize) && teamSize > 0 ? teamSize : undefined,
    status: STATUSES.includes(q.status) ? q.status : undefined,
    price: q.price === "free" || q.price === "paid" ? q.price : undefined,
    sort: q.sort === "prize" ? "prize" : "start",
  };
  res.json({ tournaments: await tournaments.listPublic(filters) });
});

// GET /api/tournaments/stats: totals for the home page
router.get("/stats", async (req, res) => {
  res.json({ stats: await tournaments.publicStats() });
});

/** By slug, or by numeric id for old links. */
async function load(req) {
  const key = String(req.params.id);
  const row = /^[a-z0-9-]{1,80}$/.test(key) ? await tournaments.findRowByKey(key) : null;
  if (!row) throw notFound("Tournament not found.");
  return row;
}

// GET /api/tournaments/:key
router.get("/:id", async (req, res) => {
  res.json({ tournament: tournaments.toTournament(await load(req)) });
});

// GET /api/tournaments/:id/results
router.get("/:id/results", async (req, res) => {
  const row = await load(req);
  res.json({ results: await tournaments.results(row.id) });
});

// GET /api/tournaments/:id/teams: registered team names + IGNs (no game IDs)
router.get("/:id/teams", async (req, res) => {
  const row = await load(req);
  const [regs] = await pool.query("SELECT * FROM tournament_registrations WHERE tournament_id = ? AND status = 'paid' ORDER BY id", [row.id]);
  res.json({
    teams: regs.map((r) => {
      const reg = registrations.toRegistration(r);
      return { id: reg.id, teamName: reg.teamName, players: reg.players.map((p) => ({ ign: p.ign, uid: "" })) };
    }),
  });
});

// GET /api/tournaments/:id/my-registration: { registration | null, room | null }
router.get("/:id/my-registration", requirePlayer, async (req, res) => {
  const row = await load(req);
  const [[reg]] = await pool.query("SELECT * FROM tournament_registrations WHERE tournament_id = ? AND player_id = ? LIMIT 1", [row.id, req.player.id]);
  res.json({
    registration: reg ? registrations.toRegistration(reg) : null,
    room: reg && reg.status === "paid" ? registrations.roomFor(row) : null,
  });
});

// POST /api/tournaments/:id/join  { teamName, players: [{ ign, uid }] }: entry fee is taken from the wallet
router.post("/:id/join", requirePlayer, async (req, res) => {
  const row = await load(req);
  const registration = await registrations.join(req.player.id, row.id, req.body);
  const [[p]] = await pool.query("SELECT wallet_balance FROM players WHERE id = ?", [req.player.id]);
  res.status(201).json({ registration, balance: p.wallet_balance });
});

module.exports = router;
