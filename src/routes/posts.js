/** Public blog and news (no login). Only published posts whose publish time has come are returned. */
const express = require("express");
const posts = require("../db/posts");
const { notFound } = require("../lib/http");
const { POST_TYPES } = require("../services/postInput");

const SLUG_RE = /^[a-z0-9-]{1,80}$/;
const clampInt = (raw, def, min, max) => {
  const n = Number.parseInt(String(raw ?? ""), 10);
  return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : def;
};

const router = express.Router();

/** Only /blog/... and /news/... exist. */
router.param("type", (req, res, next, type) => (POST_TYPES.includes(type) ? next() : next(notFound())));

// GET /api/posts/:type?category=&page=&pageSize=
router.get("/:type", async (req, res) => {
  const category = typeof req.query.category === "string" && req.query.category.length <= 40 ? req.query.category : undefined;
  res.json(
    await posts.listPublic({
      type: req.params.type,
      category,
      page: clampInt(req.query.page, 1, 1, 10_000),
      pageSize: clampInt(req.query.pageSize, 6, 1, 24),
    }),
  );
});

// GET /api/posts/:type/categories
router.get("/:type/categories", async (req, res) => {
  res.json({ categories: await posts.categories(req.params.type) });
});

// GET /api/posts/:type/latest?count=3
router.get("/:type/latest", async (req, res) => {
  res.json({ posts: await posts.latest(req.params.type, clampInt(req.query.count, 3, 1, 12)) });
});

// GET /api/posts/:type/:slug
router.get("/:type/:slug", async (req, res) => {
  const slug = String(req.params.slug);
  const post = SLUG_RE.test(slug) ? await posts.findPublic(req.params.type, slug) : null;
  if (!post) throw notFound("Post not found.");
  res.json({ post });
});

// GET /api/posts/:type/:slug/related?count=3
router.get("/:type/:slug/related", async (req, res) => {
  const slug = String(req.params.slug);
  const post = SLUG_RE.test(slug) ? await posts.findPublic(req.params.type, slug) : null;
  if (!post) throw notFound("Post not found.");
  res.json({ posts: await posts.related(req.params.type, Number(post.id), post.category, clampInt(req.query.count, 3, 1, 6)) });
});

module.exports = router;
