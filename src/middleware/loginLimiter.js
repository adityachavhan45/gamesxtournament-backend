/** Small in-memory limiter: max 5 failed logins per IP+email in 15 minutes. */
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILS = 5;
const fails = new Map();

function key(req, email) {
  return `${req.ip}|${email}`;
}

function isBlocked(req, email) {
  const k = key(req, email);
  const entry = fails.get(k);
  if (!entry) return false;
  if (Date.now() - entry.first > WINDOW_MS) {
    fails.delete(k);
    return false;
  }
  return entry.count >= MAX_FAILS;
}

function recordFail(req, email) {
  const k = key(req, email);
  const entry = fails.get(k);
  if (!entry || Date.now() - entry.first > WINDOW_MS) fails.set(k, { count: 1, first: Date.now() });
  else entry.count += 1;
}

function reset(req, email) {
  fails.delete(key(req, email));
}

setInterval(() => {
  const now = Date.now();
  for (const [k, v] of fails) if (now - v.first > WINDOW_MS) fails.delete(k);
}, WINDOW_MS).unref();

module.exports = { isBlocked, recordFail, reset };
