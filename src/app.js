const express = require("express");
const cookieParser = require("cookie-parser");
const config = require("./config");
const { HttpError } = require("./lib/http");
const { UPLOADS_DIR } = require("./lib/uploads");
const adminAuthRoutes = require("./routes/adminAuth");
const playerAuthRoutes = require("./routes/playerAuth");
const walletRoutes = require("./routes/wallet");
const paymentsRoutes = require("./routes/payments");
const meRoutes = require("./routes/me");
const adminPlayersRoutes = require("./routes/adminPlayers");
const adminWithdrawalsRoutes = require("./routes/adminWithdrawals");
const gamesRoutes = require("./routes/games");
const tournamentsRoutes = require("./routes/tournaments");
const adminGamesRoutes = require("./routes/adminGames");
const adminTournamentsRoutes = require("./routes/adminTournaments");
const adminAdminsRoutes = require("./routes/adminAdmins");
const seoRoutes = require("./routes/seo");
const postsRoutes = require("./routes/posts");
const { postsRouter } = require("./routes/adminPosts");

const app = express();

app.disable("x-powered-by");
// Behind the Next.js proxy (dev) / nginx (VPS): trust the first proxy so req.ip is the real client.
app.set("trust proxy", 1);
// Forms with images send them as base64 (they're uploaded to Cloudinary from here), so they get bigger limits.
// Razorpay webhook needs the raw body to check its signature.
app.use("/api/payments/razorpay/webhook", express.raw({ type: "*/*", limit: "1mb" }));
app.use("/api/admin/games", express.json({ limit: "15mb" }));
app.use("/api/admin/tournaments", express.json({ limit: "5mb" }));
app.use("/api/admin/posts", express.json({ limit: "20mb" }));
app.use(express.json({ limit: "100kb" }));
app.use(cookieParser());

// CORS only for calling the API directly from the frontend origin (the Next.js proxy doesn't need it).
app.use((req, res, next) => {
  if (req.headers.origin === config.frontendUrl) {
    res.setHeader("Access-Control-Allow-Origin", config.frontendUrl);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
    res.setHeader("Vary", "Origin");
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

// Old local uploads only (new images go to Cloudinary). File names are random, so they can be cached long.
app.use(
  "/api/uploads",
  express.static(UPLOADS_DIR, {
    index: false,
    dotfiles: "deny",
    immutable: true,
    maxAge: "30d",
    setHeaders: (res) => res.setHeader("X-Content-Type-Options", "nosniff"),
  }),
);
app.use("/api/uploads", (req, res) => res.status(404).json({ error: "Not found." }));

app.use("/api", (req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

app.get("/api/health", (req, res) => res.json({ ok: true }));
app.use("/api/admin/auth", adminAuthRoutes);
app.use("/api/auth", playerAuthRoutes);
app.use("/api/wallet", walletRoutes);
app.use("/api/payments", paymentsRoutes);
app.use("/api/me", meRoutes);
app.use("/api/admin/players", adminPlayersRoutes);
app.use("/api/admin/withdrawals", adminWithdrawalsRoutes);
app.use("/api/admin/games", adminGamesRoutes);
app.use("/api/admin/tournaments", adminTournamentsRoutes);
app.use("/api/admin/admins", adminAdminsRoutes);
app.use("/api/admin/posts/blog", postsRouter("blog"));
app.use("/api/admin/posts/news", postsRouter("news"));
app.use("/api/games", gamesRoutes);
app.use("/api/tournaments", tournamentsRoutes);
app.use("/api/seo", seoRoutes);
app.use("/api/posts", postsRoutes);

app.use("/api", (req, res) => res.status(404).json({ error: "Not found." }));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err.type === "entity.too.large") return res.status(413).json({ error: "That's too much data in one go. Use fewer or smaller images." });
  if (err.type === "entity.parse.failed") return res.status(400).json({ error: "Invalid request." });
  if (err.code === "ER_DUP_ENTRY" && /uq_reg_team/.test(err.message)) return res.status(409).json({ error: "Team name already taken in this tournament." });
  if (err.code === "ER_DUP_ENTRY" && /uq_reg_player/.test(err.message)) return res.status(409).json({ error: "You have already joined this tournament." });
  if (err.code === "ER_DUP_ENTRY") return res.status(409).json({ error: "That already exists." });
  if (err.code === "ER_ROW_IS_REFERENCED_2" || err.code === "ER_ROW_IS_REFERENCED") return res.status(409).json({ error: "It's still in use, so it can't be deleted." });
  if (err.code === "ER_NO_REFERENCED_ROW_2" || err.code === "ER_NO_REFERENCED_ROW") return res.status(400).json({ error: "Selected game doesn't exist." });
  console.error(err);
  res.status(500).json({ error: "Something went wrong. Please try again." });
});

module.exports = app;
