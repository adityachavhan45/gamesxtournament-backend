/** Admin: create, edit, cancel and delete tournaments; publish room details; enter results. */
const express = require("express");
const tournaments = require("../db/tournaments");
const games = require("../db/games");
const pool = require("../db/pool");
const { requireAdmin } = require("../middleware/adminAuth");
const registrations = require("../services/registrations");
const { conflict, notFound } = require("../lib/http");
const { idParam, str } = require("../lib/validate");
const { parseTournament, parseRoom, parseResults } = require("../services/tournamentInput");
const { withImages, removeUnused, destroyIfUnused } = require("../services/images");
const { parseSeo, resolveSlug } = require("../services/seoInput");

const router = express.Router();
router.use(requireAdmin);

const STATUSES = ["upcoming", "live", "completed", "cancelled"];
const toAdmin = (row) => tournaments.toTournament(row, { withRoom: true });

/** `:id` is the slug or the numeric id. */
async function load(req) {
  const key = String(req.params.id);
  const row = /^[a-z0-9-]{1,80}$/.test(key) ? await tournaments.findRowByKey(key) : null;
  if (!row) throw notFound("Tournament not found.");
  return row;
}

// GET /api/admin/tournaments?search=&status=
router.get("/", async (req, res) => {
  const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 60) : "";
  const status = STATUSES.includes(req.query.status) ? req.query.status : undefined;
  res.json({ tournaments: await tournaments.listAdmin({ search, status }) });
});

// GET /api/admin/tournaments/stats: dashboard numbers
router.get("/stats", async (req, res) => {
  const [[p]] = await pool.query("SELECT COUNT(*) AS n FROM players");
  const [[r]] = await pool.query("SELECT COUNT(*) AS n FROM tournament_registrations WHERE removed_at IS NULL AND created_at >= UTC_TIMESTAMP() - INTERVAL 1 DAY");
  const [[m]] = await pool.query(
    `SELECT COALESCE(SUM(CASE WHEN type = 'entry_fee' THEN -amount WHEN type = 'refund' THEN -amount ELSE 0 END), 0) AS revenue,
            COALESCE(SUM(CASE WHEN type = 'prize' THEN amount ELSE 0 END), 0) AS prizes FROM wallet_transactions`,
  );
  const [[w]] = await pool.query("SELECT COUNT(*) AS n FROM withdrawal_requests WHERE status = 'pending'");
  res.json({
    activeTournaments: await tournaments.activeCount(),
    totalUsers: Number(p.n),
    registrationsToday: Number(r.n),
    revenue: Number(m.revenue),
    prizesPaid: Number(m.prizes),
    pendingWithdrawals: Number(w.n),
  });
});

// GET /api/admin/tournaments/registrations/recent?count=8: newest registrations across tournaments
router.get("/registrations/recent", async (req, res) => {
  const count = Math.min(50, Math.max(1, Number(req.query.count) || 8));
  const [rows] = await pool.query(
    `SELECT g.*, t.title AS tournament_title, t.slug AS tournament_slug, p.name AS player_name FROM tournament_registrations g
       JOIN tournaments t ON t.id = g.tournament_id JOIN players p ON p.id = g.player_id WHERE g.removed_at IS NULL ORDER BY g.id DESC LIMIT ?`,
    [count],
  );
  res.json({ registrations: rows.map((r) => ({ ...registrations.toRegistration(r), tournamentTitle: r.tournament_title, tournamentSlug: r.tournament_slug || undefined, userName: r.player_name })) });
});

// GET /api/admin/tournaments/:id: includes room details
router.get("/:id", async (req, res) => {
  res.json({ tournament: toAdmin(await load(req)) });
});

// POST /api/admin/tournaments
router.post("/", async (req, res) => {
  const input = await parseTournament(req.body, { getGame: games.find });
  input.seo = parseSeo(req.body);
  input.slug = await resolveSlug(input.seo, input.title, (s) => tournaments.slugTaken(s));
  const id = await withImages("tournaments", async (images) => {
    input.image = await images.image(req.body?.image, null);
    return tournaments.insert(input, req.admin.id);
  });
  res.status(201).json({ tournament: toAdmin(await tournaments.findRow(id)) });
});

// PUT /api/admin/tournaments/:id
router.put("/:id", async (req, res) => {
  const existing = await load(req);
  const input = await parseTournament(req.body, { getGame: games.find, existing });
  input.seo = parseSeo(req.body);
  input.slug = await resolveSlug(input.seo, input.title, (s) => tournaments.slugTaken(s, existing.id), existing.slug);
  await withImages("tournaments", async (images) => {
    input.image = await images.image(req.body?.image, existing.image);
    await tournaments.update(existing.id, input);
  });
  await removeUnused([existing.image], [input.image]);
  res.json({ tournament: toAdmin(await tournaments.findRow(existing.id)) });
});

// POST /api/admin/tournaments/:id/cancel: also refunds every entry fee to the players' wallets
router.post("/:id/cancel", async (req, res) => {
  const t = await load(req);
  if (t.status === "completed") throw conflict("Completed tournaments can't be cancelled.");
  if (t.status !== "cancelled") await tournaments.setStatus(t.id, "cancelled");
  const refunded = await registrations.refundAll(t.id, t.title, req.admin.id);
  res.json({ tournament: toAdmin(await tournaments.findRow(t.id)), refunded });
});

// GET /api/admin/tournaments/:id/registrations: all current teams (not the removed ones) with player name/email and game IDs
router.get("/:id/registrations", async (req, res) => {
  const t = await load(req);
  const [rows] = await pool.query(
    "SELECT g.*, p.name AS player_name, p.email AS player_email FROM tournament_registrations g JOIN players p ON p.id = g.player_id WHERE g.tournament_id = ? AND g.removed_at IS NULL ORDER BY g.id",
    [t.id],
  );
  res.json({
    registrations: rows.map((r) => ({ ...registrations.toRegistration(r), tournamentTitle: t.title, userName: r.player_name, userEmail: r.player_email })),
  });
});

// POST /api/admin/tournaments/:id/registrations/:regId/remove  { reason?: string }: refunds the entry fee and frees the slot
router.post("/:id/registrations/:regId/remove", async (req, res) => {
  const t = await load(req);
  const regId = idParam(req.params.regId);
  if (!regId) throw notFound("Registration not found.");
  const reason = str(req.body?.reason, "Reason", { max: 200, required: false });
  res.json(await registrations.removeOne(t.id, regId, { reason }, req.admin.id));
});

// POST /api/admin/tournaments/:id/pay-prizes: credits each result's prize to the matching team's wallet (once per team)
router.post("/:id/pay-prizes", async (req, res) => {
  const t = await load(req);
  if (t.status !== "completed") throw conflict("Save the results and mark the tournament completed first.");
  res.json({ report: await registrations.payPrizes(t.id, t.title, req.admin.id) });
});

// PUT /api/admin/tournaments/:id/room  { roomId, roomPass }
router.put("/:id/room", async (req, res) => {
  const t = await load(req);
  if (t.status === "completed" || t.status === "cancelled") throw conflict(`This tournament is ${t.status}.`);
  const { roomId, roomPass } = parseRoom(req.body);
  await tournaments.setRoom(t.id, roomId, roomPass);
  res.json({ tournament: toAdmin(await tournaments.findRow(t.id)) });
});

// PUT /api/admin/tournaments/:id/results  { rows: [...], markCompleted?: boolean }
router.put("/:id/results", async (req, res) => {
  const t = await load(req);
  if (t.status === "cancelled") throw conflict("Results can't be saved for a cancelled tournament.");
  const { rows, markCompleted } = parseResults(req.body, t);
  await tournaments.replaceResults(t.id, rows, markCompleted);
  res.json({ results: await tournaments.results(t.id) });
});

// DELETE /api/admin/tournaments/:id: only before anyone has registered, or once cancelled/completed
router.delete("/:id", async (req, res) => {
  const t = await load(req);
  if (t.filled_slots > 0 && (t.status === "upcoming" || t.status === "live")) {
    throw conflict("Teams have registered for this tournament. Cancel it first (entry fees get refunded), then delete it.");
  }
  await tournaments.remove(t.id);
  const images = await destroyIfUnused([t.image]);
  res.json({ ok: true, images });
});

module.exports = router;
