const bcrypt = require("bcryptjs");
const { badRequest } = require("./http");

const ROUNDS = 12;

/** Same rules as the admin panel: 8–72 chars (bcrypt uses at most 72 bytes), at least one letter and one number. */
function checkNewPassword(v, label = "New password") {
  if (typeof v !== "string" || v.length < 8) throw badRequest(`${label} must be at least 8 characters.`);
  if (Buffer.byteLength(v, "utf8") > 72) throw badRequest(`${label} is too long (max 72 characters).`);
  if (!/[A-Za-z]/.test(v)) throw badRequest(`${label} must include at least one letter.`);
  if (!/\d/.test(v)) throw badRequest(`${label} must include at least one number.`);
  return v;
}

const hash = (password) => bcrypt.hash(password, ROUNDS);
const verify = (password, passwordHash) => bcrypt.compare(password, passwordHash);

module.exports = { checkNewPassword, hash, verify };
