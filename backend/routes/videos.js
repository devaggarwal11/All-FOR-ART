const express = require("express");
const mongoose = require("mongoose");
const auth = require("../middleware/authMiddleware");
const User = require("../models/user");
const Video = require("../models/Video");
const VideoLike = require("../models/VideoLike");
const VideoComment = require("../models/VideoComment");
const SavedVideo = require("../models/SavedVideo");
const WatchHistory = require("../models/WatchHistory");
const Playlist = require("../models/Playlist");
const { createDirectUpload, createPlaybackToken, deleteMuxAsset } = require("../utils/muxVideoService");
const { createNotification } = require("../utils/createNotification");
const { areUsersBlocked, getBlockedUserIds } = require("../utils/socialBlocks");

const router = express.Router();
const CREATOR_FIELDS = "name category profilePic";
const PAGE_SIZE_MAX = 24;
const MAX_HASHTAGS = 10;

router.use(auth);

router.get("/configuration", (req, res) => {
  const uploadKeys = ["MUX_TOKEN_ID", "MUX_TOKEN_SECRET", "MUX_UPLOAD_CORS_ORIGIN"];
  const playbackKeys = ["MUX_SIGNING_KEY_ID", "MUX_SIGNING_KEY_PRIVATE_KEY"];
  const processingKeys = ["MUX_WEBHOOK_SECRET"];
  const missing = [...uploadKeys, ...playbackKeys, ...processingKeys]
    .filter((key) => !process.env[key]?.trim());
  const configuredOrigin = process.env.MUX_UPLOAD_CORS_ORIGIN?.trim() || "";
  const originMatches = Boolean(configuredOrigin && req.get("origin") === configuredOrigin);
  const uploadReady = uploadKeys.every((key) => Boolean(process.env[key]?.trim())) && originMatches;
  const playbackReady = playbackKeys.every((key) => Boolean(process.env[key]?.trim()));
  const processingReady = processingKeys.every((key) => Boolean(process.env[key]?.trim()));

  res.json({
    ready: uploadReady && playbackReady && processingReady,
    uploadReady,
    playbackReady,
    processingReady,
    originMatches,
    missing,
  });
});

const isValidId = (id) => mongoose.isValidObjectId(id);
const ownerIdOf = (video) => {
  const creator = video.creator?._id || video.creator;
  return creator?.toString();
};

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const parseHashtags = (value) => {
  const tags = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(",")
      : [];
  return [...new Set(
    tags
      .map((tag) => String(tag).trim().replace(/^#+/, "").toLowerCase())
      .filter(Boolean)
  )].slice(0, MAX_HASHTAGS);
};

const readVideoMetadata = (body) => {
  const type = body?.type;
  const title = typeof body?.title === "string" ? body.title.trim() : "";
  const description =
    typeof body?.description === "string" ? body.description.trim() : "";
  const category =
    typeof body?.category === "string" ? body.category.trim() : "Other";
  const visibility = body?.visibility || "public";
  if (!["reel", "video"].includes(type)) {
    return { error: "Choose either a reel or a long video." };
  }
  if (!title || title.length > 150) {
    return { error: "Video titles must be between 1 and 150 characters." };
  }
  if (description.length > 5000 || category.length > 80) {
    return { error: "Video details exceed the allowed length." };
  }
  if (!["public", "unlisted", "private"].includes(visibility)) {
    return { error: "Choose a valid video privacy setting." };
  }

  return {
    value: {
      type,
      title,
      description,
      category: category || "Other",
      hashtags: parseHashtags(body.hashtags),
      visibility,
      allowComments: body.allowComments !== false,
      allowRemix: body.allowRemix === true,
    },
  };
};

const createUploadForVideo = async (video, origin) => {
  const upload = await createDirectUpload(video._id, origin);
  if (!upload?.id || !upload?.url) {
    throw Object.assign(new Error("Mux did not return a usable upload URL."), { status: 502 });
  }
  video.muxUploadId = upload.id;
  video.muxAssetId = "";
  video.playbackId = "";
  video.status = "uploading";
  video.errorMessage = "";
  await video.save();
  return upload.url;
};

const getPlaybackUrls = (video) => {
  if (!video.playbackId || video.status !== "ready") {
    return { playbackUrl: "", thumbnailUrl: "" };
  }
  const playbackToken = createPlaybackToken(video.playbackId, "v");
  const thumbnailToken = createPlaybackToken(video.playbackId, "t");
  return {
    playbackUrl: `https://stream.mux.com/${encodeURIComponent(video.playbackId)}.m3u8?token=${encodeURIComponent(playbackToken)}`,
    thumbnailUrl: `https://image.mux.com/${encodeURIComponent(video.playbackId)}/thumbnail.jpg?token=${encodeURIComponent(thumbnailToken)}`,
  };
};

const serializeVideo = (video, viewer, interactions = {}) => {
  const { playbackUrl, thumbnailUrl } = getPlaybackUrls(video);
  const creatorId = ownerIdOf(video);
  const following = viewer?.following || [];
  const requested = viewer?.sentConnectionRequests || [];
  return {
    _id: video._id,
    creator: video.creator,
    type: video.type,
    title: video.title,
    description: video.description,
    category: video.category,
    hashtags: video.hashtags,
    visibility: video.visibility,
    allowComments: video.allowComments,
    allowRemix: video.allowRemix,
    status: video.status,
    duration: video.duration,
    aspectRatio: video.aspectRatio,
    viewsCount: video.viewsCount,
    likesCount: video.likesCount,
    commentsCount: video.commentsCount,
    playbackUrl,
    thumbnailUrl,
    likedByMe: interactions.likedIds?.has(video._id.toString()) || false,
    savedByMe: interactions.savedIds?.has(video._id.toString()) || false,
    isFollowingCreator: following.some((id) => id.toString() === creatorId),
    followRequestSent: requested.some((id) => id.toString() === creatorId),
    progressSeconds: interactions.progressByVideo?.get(video._id.toString()) || 0,
    createdAt: video.createdAt,
    updatedAt: video.updatedAt,
  };
};

const interactionState = async (videos, userId) => {
  const ids = videos.map((video) => video._id);
  const [viewer, likes, saves, history] = await Promise.all([
    User.findById(userId).select("following sentConnectionRequests"),
    VideoLike.find({ user: userId, video: { $in: ids } }).select("video"),
    SavedVideo.find({ user: userId, video: { $in: ids } }).select("video"),
    WatchHistory.find({ user: userId, video: { $in: ids } }).select("video progressSeconds"),
  ]);
  return {
    viewer,
    likedIds: new Set(likes.map((like) => like.video.toString())),
    savedIds: new Set(saves.map((save) => save.video.toString())),
    progressByVideo: new Map(
      history.map((entry) => [entry.video.toString(), entry.progressSeconds])
    ),
  };
};

const serializeMany = async (videos, userId) => {
  if (!videos.length) return [];
  const state = await interactionState(videos, userId);
  return videos.map((video) => serializeVideo(video, state.viewer, state));
};

const findAccessibleVideo = async (videoId, userId) => {
  if (!isValidId(videoId)) return { error: { status: 400, message: "Invalid video." } };
  const video = await Video.findById(videoId).populate("creator", CREATOR_FIELDS);
  if (!video) return { error: { status: 404, message: "Video not found." } };
  if (await areUsersBlocked(userId, ownerIdOf(video))) {
    return { error: { status: 404, message: "Video not found." } };
  }
  if (
    video.visibility === "private" &&
    ownerIdOf(video) !== userId.toString()
  ) {
    return { error: { status: 404, message: "Video not found." } };
  }
  return { video };
};

const decodeCursor = (cursor) => {
  if (!cursor) return null;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (!isValidId(parsed.id) || !Number.isFinite(Date.parse(parsed.createdAt))) return false;
    return { id: parsed.id, createdAt: new Date(parsed.createdAt) };
  } catch {
    return false;
  }
};

const encodeCursor = (video) =>
  Buffer.from(JSON.stringify({
    id: video._id.toString(),
    createdAt: video.createdAt.toISOString(),
  })).toString("base64url");

router.get("/", async (req, res) => {
  const type = req.query.type;
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 12, 1), PAGE_SIZE_MAX);
  const cursor = decodeCursor(req.query.cursor);
  if (cursor === false) return res.status(400).json({ message: "Invalid video page cursor." });
  if (type && !["reel", "video"].includes(type)) {
    return res.status(400).json({ message: "Choose a valid video feed." });
  }

  const filter = { status: "ready", visibility: "public" };
  const blockedUserIds = await getBlockedUserIds(req.userId);
  if (blockedUserIds.length) filter.creator = { $nin: blockedUserIds };
  if (type) filter.type = type;
  if (typeof req.query.category === "string" && req.query.category.trim()) {
    filter.category = req.query.category.trim().slice(0, 80);
  }
  if (typeof req.query.creatorId === "string") {
    if (!isValidId(req.query.creatorId)) {
      return res.status(400).json({ message: "Invalid creator." });
    }
    if (blockedUserIds.includes(req.query.creatorId)) {
      return res.json({ videos: [], nextCursor: null });
    }
    filter.creator = req.query.creatorId;
  }
  if (typeof req.query.exclude === "string" && isValidId(req.query.exclude)) {
    filter._id = { $ne: req.query.exclude };
  }
  if (typeof req.query.q === "string" && req.query.q.trim()) {
    const query = escapeRegex(req.query.q.trim().slice(0, 100));
    const search = new RegExp(query, "i");
    filter.$or = [
      { title: search },
      { description: search },
      { hashtags: search },
      { category: search },
    ];
  }
  if (cursor) {
    filter.$and = [
      ...(filter.$and || []),
      {
        $or: [
          { createdAt: { $lt: cursor.createdAt } },
          { createdAt: cursor.createdAt, _id: { $lt: cursor.id } },
        ],
      },
    ];
  }

  const result = await Video.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit + 1)
    .populate("creator", CREATOR_FIELDS);
  const hasMore = result.length > limit;
  const videos = result.slice(0, limit);
  res.json({
    videos: await serializeMany(videos, req.userId),
    nextCursor: hasMore ? encodeCursor(videos[videos.length - 1]) : null,
  });
});

router.get("/mine", async (req, res) => {
  const videos = await Video.find({ creator: req.userId })
    .sort({ createdAt: -1 })
    .limit(50)
    .populate("creator", CREATOR_FIELDS);
  res.json({ videos: await serializeMany(videos, req.userId) });
});

router.get("/history", async (req, res) => {
  const blockedUserIds = await getBlockedUserIds(req.userId);
  const history = await WatchHistory.find({ user: req.userId })
    .sort({ lastWatchedAt: -1 })
    .limit(50)
    .populate({
      path: "video",
      match: {
        status: "ready",
        visibility: { $in: ["public", "unlisted"] },
        creator: { $nin: blockedUserIds },
      },
      populate: { path: "creator", select: CREATOR_FIELDS },
    });
  const entries = history.filter((entry) => entry.video);
  const videos = await serializeMany(entries.map((entry) => entry.video), req.userId);
  const progressById = new Map(
    entries.map((entry) => [entry.video._id.toString(), entry.progressSeconds])
  );
  res.json({
    videos: videos.map((video) => ({
      ...video,
      progressSeconds: progressById.get(video._id.toString()) || 0,
    })),
  });
});

router.get("/playlists", async (req, res) => {
  const blockedUserIds = await getBlockedUserIds(req.userId);
  const playlists = await Playlist.find({
    $or: [{ owner: req.userId }, { visibility: "public" }],
    owner: { $nin: blockedUserIds },
  })
    .sort({ updatedAt: -1 })
    .populate({
      path: "videos",
      match: { status: "ready", creator: { $nin: blockedUserIds } },
      populate: { path: "creator", select: CREATOR_FIELDS },
    })
    .populate("owner", CREATOR_FIELDS);
  const visiblePlaylists = playlists.filter(
    (playlist) =>
      playlist.owner?._id?.toString() === req.userId.toString() ||
      playlist.visibility === "public"
  );
  res.json({
    playlists: visiblePlaylists.map((playlist) => {
      const isOwner = playlist.owner?._id?.toString() === req.userId.toString();
      const videos = playlist.videos.filter(
        (video) => isOwner || video.visibility === "public"
      );
      return {
        _id: playlist._id,
        owner: playlist.owner,
        title: playlist.title,
        description: playlist.description,
        visibility: playlist.visibility,
        videosCount: videos.length,
        videos: videos.slice(0, 20).map((video) => ({
          _id: video._id,
          title: video.title,
          type: video.type,
        })),
        updatedAt: playlist.updatedAt,
      };
    }),
  });
});

router.post("/playlists", async (req, res) => {
  const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";
  const description =
    typeof req.body?.description === "string" ? req.body.description.trim() : "";
  const visibility = req.body?.visibility || "public";
  if (!title || title.length > 100 || description.length > 500) {
    return res.status(400).json({ message: "Enter a playlist title and a description under 500 characters." });
  }
  if (!["public", "private"].includes(visibility)) {
    return res.status(400).json({ message: "Choose a valid playlist privacy setting." });
  }
  const playlist = await Playlist.create({
    owner: req.userId,
    title,
    description,
    visibility,
  });
  res.status(201).json({ playlist });
});

router.put("/playlists/:playlistId/videos/:videoId", async (req, res) => {
  if (!isValidId(req.params.playlistId) || !isValidId(req.params.videoId)) {
    return res.status(400).json({ message: "Invalid playlist or video." });
  }
  const [playlist, video] = await Promise.all([
    Playlist.findOne({ _id: req.params.playlistId, owner: req.userId }),
    Video.findOne({
      _id: req.params.videoId,
      status: "ready",
      $or: [{ visibility: { $in: ["public", "unlisted"] } }, { creator: req.userId }],
    }),
  ]);
  if (!playlist) return res.status(404).json({ message: "Playlist not found." });
  if (!video) return res.status(404).json({ message: "Video not found." });
  if (await areUsersBlocked(req.userId, video.creator)) {
    return res.status(404).json({ message: "Video not found." });
  }
  if (video.visibility === "private" && playlist.visibility === "public") {
    return res.status(400).json({ message: "Private videos cannot be added to public playlists." });
  }
  playlist.videos.addToSet(video._id);
  await playlist.save();
  res.json({ message: "Video added to playlist.", videosCount: playlist.videos.length });
});

router.delete("/playlists/:playlistId/videos/:videoId", async (req, res) => {
  if (!isValidId(req.params.playlistId) || !isValidId(req.params.videoId)) {
    return res.status(400).json({ message: "Invalid playlist or video." });
  }
  const playlist = await Playlist.findOneAndUpdate(
    { _id: req.params.playlistId, owner: req.userId },
    { $pull: { videos: req.params.videoId } },
    { new: true }
  );
  if (!playlist) return res.status(404).json({ message: "Playlist not found." });
  res.json({ message: "Video removed from playlist.", videosCount: playlist.videos.length });
});

router.get("/saved", async (req, res) => {
  const blockedUserIds = await getBlockedUserIds(req.userId);
  const saved = await SavedVideo.find({ user: req.userId })
    .sort({ createdAt: -1 })
    .limit(50)
    .populate({
      path: "video",
      match: {
        status: "ready",
        creator: { $nin: blockedUserIds },
      },
      populate: { path: "creator", select: CREATOR_FIELDS },
    });
  const videos = saved
    .map((entry) => entry.video)
    .filter((video) => video && (
      video.visibility !== "private" || ownerIdOf(video) === req.userId.toString()
    ));
  res.json({ videos: await serializeMany(videos, req.userId) });
});

router.get("/creators/:creatorId", async (req, res) => {
  if (!isValidId(req.params.creatorId)) {
    return res.status(400).json({ message: "Invalid creator." });
  }
  if (await areUsersBlocked(req.userId, req.params.creatorId)) {
    return res.status(404).json({ message: "Creator not found." });
  }
  const videos = await Video.find({
    creator: req.params.creatorId,
    status: "ready",
    visibility: "public",
  })
    .sort({ createdAt: -1 })
    .limit(PAGE_SIZE_MAX)
    .populate("creator", CREATOR_FIELDS);
  res.json({ videos: await serializeMany(videos, req.userId) });
});

router.post("/uploads", async (req, res) => {
  const metadata = readVideoMetadata(req.body);
  if (metadata.error) return res.status(400).json({ message: metadata.error });
  const video = await Video.create({
    ...metadata.value,
    creator: req.userId,
    status: "uploading",
  });

  try {
    const uploadUrl = await createUploadForVideo(video, req.get("origin") || "");
    await video.populate("creator", CREATOR_FIELDS);
    res.status(201).json({
      video: serializeVideo(video, await User.findById(req.userId).select("following sentConnectionRequests")),
      uploadUrl,
    });
  } catch (error) {
    await video.deleteOne();
    throw error;
  }
});

router.post("/:videoId/retry-upload", async (req, res) => {
  if (!isValidId(req.params.videoId)) {
    return res.status(400).json({ message: "Invalid video." });
  }
  const video = await Video.findOne({ _id: req.params.videoId, creator: req.userId });
  if (!video) return res.status(404).json({ message: "Video not found." });
  if (video.status !== "errored") {
    return res.status(409).json({ message: "Only failed uploads can be retried." });
  }
  const uploadUrl = await createUploadForVideo(video, req.get("origin") || "");
  await video.populate("creator", CREATOR_FIELDS);
  res.json({
    video: serializeVideo(video, await User.findById(req.userId).select("following sentConnectionRequests")),
    uploadUrl,
  });
});

router.post("/:videoId/upload-failed", async (req, res) => {
  if (!isValidId(req.params.videoId)) {
    return res.status(400).json({ message: "Invalid video." });
  }
  const video = await Video.findOne({ _id: req.params.videoId, creator: req.userId });
  if (!video) return res.status(404).json({ message: "Video not found." });
  if (video.status === "uploading") {
    const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
    video.status = "errored";
    video.errorMessage = (message || "The browser could not complete the upload.").slice(0, 500);
    await video.save();
  }
  res.json({ status: video.status });
});

router.get("/:videoId/comments", async (req, res) => {
  const result = await findAccessibleVideo(req.params.videoId, req.userId.toString());
  if (result.error) return res.status(result.error.status).json({ message: result.error.message });
  const comments = await VideoComment.find({ video: result.video._id })
    .sort({ createdAt: -1 })
    .limit(50)
    .populate("author", CREATOR_FIELDS);
  res.json({ comments: comments.reverse(), commentsCount: result.video.commentsCount });
});

router.post("/:videoId/comments", async (req, res) => {
  const result = await findAccessibleVideo(req.params.videoId, req.userId.toString());
  if (result.error) return res.status(result.error.status).json({ message: result.error.message });
  const { video } = result;
  if (video.status !== "ready") {
    return res.status(409).json({ message: "This video is still processing." });
  }
  if (!video.allowComments) {
    return res.status(403).json({ message: "Comments are disabled for this video." });
  }
  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  if (!text || text.length > 1000) {
    return res.status(400).json({ message: "Comments must be between 1 and 1,000 characters." });
  }
  const comment = await VideoComment.create({
    video: video._id,
    author: req.userId,
    text,
  });
  await comment.populate("author", CREATOR_FIELDS);
  const updatedVideo = await Video.findByIdAndUpdate(
    video._id,
    { $inc: { commentsCount: 1 } },
    { new: true }
  ).select("commentsCount");
  await createNotification({
    app: req.app,
    recipientId: video.creator._id,
    actorId: req.userId,
    type: "video_commented",
    videoId: video._id,
    details: text,
  });
  res.status(201).json({ comment, commentsCount: updatedVideo.commentsCount });
});

router.put("/:videoId/like", async (req, res) => {
  const result = await findAccessibleVideo(req.params.videoId, req.userId.toString());
  if (result.error) return res.status(result.error.status).json({ message: result.error.message });
  const { video } = result;
  if (video.status !== "ready") {
    return res.status(409).json({ message: "This video is still processing." });
  }
  const existing = await VideoLike.findOne({ video: video._id, user: req.userId });
  let likedByMe;
  if (existing) {
    await existing.deleteOne();
    await Video.updateOne({ _id: video._id, likesCount: { $gt: 0 } }, { $inc: { likesCount: -1 } });
    likedByMe = false;
  } else {
    try {
      await VideoLike.create({ video: video._id, user: req.userId });
      await Video.updateOne({ _id: video._id }, { $inc: { likesCount: 1 } });
      likedByMe = true;
      await createNotification({
        app: req.app,
        recipientId: video.creator._id,
        actorId: req.userId,
        type: "video_liked",
        videoId: video._id,
      });
    } catch (error) {
      if (error.code !== 11000) throw error;
      likedByMe = true;
    }
  }
  const updatedVideo = await Video.findById(video._id).select("likesCount");
  res.json({ likedByMe, likesCount: updatedVideo.likesCount });
});

router.put("/:videoId/save", async (req, res) => {
  const result = await findAccessibleVideo(req.params.videoId, req.userId.toString());
  if (result.error) return res.status(result.error.status).json({ message: result.error.message });
  if (result.video.status !== "ready") {
    return res.status(409).json({ message: "This video is still processing." });
  }
  const existing = await SavedVideo.findOne({ video: result.video._id, user: req.userId });
  if (existing) {
    await existing.deleteOne();
    return res.json({ savedByMe: false });
  }
  try {
    await SavedVideo.create({ video: result.video._id, user: req.userId });
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
  res.json({ savedByMe: true });
});

router.post("/:videoId/progress", async (req, res) => {
  const result = await findAccessibleVideo(req.params.videoId, req.userId.toString());
  if (result.error) return res.status(result.error.status).json({ message: result.error.message });
  const { video } = result;
  if (video.status !== "ready") {
    return res.status(409).json({ message: "This video is still processing." });
  }
  const position = Number(req.body?.positionSeconds);
  if (!Number.isFinite(position) || position < 0) {
    return res.status(400).json({ message: "Enter a valid playback position." });
  }
  const progressSeconds = Math.min(position, video.duration || position);
  const completed = video.duration > 0 && progressSeconds >= video.duration * 0.9;
  const update = await WatchHistory.updateOne(
    { video: video._id, user: req.userId },
    {
      $set: {
        progressSeconds: completed ? 0 : progressSeconds,
        durationSeconds: video.duration,
        completed,
        lastWatchedAt: new Date(),
      },
      $setOnInsert: { video: video._id, user: req.userId },
    },
    { upsert: true }
  );
  let viewsCount = video.viewsCount;
  if (update.upsertedCount) {
    const updatedVideo = await Video.findByIdAndUpdate(
      video._id,
      { $inc: { viewsCount: 1 } },
      { new: true }
    ).select("viewsCount");
    viewsCount = updatedVideo.viewsCount;
  }
  res.json({ progressSeconds: completed ? 0 : progressSeconds, completed, viewsCount });
});

router.get("/:videoId", async (req, res) => {
  const result = await findAccessibleVideo(req.params.videoId, req.userId.toString());
  if (result.error) return res.status(result.error.status).json({ message: result.error.message });
  const state = await interactionState([result.video], req.userId);
  res.json({ video: serializeVideo(result.video, state.viewer, state) });
});

router.delete("/:videoId", async (req, res) => {
  if (!isValidId(req.params.videoId)) {
    return res.status(400).json({ message: "Invalid video." });
  }
  const video = await Video.findOne({ _id: req.params.videoId, creator: req.userId });
  if (!video) return res.status(404).json({ message: "Video not found." });
  if (video.muxAssetId) await deleteMuxAsset(video.muxAssetId);

  await Promise.all([
    VideoLike.deleteMany({ video: video._id }),
    VideoComment.deleteMany({ video: video._id }),
    SavedVideo.deleteMany({ video: video._id }),
    WatchHistory.deleteMany({ video: video._id }),
    Playlist.updateMany({ videos: video._id }, { $pull: { videos: video._id } }),
  ]);
  await video.deleteOne();
  res.json({ message: "Video deleted." });
});

module.exports = router;
