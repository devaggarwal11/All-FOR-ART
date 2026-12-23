const jwt = require("jsonwebtoken");

const muxRequest = async (endpoint, { method = "GET", body } = {}) => {
  const tokenId = process.env.MUX_TOKEN_ID;
  const tokenSecret = process.env.MUX_TOKEN_SECRET;
  if (!tokenId || !tokenSecret) {
    throw Object.assign(new Error("Mux video service is not configured."), { status: 503 });
  }

  const response = await fetch(`https://api.mux.com${endpoint}`, {
    method,
    headers: {
      Authorization: `Basic ${Buffer.from(`${tokenId}:${tokenSecret}`).toString("base64")}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(20000),
  });
  let result = null;
  if (response.status !== 204) {
    try {
      result = await response.json();
    } catch {
      if (response.ok) {
        console.error("Mux API returned an invalid success response.");
        throw Object.assign(new Error("Mux returned an invalid video response."), { status: 502 });
      }
    }
  }
  if (!response.ok) {
    console.error("Mux API request failed with status:", response.status);
    throw Object.assign(new Error("Mux could not complete the video request."), { status: 502 });
  }
  if (response.status !== 204 && (!result || typeof result !== "object" || !("data" in result))) {
    console.error("Mux API response did not contain video data.");
    throw Object.assign(new Error("Mux returned an incomplete video response."), { status: 502 });
  }
  return result?.data;
};

const getSigningKey = () => {
  const keyId = process.env.MUX_SIGNING_KEY_ID;
  const configuredKey = process.env.MUX_SIGNING_KEY_PRIVATE_KEY;
  if (!keyId || !configuredKey) {
    throw Object.assign(new Error("Mux signed playback is not configured."), { status: 503 });
  }

  const privateKey = configuredKey.includes("-----BEGIN")
    ? configuredKey.replace(/\\n/g, "\n")
    : Buffer.from(configuredKey, "base64").toString("utf8");
  return { keyId, privateKey };
};

const createPlaybackToken = (playbackId, audience) => {
  const { keyId, privateKey } = getSigningKey();
  return jwt.sign(
    {
      sub: playbackId,
      aud: audience,
      exp: Math.floor(Date.now() / 1000) + 5 * 60,
    },
    privateKey,
    { algorithm: "RS256", keyid: keyId }
  );
};

const createDirectUpload = async (videoId, origin) => {
  if (!process.env.MUX_UPLOAD_CORS_ORIGIN) {
    throw Object.assign(new Error("Set MUX_UPLOAD_CORS_ORIGIN in backend/.env."), { status: 503 });
  }
  if (origin !== process.env.MUX_UPLOAD_CORS_ORIGIN) {
    throw Object.assign(new Error("Video uploads are not allowed from this site."), { status: 403 });
  }

  return muxRequest("/video/v1/uploads", {
    method: "POST",
    body: {
      cors_origin: origin,
      timeout: 3600,
      new_asset_settings: {
        playback_policies: ["signed"],
        video_quality: "basic",
        max_resolution_tier: "1080p",
        passthrough: videoId.toString(),
      },
    },
  });
};

const deleteMuxAsset = (assetId) =>
  muxRequest(`/video/v1/assets/${encodeURIComponent(assetId)}`, { method: "DELETE" });

module.exports = {
  createDirectUpload,
  createPlaybackToken,
  deleteMuxAsset,
};
