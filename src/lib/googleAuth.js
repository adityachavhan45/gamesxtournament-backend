const config = require("../config");
const { HttpError } = require("./http");

let authPromise = null;

/**
 * Firebase Admin is used only to verify Google ID tokens. That needs just the project id
 * (Google's public keys are fetched automatically), no service-account file.
 */
function getAuth() {
  if (!config.firebaseProjectId) throw new HttpError(503, "Google login is not set up on the server (FIREBASE_PROJECT_ID missing).");
  if (!authPromise) {
    authPromise = Promise.resolve().then(() => {
      const { initializeApp, getApps } = require("firebase-admin/app");
      const { getAuth: adminAuth } = require("firebase-admin/auth");
      const app = getApps().find((a) => a.name === "gx-google") ?? initializeApp({ projectId: config.firebaseProjectId }, "gx-google");
      return adminAuth(app);
    });
  }
  return authPromise;
}

/** Verifies a Firebase ID token from a Google sign-in. Returns { uid, email, name, picture }. */
async function verifyGoogleIdToken(idToken) {
  if (typeof idToken !== "string" || idToken.length < 100 || idToken.length > 5000) throw new HttpError(400, "Invalid Google sign-in.");
  const auth = await getAuth();
  let decoded;
  try {
    decoded = await auth.verifyIdToken(idToken);
  } catch {
    throw new HttpError(401, "Google sign-in failed or expired. Please try again.");
  }
  if (decoded.firebase?.sign_in_provider !== "google.com") throw new HttpError(401, "Please use Google to sign in.");
  if (!decoded.email || !decoded.email_verified) throw new HttpError(401, "Your Google email is not verified.");
  return {
    uid: decoded.uid,
    email: decoded.email.trim().toLowerCase(),
    name: (decoded.name || decoded.email.split("@")[0]).slice(0, 100),
    picture: typeof decoded.picture === "string" && decoded.picture.startsWith("https://") ? decoded.picture.slice(0, 500) : null,
  };
}

module.exports = { verifyGoogleIdToken };
