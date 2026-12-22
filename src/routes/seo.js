/** Data the website needs for search engines (sitemap). Public, no login. */
const express = require("express");
const games = require("../db/games");
const tournaments = require("../db/tournaments");
const posts = require("../db/posts");

const router = express.Router();

// GET /api/seo/sitemap: indexable games, tournaments and posts with their last change
router.get("/sitemap", async (req, res) => {
  const [g, t, p] = await Promise.all([games.listForSitemap(), tournaments.listForSitemap(), posts.listForSitemap()]);
  res.json({ games: g, tournaments: t, posts: p });
});

module.exports = router;
