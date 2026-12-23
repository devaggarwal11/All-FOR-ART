const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("node:crypto");
const User = require("../models/user");

const router = express.Router();
const jwksCache = new Map();

const authError = (status, message) => Object.assign(new Error(message), { status });
const normalizeEmail = (email) => String(email || "").trim().toLowerCase();
const isValidEmail = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

const assertAuthConfigured = () => {
  if (!process.env.JWT_SECRET) throw authError(503, "Authentication is not configured.");
};

const createToken = (user) => {
  assertAuthConfigured();
  return jwt.sign({ id: user._id.toString() }, process.env.JWT_SECRET, { expiresIn: "7d" });
};

const publicUser = (user) => ({
  id: user._id,
  name: user.name,
  email: user.email,
  category: user.category,
  skills: user.skills,
  bio: user.bio,
  profilePic: user.profilePic,
});

const fetchJwks = async (url) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw authError(503, "The sign-in provider could not be reached.");
  const data = await response.json();
  if (!Array.isArray(data.keys)) throw authError(503, "The sign-in provider returned invalid keys.");
  jwksCache.set(url, { keys: data.keys, expiresAt: Date.now() + 15 * 60 * 1000 });
  return data.keys;
};

const getSigningKey = async (url, keyId) => {
  const cached = jwksCache.get(url);
  let keys = cached && cached.expiresAt > Date.now() ? cached.keys : null;
  let key = keys?.find((item) => item.kid === keyId && item.kty === "RSA");
  if (!key) {
    keys = await fetchJwks(url);
    key = keys.find((item) => item.kid === keyId && item.kty === "RSA");
  }
  if (!key) throw authError(401, "The sign-in credential is invalid or expired.");
  return crypto.createPublicKey({ key, format: "jwk" });
};

const verifyIdentityToken = async (provider, token) => {
  const configuration = provider === "google"
    ? {
        audience: process.env.GOOGLE_CLIENT_ID,
        issuer: ["https://accounts.google.com", "accounts.google.com"],
        keysUrl: "https://www.googleapis.com/oauth2/v3/certs",
      }
    : {
        audience: process.env.APPLE_CLIENT_ID,
        issuer: "https://appleid.apple.com",
        keysUrl: "https://appleid.apple.com/auth/keys",
      };
  if (!configuration.audience) {
    throw authError(503, `${provider === "google" ? "Google" : "Apple"} sign-in is not configured on the server.`);
  }
  if (typeof token !== "string" || token.length > 10000) {
    throw authError(400, "A valid sign-in credential is required.");
  }

  const decoded = jwt.decode(token, { complete: true });
  if (
    !decoded ||
    decoded.header.alg !== "RS256" ||
    typeof decoded.header.kid !== "string"
  ) {
    throw authError(401, "The sign-in credential is invalid.");
  }

  const signingKey = await getSigningKey(configuration.keysUrl, decoded.header.kid);
  let claims;
  try {
    claims = jwt.verify(token, signingKey, {
      algorithms: ["RS256"],
      audience: configuration.audience,
      issuer: configuration.issuer,
    });
  } catch {
    throw authError(401, "The sign-in credential is invalid or expired.");
  }
  if (typeof claims === "string" || !claims.sub) {
    throw authError(401, "The sign-in credential is invalid.");
  }
  return claims;
};

const isVerifiedEmail = (value) => value === true || value === "true";

const completeSocialSignIn = async (req, res, provider) => {
  const { credential, name, category } = req.body || {};
  const claims = await verifyIdentityToken(provider, credential);
  const providerField = provider === "google" ? "googleId" : "appleId";
  const linkedUser = await User.findOne({ [providerField]: claims.sub });
  if (linkedUser) {
    return res.json({
      token: createToken(linkedUser),
      user: publicUser(linkedUser),
      message: `Signed in with ${provider === "google" ? "Google" : "Apple"}.`,
    });
  }

  const email = normalizeEmail(claims.email);
  if (!email || !isValidEmail(email) || !isVerifiedEmail(claims.email_verified)) {
    throw authError(401, "The provider did not return a verified email address.");
  }
  if (await User.findOne({ email })) {
    throw authError(409, "An account already uses this email. Sign in with that account instead.");
  }

  const cleanName = String(name || claims.name || "").trim();
  const cleanCategory = String(category || "").trim();
  if (!cleanName || !cleanCategory) {
    throw authError(400, "Add your name and creative category to finish creating your account.");
  }
  if (cleanName.length > 80 || cleanCategory.length > 80) {
    throw authError(400, "Name and creative category must be 80 characters or fewer.");
  }
  assertAuthConfigured();
  const user = await User.create({
    name: cleanName,
    email,
    category: cleanCategory,
    [providerField]: claims.sub,
  });
  return res.status(201).json({
    token: createToken(user),
    user: publicUser(user),
    message: `Your ${provider === "google" ? "Google" : "Apple"} account is ready.`,
  });
};

router.post("/signup", async (req, res) => {
  try {
    const { name, email, password, category } = req.body || {};
    const cleanName = String(name || "").trim();
    const cleanCategory = String(category || "").trim();
    const normalizedEmail = normalizeEmail(email);

    if (!cleanName || !normalizedEmail || !password || !cleanCategory) {
      return res.status(400).json({ message: "Please fill in all required fields." });
    }
    if (!isValidEmail(normalizedEmail)) {
      return res.status(400).json({ message: "Enter a valid email address." });
    }
    if (cleanName.length > 80 || cleanCategory.length > 80) {
      return res.status(400).json({ message: "Name and creative category must be 80 characters or fewer." });
    }
    if (typeof password !== "string" || password.length < 8) {
      return res.status(400).json({ message: "Password must be at least 8 characters." });
    }

    if (await User.findOne({ email: normalizedEmail })) {
      return res.status(409).json({ message: "An account already uses this email." });
    }

    assertAuthConfigured();
    const user = await User.create({
      name: cleanName,
      email: normalizedEmail,
      password: await bcrypt.hash(password, 12),
      category: cleanCategory,
    });
    return res.status(201).json({
      token: createToken(user),
      user: publicUser(user),
      message: "Your account is ready.",
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ message: "An account already uses this email." });
    }
    return res.status(error.status || 500).json({
      message: error.status ? error.message : "Unable to create your account.",
    });
  }
});

router.post("/google", async (req, res) => {
  try {
    return await completeSocialSignIn(req, res, "google");
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ message: "An account already uses this email or provider." });
    }
    return res.status(error.status || 500).json({
      message: error.status ? error.message : "Google sign-in failed. Please try again.",
    });
  }
});

router.post("/apple", async (req, res) => {
  try {
    return await completeSocialSignIn(req, res, "apple");
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ message: "An account already uses this email or provider." });
    }
    return res.status(error.status || 500).json({
      message: error.status ? error.message : "Apple sign-in failed. Please try again.",
    });
  }
});

router.post("/login", async (req, res) => {
  try {
    const email = normalizeEmail(req.body?.email);
    const password = req.body?.password;
    const user = await User.findOne({ email });
    if (!user?.password || !(await bcrypt.compare(password || "", user.password))) {
      return res.status(400).json({ message: "Invalid email or password." });
    }

    return res.json({ token: createToken(user), user: publicUser(user) });
  } catch (error) {
    return res.status(error.status || 500).json({
      message: error.status ? error.message : "Unable to sign in.",
    });
  }
});

module.exports = router;
