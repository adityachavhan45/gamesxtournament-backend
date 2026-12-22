/** An error with an HTTP status that the error handler sends to the client as { error }. */
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const badRequest = (msg) => new HttpError(400, msg);
const notFound = (msg = "Not found.") => new HttpError(404, msg);
const conflict = (msg) => new HttpError(409, msg);

/** Parses JSON text from a TEXT column; returns `fallback` when empty or broken. */
function parseJson(text, fallback) {
  if (text == null || text === "") return fallback;
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

module.exports = { HttpError, badRequest, notFound, conflict, parseJson };
