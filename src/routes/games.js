/** Public game catalog (no login). */
const express = require("express");
const games = require("../db/games");
const { notFound } = require("../lib/http");

const router = express.Router();

// GET /api/games?all=1: active games (all=1 also returns switched-off ones, so old tournaments keep their labels)
router.get("/", async (req, res) => {
  res.json({ games: await games.list({ includeInactive: req.query.all === "1" }) });
});

// GET /api/games/counts: open (upcoming + live) tournaments per game
router.get("/counts", async (req, res) => {
  res.json({ counts: await games.openTournamentCounts() });
});

// GET /api/games/:key: by slug (or the game id, for old links)
router.get("/:id", async (req, res) => {
  const key = String(req.params.id);
  const game = /^[a-z0-9-]{1,80}$/.test(key) ? await games.findByKey(key) : null;
  if (!game) throw notFound("Game not found.");
  res.json({ game });
});

module.exports = router;
