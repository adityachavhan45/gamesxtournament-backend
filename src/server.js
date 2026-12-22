const config = require("./config");
const app = require("./app");
const pool = require("./db/pool");
const { ensureSchema } = require("./db/schema");

async function start() {
  void config.jwtSecret; // fail fast if JWT_SECRET is missing/short
  try {
    await pool.query("SELECT 1");
  } catch (err) {
    console.error(`Can't connect to MySQL (${config.db.host}:${config.db.port}/${config.db.database}):`, err.message);
    console.error("Check backend/.env and run `npm run seed` first.");
    process.exit(1);
  }
  // Creates any missing tables (safe to run every start). Default games come from `npm run seed`.
  await ensureSchema(pool);
  // Express 5 passes listen errors (e.g. port already in use) to this callback.
  app.listen(config.port, (err) => {
    if (err) {
      console.error(err.code === "EADDRINUSE" ? `Port ${config.port} is already used by another program. Stop it, then start the API again.` : err);
      process.exit(1);
    }
    console.log(`API running on http://localhost:${config.port}`);
  });
}

start();
