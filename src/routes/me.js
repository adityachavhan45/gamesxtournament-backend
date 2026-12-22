/** Logged-in player's own data (besides profile/auth and wallet). */
const express = require("express");
const pool = require("../db/pool");
const tournaments = require("../db/tournaments");
const { requirePlayer } = require("../middleware/playerAuth");
const registrations = require("../services/registrations");

const router = express.Router();
router.use(requirePlayer);

// GET /api/me/registrations: my teams with their tournaments (room details when released)
router.get("/registrations", async (req, res) => {
  await tournaments.refreshStatuses();
  const [regs] = await pool.query("SELECT * FROM tournament_registrations WHERE player_id = ? ORDER BY id DESC LIMIT 200", [req.player.id]);
  const out = [];
  for (const r of regs) {
    const row = await tournaments.findRow(r.tournament_id);
    if (!row) continue;
    const t = tournaments.toTournament(row);
    const room = r.status === "paid" ? registrations.roomFor(row) : null;
    out.push({ registration: registrations.toRegistration(r), tournament: room ? { ...t, ...room } : t });
  }
  res.json({ registrations: out });
});

module.exports = router;
