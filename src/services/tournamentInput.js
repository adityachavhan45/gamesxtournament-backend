/** Validates a tournament from the admin form against its game. */
const v = require("../lib/validate");
const { badRequest } = require("../lib/http");

async function parseTournament(body, { getGame, existing }) {
  const b = body || {};
  const t = {
    title: v.str(b.title, "Title", { min: 5, max: 60 }),
    game: v.str(b.game, "Game", { min: 1, max: 20 }),
    teamSize: v.int(b.teamSize, "Team size", { min: 1, max: 10 }),
    map: v.str(b.map, "Map / mode", { min: 2, max: 60 }),
    entryFee: v.int(b.entryFee, "Entry fee", { min: 0, max: 100_000 }),
    prizePool: v.int(b.prizePool, "Prize pool", { min: 0, max: 100_000_000 }),
    slots: v.int(b.slots, "Slots", { min: 2, max: 1000 }),
    startTime: v.date(b.startTime, "Start time"),
    rules: v.arr(b.rules, "Rule", { min: 1, max: 30 }).map((r) => v.str(r, "Rule", { min: 1, max: 300 })),
    prizeBreakup: v.arr(b.prizeBreakup, "Prize row", { min: 1, max: 50 }).map((r) => ({
      rank: v.str(r?.rank, "Prize rank label", { min: 1, max: 20 }),
      amount: v.int(r?.amount, "Prize amount", { min: 0, max: 100_000_000 }),
    })),
  };

  const game = await getGame(t.game);
  if (!game) throw badRequest("Selected game doesn't exist.");
  if (!game.active && existing?.game_id !== game.id) throw badRequest(`${game.shortName} is switched off. Turn it on in Games first.`);
  if (!game.teamSizes.includes(t.teamSize)) throw badRequest(`${game.shortName} doesn't support teams of ${t.teamSize}.`);

  const breakupTotal = t.prizeBreakup.reduce((s, r) => s + r.amount, 0);
  if (breakupTotal > t.prizePool) throw badRequest("Prize breakup total exceeds the prize pool.");

  const now = Date.now();
  const startsInFuture = t.startTime.getTime() > now;
  if (!existing) {
    if (!startsInFuture) throw badRequest("Start time must be in the future.");
    t.status = "upcoming";
  } else {
    if (t.slots < existing.filled_slots) throw badRequest(`Slots can't be lower than registered teams (${existing.filled_slots}).`);
    // Completed/cancelled stay as they are; otherwise the status follows the (possibly new) start time.
    t.status = existing.status === "completed" || existing.status === "cancelled" ? existing.status : startsInFuture ? "upcoming" : "live";
  }
  return t;
}

const ROOM_ID_RE = /^\d{5,12}$/;

function parseRoom(body) {
  const b = body || {};
  return {
    roomId: v.str(b.roomId, "Room ID", { min: 5, max: 12, pattern: ROOM_ID_RE, patternMsg: "Room ID must be 5–12 digits." }),
    roomPass: v.str(b.roomPass, "Room password", { min: 3, max: 20 }),
  };
}

function parseResults(body, tournament) {
  const b = body || {};
  const rows = v.arr(b.rows, "Result row", { min: 1, max: 1000 }).map((r) => {
    const row = {
      teamName: v.str(r?.teamName, "Team name", { min: 1, max: 40 }),
      rank: v.int(r?.rank, "Rank", { min: 1, max: 1000 }),
      kills: v.int(r?.kills, "Kills", { min: 0, max: 1000 }),
      placementPoints: v.int(r?.placementPoints, "Placement points", { min: 0, max: 100_000 }),
      prize: v.int(r?.prize, "Prize", { min: 0, max: 100_000_000 }),
    };
    // Prizes go by placement only; kills are kept as a stat.
    row.totalPoints = row.placementPoints;
    return row;
  });
  const names = new Set();
  for (const r of rows) {
    const key = r.teamName.toLowerCase();
    if (names.has(key)) throw badRequest(`Team "${r.teamName}" appears twice.`);
    names.add(key);
  }
  const prizes = rows.reduce((s, r) => s + r.prize, 0);
  if (prizes > tournament.prize_pool) throw badRequest(`Total prizes (₹${prizes}) exceed the prize pool (₹${tournament.prize_pool}).`);
  rows.sort((x, y) => x.rank - y.rank);
  return { rows, markCompleted: b.markCompleted !== false };
}

module.exports = { parseTournament, parseRoom, parseResults };
