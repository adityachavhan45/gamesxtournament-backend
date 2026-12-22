/**
 * Legacy local image folder. New images are stored on Cloudinary (see lib/cloudinary.js);
 * this only lets images saved by an older version keep loading from /api/uploads/.
 */
const path = require("path");

const UPLOADS_DIR = path.join(__dirname, "..", "..", "uploads");

module.exports = { UPLOADS_DIR };
