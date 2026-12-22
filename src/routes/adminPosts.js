/**
 * Admin: blog articles and news. Mounted twice, /api/admin/posts/blog and /api/admin/posts/news,
 * so each type has its own routes and a post can only be read or changed under its own type.
 */
const express = require("express");
const posts = require("../db/posts");
const { requireAdmin } = require("../middleware/adminAuth");
const { notFound } = require("../lib/http");
const v = require("../lib/validate");
const { withImages, imagesInHtml, removeUnused, destroyIfUnused } = require("../services/images");
const { parsePostFields, cleanContent, checkContentLength, POST_TYPES } = require("../services/postInput");
const { parseSeo, resolveSlug } = require("../services/seoInput");

const allImages = (p) => [p?.image, ...imagesInHtml(p?.content)];

function postsRouter(type) {
  if (!POST_TYPES.includes(type)) throw new Error(`Unknown post type: ${type}`);
  const router = express.Router();
  router.use(requireAdmin);

  /** The post with this slug or numeric id, only if it belongs to this type. Drafts included. */
  async function load(key) {
    const id = v.idParam(key);
    const post = id ? await posts.find(id) : await posts.findBySlug(type, String(key));
    if (!post || post.type !== type) throw notFound("Post not found.");
    return post;
  }

  /** Validates the form, uploads the cover + content images to Cloudinary, then runs `write`. */
  async function save(body, current, write) {
    const fields = parsePostFields(body);
    const content = cleanContent(body?.content);
    const seo = parseSeo(body);
    const slug = await resolveSlug(seo, fields.title, (s) => posts.slugTaken(type, s, current ? Number(current.id) : null), current?.slug ?? null);
    return withImages(type === "blog" ? "blog" : "news", async (images) => {
      const image = await images.image(body?.image, current?.image ?? null);
      const html = checkContentLength(await images.html(content));
      return write({ ...fields, seo, slug, image, content: html });
    });
  }

  // GET /api/admin/posts/:type
  router.get("/", async (req, res) => {
    res.json({ posts: await posts.listAdmin(type) });
  });

  // GET /api/admin/posts/:type/:id
  router.get("/:id", async (req, res) => {
    res.json({ post: await load(req.params.id) });
  });

  // POST /api/admin/posts/:type
  router.post("/", async (req, res) => {
    const post = await save(req.body, null, async (p) => posts.find(await posts.insert(type, p, req.admin.id)));
    res.status(201).json({ post });
  });

  // PUT /api/admin/posts/:type/:id
  router.put("/:id", async (req, res) => {
    const before = await load(req.params.id);
    const post = await save(req.body, before, async (p) => {
      await posts.update(Number(before.id), p);
      return posts.find(Number(before.id));
    });
    // Delete images from Cloudinary that the post no longer uses.
    await removeUnused(allImages(before), allImages(post));
    res.json({ post });
  });

  // PATCH /api/admin/posts/:type/:id/published  { published: boolean }
  router.patch("/:id/published", async (req, res) => {
    const published = v.bool(req.body?.published, "Published");
    const post = await load(req.params.id);
    await posts.setPublished(Number(post.id), published);
    res.json({ post: await posts.find(Number(post.id)) });
  });

  // DELETE /api/admin/posts/:type/:id
  router.delete("/:id", async (req, res) => {
    const post = await load(req.params.id);
    if (!(await posts.remove(Number(post.id)))) throw notFound("Post not found.");
    const images = await destroyIfUnused(allImages(post));
    res.json({ ok: true, images });
  });

  return router;
}

module.exports = { postsRouter };
