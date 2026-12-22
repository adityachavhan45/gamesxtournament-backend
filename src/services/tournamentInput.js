/** Validates a tournament from the admin form against its game. */
const v = require("../lib/validate");
const { badRequest } = require("../lib/http");

async function parseTournament(body, { getGame, existing }) {
  const b = body || {};
  // How prizes are won. Either one or both can be on; older clients that send neither mean survival only.
  const survivalBased = b.survivalBased === undefined ? true : v.bool(b.survivalBased, "Survival based");
  const killBased = b.killBased === undefined ? false : v.bool(b.killBased, "Kill based");
  if (!survivalBased && !killBased) throw badRequest("Turn on survival based prizes, kill based prizes, or both.");
  const t = {
    survivalBased,
    killBased,
    perKillPrize: killBased ? v.int(b.perKillPrize, "Prize per kill", { min: 1, max: 100_000 }) : 0,
    title: v.str(b.title, "Title", { min: 5, max: 60 }),
    game: v.str(b.game, "Game", { min: 1, max: 20 }),
    teamSize: v.int(b.teamSize, "Team size", { min: 1, max: 10 }),
    map: v.str(b.map, "Map / mode", { min: 2, max: 60 }),
    entryFee: v.int(b.entryFee, "Entry fee", { min: 0, max: 100_000 }),
    // The pool and breakup belong to survival prizes; kill prizes are paid on top of the pool.
    prizePool: survivalBased ? v.int(b.prizePool, "Prize pool", { min: 0, max: 100_000_000 }) : 0,
    slots: v.int(b.slots, "Slots", { min: 2, max: 1000 }),
    startTime: v.date(b.startTime, "Start time"),
    rules: v.arr(b.rules, "Rule", { min: 1, max: 30 }).map((r) => v.str(r, "Rule", { min: 1, max: 300 })),
    prizeBreakup: (survivalBased ? v.arr(b.prizeBreakup, "Prize row", { min: 1, max: 50 }) : []).map((r) => ({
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

/**
 * `prize` in each input row is the survival prize only. Kill prizes are worked out here (kills × prize per kill)
 * and go to teams that did NOT win a survival prize, so with both modes on the top winners aren't paid twice.
 * Saved rows hold `prize` = the full amount to pay and `killPrize` = the part of it that came from kills.
 */
function parseResults(body, tournament) {
  const b = body || {};
  const survival = !!tournament.survival_based;
  const perKill = tournament.kill_based ? tournament.per_kill_prize : 0;
  const rows = v.arr(b.rows, "Result row", { min: 1, max: 1000 }).map((r) => {
    const row = {
      teamName: v.str(r?.teamName, "Team name", { min: 1, max: 40 }),
      rank: survival ? v.int(r?.rank, "Rank", { min: 1, max: 1000 }) : 0,
      kills: v.int(r?.kills, "Kills", { min: 0, max: 1000 }),
      placementPoints: survival ? v.int(r?.placementPoints, "Placement points", { min: 0, max: 100_000 }) : 0,
      prize: survival ? v.int(r?.prize, "Prize", { min: 0, max: 100_000_000 }) : 0,
    };
    // Points go by placement only; kills never change them.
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
  if (prizes > tournament.prize_pool) throw badRequest(`Total survival prizes (₹${prizes}) exceed the prize pool (₹${tournament.prize_pool}).`);
  for (const r of rows) {
    r.killPrize = r.prize > 0 ? 0 : r.kills * perKill;
    r.prize += r.killPrize;
  }
  if (survival) rows.sort((x, y) => x.rank - y.rank);
  else {
    // Kill based only: most kills first; equal kills share a rank (1, 1, 3).
    rows.sort((x, y) => y.kills - x.kills);
    rows.forEach((r, i) => {
      r.rank = i > 0 && r.kills === rows[i - 1].kills ? rows[i - 1].rank : i + 1;
    });
  }
  return { rows, markCompleted: b.markCompleted !== false };
}

module.exports = { parseTournament, parseRoom, parseResults };
