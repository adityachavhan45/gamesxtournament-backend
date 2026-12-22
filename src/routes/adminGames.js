/** Admin: add, edit, switch on/off and delete games. */
const express = require("express");
const games = require("../db/games");
const { requireAdmin } = require("../middleware/adminAuth");
const { conflict, notFound } = require("../lib/http");
const v = require("../lib/validate");
const { withImages, imagesInHtml, removeUnused, destroyIfUnused } = require("../services/images");
const { parseGameFields, cleanDescription, checkDescriptionLength } = require("../services/gameInput");
const { parseSeo, resolveSlug } = require("../services/seoInput");

const router = express.Router();
router.use(requireAdmin);

/** Uploads the cover + description images to Cloudinary, then runs `write(image, description)`. */
function saveWithImages(body, current, write) {
  const description = cleanDescription(body?.description);
  return withImages("games", async (images) => {
    const image = await images.image(body?.image, current?.image ?? null);
    const html = checkDescriptionLength(await images.html(description));
    return write(image, html);
  });
}

const allImages = (g) => [g?.image, ...imagesInHtml(g?.description)];

// GET /api/admin/games
router.get("/", async (req, res) => {
  res.json({ games: await games.listWithCounts() });
});

// GET /api/admin/games/:id  (slug or id)
router.get("/:id", async (req, res) => {
  const game = await games.findByKey(String(req.params.id));
  if (!game) throw notFound("Game not found.");
  res.json({ game: { ...game, tournamentCount: await games.tournamentCount(game.id) } });
});

// POST /api/admin/games
router.post("/", async (req, res) => {
  const fields = parseGameFields(req.body, { isNew: true });
  if (await games.findRow(fields.id)) throw conflict("A game with this ID already exists.");
  fields.seo = parseSeo(req.body);
  fields.slug = await resolveSlug(fields.seo, fields.name, (s) => games.slugTaken(s, fields.id));
  const game = await saveWithImages(req.body, null, async (image, description) => {
    await games.insert({ ...fields, image, description });
    return games.find(fields.id);
  });
  res.status(201).json({ game });
});

// PUT /api/admin/games/:id: the id itself can't change
router.put("/:id", async (req, res) => {
  const id = String(req.params.id);
  const before = await games.find(id);
  if (!before) throw notFound("Game not found.");
  const fields = parseGameFields(req.body, { isNew: false });
  fields.seo = parseSeo(req.body);
  fields.slug = await resolveSlug(fields.seo, fields.name, (s) => games.slugTaken(s, id), before.slug);
  const game = await saveWithImages(req.body, before, async (image, description) => {
    await games.update(id, { ...fields, image, description });
    return games.find(id);
  });
  // Delete images from Cloudinary that the game no longer uses.
  await removeUnused(allImages(before), allImages(game));
  res.json({ game });
});

// PATCH /api/admin/games/:id/active  { active: boolean }
router.patch("/:id/active", async (req, res) => {
  const active = v.bool(req.body?.active, "Active");
  const id = String(req.params.id);
  if (!(await games.setActive(id, active))) throw notFound("Game not found.");
  res.json({ game: await games.find(id) });
});

// DELETE /api/admin/games/:id: refused while any tournament uses the game
router.delete("/:id", async (req, res) => {
  const id = String(req.params.id);
  const game = await games.find(id);
  if (!game) throw notFound("Game not found.");
  const used = await games.tournamentCount(id);
  if (used) throw conflict(`${used} tournament${used === 1 ? " uses" : "s use"} this game. Delete those first, or switch the game off instead.`);
  if (!(await games.remove(id))) throw notFound("Game not found.");
  // Cover + every image inside the description, unless another game/tournament still uses it.
  const images = await destroyIfUnused(allImages(game));
  res.json({ ok: true, images });
});

module.exports = router;
