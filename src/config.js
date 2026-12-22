const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

function required(name) {
  const v = process.env[name];
  if (!v) throw new Error(`Missing ${name} in backend/.env (see .env.example)`);
  return v;
}

const config = {
  /** Fixed on purpose: PORT from .env, PM2 or the shell is ignored, so the API can never start on another port. */
  port: 6001,
  frontendUrl: process.env.FRONTEND_URL || "http://localhost:3000",
  db: {
    host: process.env.DB_HOST || "localhost",
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || "root",
    password: process.env.DB_PASSWORD || "",
    database: process.env.DB_NAME || "gamesx",
  },
  get jwtSecret() {
    const s = required("JWT_SECRET");
    if (s.length < 32) throw new Error("JWT_SECRET must be at least 32 characters");
    return s;
  },
  adminSessionHours: Number(process.env.ADMIN_SESSION_HOURS || 12),
  playerSessionDays: Number(process.env.PLAYER_SESSION_DAYS || 30),
  /** Firebase project id (same as the frontend's NEXT_PUBLIC_FIREBASE_PROJECT_ID). Needed for Google login. */
  firebaseProjectId: process.env.FIREBASE_PROJECT_ID || "",
  /** Razorpay (Add money). Key id is public; secrets stay here. */
  razorpay: {
    keyId: process.env.RAZORPAY_KEY_ID || "",
    keySecret: process.env.RAZORPAY_KEY_SECRET || "",
    webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET || "",
  },
  wallet: {
    minDeposit: Number(process.env.WALLET_MIN_DEPOSIT || 10),
    maxDeposit: Number(process.env.WALLET_MAX_DEPOSIT || 10000),
    minWithdrawal: Number(process.env.WALLET_MIN_WITHDRAWAL || 50),
  },
  cookieSecure: process.env.COOKIE_SECURE === "true",
  /** All images are stored on Cloudinary; only their URLs go into MySQL. */
  cloudinary: {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME || "",
    apiKey: process.env.CLOUDINARY_API_KEY || "",
    apiSecret: process.env.CLOUDINARY_API_SECRET || "",
    /** Top-level folder in your Cloudinary media library. */
    folder: (process.env.CLOUDINARY_FOLDER || "gamesx").replace(/[^A-Za-z0-9_-]/g, "") || "gamesx",
  },
};

module.exports = config;
