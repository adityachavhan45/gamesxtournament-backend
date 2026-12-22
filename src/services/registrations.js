const pool = require("../db/pool");
const { parseJson, HttpError, badRequest, conflict } = require("../lib/http");
const { str } = require("../lib/validate");
const { inTransaction, applyTx } = require("./wallet");

/** Room ID/password unlock for registered teams this long before the start. */
const ROOM_RELEASE_MS = 15 * 60_000;
const UID_RE = /^[\p{L}\p{N}#_\-. ]+$/u;

function toRegistration(row) {
  return {
    id: String(row.id),
    tournamentId: String(row.tournament_id),
    userId: String(row.player_id),
    teamName: row.team_name,
    players: parseJson(row.players, []),
    paymentStatus: row.status,
    entryFee: row.entry_fee,
    ...(row.removed_at ? { removedAt: new Date(row.removed_at).toISOString(), removeReason: row.remove_reason || "" } : {}),
    createdAt: new Date(row.created_at).toISOString(),
  };
}

/** Room details for a registered player, only from 15 minutes before the start until it ends. */
function roomFor(t) {
  if (!t.room_id || t.status === "completed" || t.status === "cancelled") return null;
  if (Date.now() < new Date(t.start_time).getTime() - ROOM_RELEASE_MS) return null;
  return { roomId: t.room_id, roomPass: t.room_pass || "" };
}

function parseJoin(body, teamSize) {
  const teamName = str(body?.teamName, "Team name", { min: 3, max: 24 });
  const list = body?.players;
  if (!Array.isArray(list) || list.length !== teamSize) throw badRequest(`This tournament needs exactly ${teamSize} player(s) per team.`);
  const players = list.map((p, i) => ({
    ign: str(p?.ign, `Player ${i + 1} in-game name`, { min: 3, max: 24 }),
    uid: str(p?.uid, `Player ${i + 1} game ID`, { min: 3, max: 40, pattern: UID_RE, patternMsg: `Player ${i + 1} game ID contains invalid characters.` }),
  }));
  return { teamName, players };
}

/**
 * Joins a tournament and pays the entry fee from the wallet, all in one transaction
 * (tournament row locked so two players can't take the last slot).
 */
async function join(playerId, tournamentId, body) {
  return inTransaction(async (conn) => {
    await conn.query("UPDATE tournaments SET status = 'live' WHERE id = ? AND status = 'upcoming' AND start_time <= UTC_TIMESTAMP()", [tournamentId]);
    const [[t]] = await conn.query("SELECT id, title, team_size, entry_fee, slots, filled_slots, status FROM tournaments WHERE id = ? FOR UPDATE", [tournamentId]);
    if (!t) throw new HttpError(404, "Tournament not found.");
    if (t.status !== "upcoming") throw conflict("Registrations are closed for this tournament.");
    if (t.filled_slots >= t.slots) throw conflict("All slots are full.");
    const { teamName, players } = parseJoin(body, t.team_size);
    const [mine] = await conn.query("SELECT id, removed_at FROM tournament_registrations WHERE tournament_id = ? AND player_id = ? LIMIT 1", [t.id, playerId]);
    if (mine.length && !mine[0].removed_at) throw conflict("You have already joined this tournament.");
    // Removed earlier by an admin: joining again replaces the old entry. It gets a new id, so its fee/refund/prize references are new too.
    if (mine.length) await conn.query("DELETE FROM tournament_registrations WHERE id = ?", [mine[0].id]);
    const [team] = await conn.query("SELECT id FROM tournament_registrations WHERE tournament_id = ? AND team_name = ? LIMIT 1", [t.id, teamName]);
    if (team.length) throw conflict("Team name already taken in this tournament.");

    const [res] = await conn.query("INSERT INTO tournament_registrations (tournament_id, player_id, team_name, players, entry_fee) VALUES (?, ?, ?, ?, ?)", [
      t.id, playerId, teamName, JSON.stringify(players), t.entry_fee,
    ]);
    if (t.entry_fee > 0) {
      await applyTx(conn, playerId, -t.entry_fee, {
        type: "entry_fee",
        description: `Entry fee: ${t.title}`,
        tournamentId: t.id,
        reference: `entry:${res.insertId}`,
        insufficientMessage: `Not enough balance. Entry fee is ₹${t.entry_fee}. Add money to your wallet first.`,
      });
    }
    await conn.query("UPDATE tournaments SET filled_slots = filled_slots + 1 WHERE id = ?", [t.id]);
    const [[row]] = await conn.query("SELECT * FROM tournament_registrations WHERE id = ?", [res.insertId]);
    return toRegistration(row);
  });
}

/**
 * Admin removes one team from an upcoming/live tournament and frees its slot, in one transaction.
 * The registration row stays as a record until the player joins again:
 * the entry fee always goes back to the wallet (status "refunded"; "removed" when there was no fee).
 */
async function removeOne(tournamentId, registrationId, { reason }, adminId) {
  return inTransaction(async (conn) => {
    const [[t]] = await conn.query("SELECT id, title, status FROM tournaments WHERE id = ? FOR UPDATE", [tournamentId]);
    if (!t) throw new HttpError(404, "Tournament not found.");
    if (t.status !== "upcoming" && t.status !== "live") throw conflict(`This tournament is ${t.status}. Players can't be removed now.`);
    const [[r]] = await conn.query("SELECT * FROM tournament_registrations WHERE id = ? AND tournament_id = ? FOR UPDATE", [registrationId, t.id]);
    if (!r) throw new HttpError(404, "Registration not found.");
    if (r.status !== "paid") throw conflict("This player has already been removed.");

    const refunded = r.entry_fee;
    if (refunded) {
      await applyTx(conn, r.player_id, refunded, {
        type: "refund",
        description: `Refund: ${t.title} (removed by admin)`,
        tournamentId: t.id,
        reference: `refund:${r.id}`,
        adminId,
      });
    }
    await conn.query("UPDATE tournament_registrations SET status = ?, removed_at = UTC_TIMESTAMP(), remove_reason = ?, removed_by = ? WHERE id = ?", [
      refunded ? "refunded" : "removed", reason || null, adminId, r.id,
    ]);
    await conn.query("DELETE FROM tournament_results WHERE tournament_id = ? AND team_name = ?", [t.id, r.team_name]);
    await conn.query("UPDATE tournaments SET filled_slots = filled_slots - 1 WHERE id = ? AND filled_slots > 0", [t.id]);
    const [[row]] = await conn.query("SELECT * FROM tournament_registrations WHERE id = ?", [r.id]);
    return { registration: toRegistration(row), refunded };
  });
}

/** Refunds every paid entry of a cancelled tournament back to the wallets. Safe to run again. */
async function refundAll(tournamentId, title, adminId) {
  const [regs] = await pool.query("SELECT id, player_id, entry_fee FROM tournament_registrations WHERE tournament_id = ? AND status = 'paid'", [tournamentId]);
  let refunded = 0;
  for (const r of regs) {
    await inTransaction(async (conn) => {
      const [[cur]] = await conn.query("SELECT status FROM tournament_registrations WHERE id = ? FOR UPDATE", [r.id]);
      if (cur.status !== "paid") return;
      if (r.entry_fee > 0) {
        await applyTx(conn, r.player_id, r.entry_fee, {
          type: "refund",
          description: `Refund: ${title} (cancelled)`,
          tournamentId,
          reference: `refund:${r.id}`,
          adminId,
        });
      }
      await conn.query("UPDATE tournament_registrations SET status = 'refunded' WHERE id = ?", [r.id]);
      refunded += 1;
    });
  }
  return refunded;
}

/**
 * Credits each result's prize to the wallet of the player whose team name matches.
 * Each team is paid once (reference prize:<registration id>), so pressing it again only pays new/missing ones.
 */
async function payPrizes(tournamentId, title, adminId) {
  const [rows] = await pool.query(
    `SELECT r.team_name, r.prize, g.id AS reg_id, g.player_id
       FROM tournament_results r
       LEFT JOIN tournament_registrations g ON g.tournament_id = r.tournament_id AND g.team_name = r.team_name AND g.status = 'paid'
      WHERE r.tournament_id = ? AND r.prize > 0`,
    [tournamentId],
  );
  const report = { paid: [], alreadyPaid: [], unmatched: [] };
  for (const r of rows) {
    if (!r.reg_id) {
      report.unmatched.push(r.team_name);
      continue;
    }
    const out = await inTransaction((conn) =>
      applyTx(conn, r.player_id, r.prize, {
        type: "prize",
        description: `Prize: ${title} (${r.team_name})`,
        tournamentId,
        reference: `prize:${r.reg_id}`,
        adminId,
      }),
    );
    (out.duplicate ? report.alreadyPaid : report.paid).push({ teamName: r.team_name, amount: r.prize });
  }
  return report;
}

module.exports = { toRegistration, roomFor, join, removeOne, refundAll, payPrizes, ROOM_RELEASE_MS };
