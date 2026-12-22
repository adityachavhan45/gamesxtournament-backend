/**
 * Super admin only: list, add, change role, set password and remove admin accounts.
 * Normal admins get a plain 404 here (requireSuperAdmin), so they can't tell this exists.
 */
const express = require("express");
const adminUsers = require("../db/adminUsers");
const { requireAdmin, requireSuperAdmin } = require("../middleware/adminAuth");
const passwords = require("../lib/passwords");
const v = require("../lib/validate");
const { HttpError, badRequest, conflict, notFound } = require("../lib/http");

const router = express.Router();
router.use(requireAdmin, requireSuperAdmin);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[6-9]\d{9}$/;
const ROLES = ["admin", "super_admin"];

/** Loads the target admin; refuses acting on yourself (use the "My account" page for that). */
async function loadOther(req, action) {
  const id = v.idParam(req.params.id);
  const target = id && (await adminUsers.findById(id));
  if (!target) throw notFound("Admin not found.");
  if (target.id === req.admin.id) throw badRequest(`You can't ${action} your own account here.`);
  return target;
}

// GET /api/admin/admins
router.get("/", async (req, res) => {
  res.json({ admins: (await adminUsers.listAll()).map(adminUsers.toListItem) });
});

// POST /api/admin/admins  { name, email, phone, password, role }
router.post("/", async (req, res) => {
  const b = req.body || {};
  const name = v.str(b.name, "Name", { min: 2, max: 50 });
  const email = v.str(b.email, "Email", { min: 3, max: 191, pattern: EMAIL_RE, patternMsg: "Enter a valid email address." }).toLowerCase();
  const phone = v.str(b.phone, "Phone", { max: 10, required: false, pattern: PHONE_RE, patternMsg: "Enter a valid 10-digit Indian mobile number." });
  const password = passwords.checkNewPassword(b.password, "Password");
  const role = v.oneOf(b.role, "Role", ROLES);
  if (await adminUsers.findByEmail(email)) throw conflict("An admin with this email already exists.");
  const id = await adminUsers.insert({ name, email, phone, passwordHash: await passwords.hash(password), role });
  res.status(201).json({ admin: adminUsers.toListItem(await adminUsers.findById(id)) });
});

// PATCH /api/admin/admins/:id/role  { role }
router.patch("/:id/role", async (req, res) => {
  const target = await loadOther(req, "change the role of");
  const role = v.oneOf(req.body?.role, "Role", ROLES);
  if (target.role === "super_admin" && role !== "super_admin" && (await adminUsers.countActiveSuperAdmins()) <= 1) {
    throw conflict("There must always be at least one super admin.");
  }
  if (role !== target.role) await adminUsers.setRole(target.id, role);
  res.json({ admin: adminUsers.toListItem(await adminUsers.findById(target.id)) });
});

// PUT /api/admin/admins/:id/password  { password }
// Sets a new password for a normal admin and logs them out everywhere.
// Other super admins change their own password themselves, so one super admin can't take over another.
router.put("/:id/password", async (req, res) => {
  const target = await loadOther(req, "reset the password of");
  if (target.role === "super_admin") throw new HttpError(403, "Super admins change their own password from My account.");
  const password = passwords.checkNewPassword(req.body?.password);
  await adminUsers.setPassword(target.id, await passwords.hash(password));
  res.json({ ok: true });
});

// DELETE /api/admin/admins/:id
router.delete("/:id", async (req, res) => {
  const target = await loadOther(req, "remove");
  if (target.role === "super_admin" && (await adminUsers.countActiveSuperAdmins()) <= 1) throw conflict("There must always be at least one super admin.");
  await adminUsers.remove(target.id);
  res.json({ ok: true });
});

module.exports = router;
