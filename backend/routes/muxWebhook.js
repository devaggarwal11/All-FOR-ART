const crypto = require("node:crypto");
const Video = require("../models/Video");
const User = require("../models/user");
const { createNotifications } = require("../utils/createNotification");

const buildAssetFilter = (data) => {
  const identifiers = [];
  if (typeof data.id === "string" && data.id.trim()) {
    identifiers.push({ muxAssetId: data.id.trim() });
  }
  if (typeof data.upload_id === "string" && data.upload_id.trim()) {
    identifiers.push({ muxUploadId: data.upload_id.trim() });
  }
  if (identifiers.length === 0) return null;
  return identifiers.length === 1 ? identifiers[0] : { $or: identifiers };
};

const signaturesMatch = (rawBody, signatureHeader, secret) => {
  const parts = String(signatureHeader || "")
    .split(",")
    .map((part) => part.trim().split("="))
    .filter(([key, value]) => key && value);
  const timestamp = parts.find(([key]) => key === "t")?.[1];
  const signatures = parts.filter(([key]) => key === "v1").map(([, value]) => value);
  const timestampSeconds = Number(timestamp);
  if (
    !Number.isFinite(timestampSeconds) ||
    Math.abs(Date.now() / 1000 - timestampSeconds) > 300 ||
    signatures.length === 0
  ) return false;

  const expected = crypto
    .createHmac("sha256", secret)
    .update(`${timestamp}.${rawBody.toString("utf8")}`)
    .digest();
  return signatures.some((signature) => {
    if (!/^[a-f0-9]{64}$/i.test(signature)) return false;
    const supplied = Buffer.from(signature, "hex");
    return supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected);
  });
};

const muxWebhook = async (req, res) => {
  const secret = process.env.MUX_WEBHOOK_SECRET;
  if (!secret) {
    return res.status(503).json({ message: "Mux webhook verification is not configured." });
  }
  if (!Buffer.isBuffer(req.body)) {
    return res.status(400).json({ message: "Invalid Mux webhook body." });
  }
  if (!signaturesMatch(req.body, req.get("mux-signature"), secret)) {
    return res.status(401).json({ message: "Invalid Mux webhook signature." });
  }

  let event;
  try {
    event = JSON.parse(req.body.toString("utf8"));
  } catch {
    return res.status(400).json({ message: "Invalid Mux webhook JSON." });
  }

  const data = event?.data;
  if (!data || typeof event.type !== "string") {
    return res.status(400).json({ message: "Invalid Mux webhook event." });
  }

  if (["video.upload.asset_created", "video.asset.ready"].includes(event.type)) {
    console.info(`[Mux webhook] Received ${event.type}`);
  }

  if (event.type === "video.upload.asset_created") {
    const uploadId = typeof data.id === "string" ? data.id.trim() : "";
    const assetId = typeof data.asset_id === "string" ? data.asset_id.trim() : "";
    if (!uploadId || !assetId) {
      return res.status(400).json({ message: "Mux upload event is missing its upload or asset ID." });
    }

    const result = await Video.updateOne(
      { muxUploadId: uploadId, status: { $ne: "ready" } },
      { $set: { muxAssetId: assetId, status: "processing", errorMessage: "" } }
    );
    if (!result.matchedCount) {
      console.warn("[Mux webhook] No existing video matched video.upload.asset_created.");
    }
  } else if (event.type === "video.upload.errored") {
    await Video.updateOne(
      { muxUploadId: data.id, status: { $ne: "ready" } },
      {
        $set: {
          status: "errored",
          errorMessage: String(data.errors?.messages?.[0] || "Mux could not process this upload.").slice(0, 500),
        },
      }
    );
  } else if (event.type === "video.asset.errored") {
    await Video.updateOne(
      { muxAssetId: data.id, status: { $ne: "ready" } },
      {
        $set: {
          status: "errored",
          errorMessage: String(data.errors?.messages?.[0] || "Mux could not process this video.").slice(0, 500),
        },
      }
    );
  } else if (event.type === "video.asset.ready") {
    const assetFilter = buildAssetFilter(data);
    if (!assetFilter) {
      return res.status(400).json({ message: "Mux ready event is missing its asset or upload ID." });
    }
    const match = { ...assetFilter, status: { $ne: "ready" } };
    const assetId = typeof data.id === "string" ? data.id.trim() : "";
    const playbackId = data.playback_ids?.find((item) => item.policy === "signed")?.id;
    if (!playbackId) {
      const update = {
        status: "errored",
        errorMessage: "Mux did not issue signed playback access.",
      };
      if (assetId) update.muxAssetId = assetId;
      const result = await Video.updateOne(match, { $set: update });
      if (!result.matchedCount) {
        console.warn("[Mux webhook] No existing video matched video.asset.ready.");
      }
      return res.status(200).json({ received: true });
    }

    const video = await Video.findOneAndUpdate(
      match,
      {
        $set: {
          ...(assetId ? { muxAssetId: assetId } : {}),
          status: "ready",
          playbackId,
          duration: Number.isFinite(data.duration) ? data.duration : 0,
          aspectRatio: String(data.aspect_ratio || "").slice(0, 24),
          errorMessage: "",
        },
      },
      { new: true }
    );
    if (!video) {
      console.warn("[Mux webhook] No existing video matched video.asset.ready.");
    }
    if (video?.visibility === "public") {
      const creator = await User.findById(video.creator).select("followers");
      await createNotifications({
        app: req.app,
        recipientIds: creator?.followers || [],
        actorId: video.creator,
        type: video.type === "reel" ? "new_reel" : "new_video",
        videoId: video._id,
      });
    }
  }

  res.status(200).json({ received: true });
};

module.exports = muxWebhook;
