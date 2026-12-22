/**
 * Small input checkers. Each one throws a 400 HttpError with a message the admin can act on.
 * They only ever return clean, typed values, never the raw request body.
 */
const { badRequest } = require("./http");

function str(v, label, { min = 0, max = 255, required = true, pattern, patternMsg } = {}) {
  if (v == null || v === "") {
    if (required && min > 0) throw badRequest(`${label} is required.`);
    return "";
  }
  if (typeof v !== "string") throw badRequest(`${label} must be text.`);
  const s = v.trim();
  if (s.length < min) throw badRequest(min === 1 ? `${label} is required.` : `${label} must be at least ${min} characters.`);
  if (s.length > max) throw badRequest(`${label} must be at most ${max} characters.`);
  if (pattern && !pattern.test(s)) throw badRequest(patternMsg || `${label} is not valid.`);
  return s;
}

function int(v, label, { min = 0, max = 2_000_000_000 } = {}) {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isInteger(n)) throw badRequest(`${label} must be a whole number.`);
  if (n < min) throw badRequest(`${label} must be at least ${min}.`);
  if (n > max) throw badRequest(`${label} must be at most ${max}.`);
  return n;
}

function bool(v, label) {
  if (typeof v !== "boolean") throw badRequest(`${label} must be true or false.`);
  return v;
}

function oneOf(v, label, values) {
  if (!values.includes(v)) throw badRequest(`${label} must be one of: ${values.join(", ")}.`);
  return v;
}

function arr(v, label, { min = 0, max = 100 } = {}) {
  if (!Array.isArray(v)) throw badRequest(`${label} must be a list.`);
  if (v.length < min) throw badRequest(min === 1 ? `Add at least one ${label.toLowerCase()}.` : `${label} needs at least ${min} items.`);
  if (v.length > max) throw badRequest(`${label} can have at most ${max} items.`);
  return v;
}

/** ISO date string → Date. */
function date(v, label) {
  if (typeof v !== "string") throw badRequest(`${label} is required.`);
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw badRequest(`${label} is not a valid date.`);
  return d;
}

/** Route ids for tournaments are positive integers. */
function idParam(v) {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n <= 4_294_967_295 ? n : null;
}

module.exports = { str, int, bool, oneOf, arr, date, idParam };
