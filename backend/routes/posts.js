const express = require("express");
const mongoose = require("mongoose");
const Post = require("../models/Post");
const User = require("../models/user");
const Comment = require("../models/Comment");
const auth = require("../middleware/authMiddleware");
const {
  createNotification,
  createNotifications,
} = require("../utils/createNotification");
const { areUsersBlocked, getBlockedUserIds } = require("../utils/socialBlocks");

const router = express.Router();
const MAX_MEDIA_BYTES = 8 * 1024 * 1024;
const MAX_DATA_URL_LENGTH = Math.ceil(MAX_MEDIA_BYTES / 3) * 4 + 128;
const PUBLIC_AUTHOR_FIELDS = "name category profilePic";
let postMediaBucket;

router.use(auth);

const getPostMediaBucket = () => {
  if (!postMediaBucket) {
    postMediaBucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, {
      bucketName: "postMedia",
    });
  }
  return postMediaBucket;
};

const formatPost = (post, userId) => ({
  _id: post._id,
  author: post.author,
  text: post.text,
  media: post.media?.fileId
    ? {
        url: `/api/posts/${post._id}/media`,
        mimeType: post.media.mimeType,
        size: post.media.size,
      }
    : null,
  likesCount: post.likes.length,
  commentsCount: post.commentsCount || 0,
  likedByMe: post.likes.some((id) => id.toString() === userId.toString()),
  createdAt: post.createdAt,
});

const parseMedia = (media) => {
  if (!media || typeof media.data !== "string") {
    return { error: "Choose an image or video file to attach." };
  }
  if (media.data.length > MAX_DATA_URL_LENGTH) {
    return { error: "Media must be 8 MB or smaller." };
  }

  const match = media.data.match(
    /^data:(image\/(?:jpeg|png|webp|gif|avif)|video\/(?:mp4|webm|ogg));base64,([A-Za-z0-9+/]+={0,2})$/
  );
  if (!match) {
    return { error: "Use a supported image or video format." };
  }

  const [, mimeType, encoded] = match;
  const buffer = Buffer.from(encoded, "base64");
  if (
    buffer.length === 0 ||
    buffer.length > MAX_MEDIA_BYTES ||
    buffer.toString("base64") !== encoded
  ) {
    return { error: "Media must be a valid file no larger than 8 MB." };
  }

  return {
    value: { buffer, mimeType, size: buffer.length },
  };
};

const uploadMedia = (media, userId) => new Promise((resolve, reject) => {
  const uploadStream = getPostMediaBucket().openUploadStream("post-media", {
    metadata: { mimeType: media.mimeType, owner: userId },
  });
  uploadStream.once("error", reject);
  uploadStream.once("finish", () => resolve(uploadStream.id));
  uploadStream.end(media.buffer);
});

router.get("/", async (req, res) => {
  const blockedUserIds = await getBlockedUserIds(req.userId);
  const posts = await Post.find({ author: { $nin: blockedUserIds } })
    .sort({ createdAt: -1 })
    .limit(30)
    .populate("author", PUBLIC_AUTHOR_FIELDS);
  res.json({ posts: posts.map((post) => formatPost(post, req.userId)) });
});

router.get("/user/:userId", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.userId)) {
    return res.status(400).json({ message: "Invalid artist." });
  }
  if (await areUsersBlocked(req.userId, req.params.userId)) {
    return res.status(404).json({ message: "Artist not found." });
  }

  const [artist, posts, count] = await Promise.all([
    User.findById(req.params.userId).select("_id"),
    Post.find({ author: req.params.userId })
      .sort({ createdAt: -1 })
      .limit(24)
      .populate("author", PUBLIC_AUTHOR_FIELDS),
    Post.countDocuments({ author: req.params.userId }),
  ]);
  if (!artist) return res.status(404).json({ message: "Artist not found." });

  res.json({
    posts: posts.map((post) => formatPost(post, req.userId)),
    count,
  });
});

router.get("/:postId/comments", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.postId)) {
    return res.status(400).json({ message: "Invalid post." });
  }
  const post = await Post.findById(req.params.postId).select("author commentsCount");
  if (!post) return res.status(404).json({ message: "Post not found." });
  if (await areUsersBlocked(req.userId, post.author)) {
    return res.status(404).json({ message: "Post not found." });
  }

  const blockedUserIds = await getBlockedUserIds(req.userId);
  const comments = await Comment.find({
    post: post._id,
    author: { $nin: blockedUserIds },
  })
    .sort({ createdAt: -1 })
    .limit(50)
    .populate("author", "name category profilePic");
  res.json({ comments: comments.reverse(), commentsCount: post.commentsCount || 0 });
});

router.post("/:postId/comments", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.postId)) {
    return res.status(400).json({ message: "Invalid post." });
  }
  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  if (!text || text.length > 1000) {
    return res.status(400).json({ message: "Comments must be between 1 and 1,000 characters." });
  }

  const post = await Post.findById(req.params.postId).select("author");
  if (!post) return res.status(404).json({ message: "Post not found." });
  if (await areUsersBlocked(req.userId, post.author)) {
    return res.status(404).json({ message: "Post not found." });
  }

  const comment = await Comment.create({
    post: post._id,
    author: req.userId,
    text,
  });
  await comment.populate("author", "name category profilePic");
  const updatedPost = await Post.findByIdAndUpdate(
    post._id,
    { $inc: { commentsCount: 1 } },
    { new: true }
  ).select("commentsCount");
  if (!updatedPost) {
    await comment.deleteOne();
    return res.status(404).json({ message: "Post not found." });
  }

  await createNotification({
    app: req.app,
    recipientId: post.author,
    actorId: req.userId,
    type: "post_commented",
    postId: post._id,
    commentId: comment._id,
    details: text,
  });
  res.status(201).json({
    comment,
    commentsCount: updatedPost.commentsCount,
  });
});

router.get("/:postId/media", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.postId)) {
    return res.status(400).json({ message: "Invalid post." });
  }

  const post = await Post.findById(req.params.postId)
    .select("author media.fileId media.mimeType media.size");
  if (!post?.media?.fileId) return res.status(404).json({ message: "Post media not found." });
  if (await areUsersBlocked(req.userId, post.author)) {
    return res.status(404).json({ message: "Post media not found." });
  }

  res.set({
    "Content-Type": post.media.mimeType,
    "Content-Length": post.media.size,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, max-age=3600",
  });
  const downloadStream = getPostMediaBucket().openDownloadStream(post.media.fileId);
  downloadStream.once("error", (error) => {
    if (!res.headersSent) {
      res.status(404).json({ message: "Post media not found." });
    } else {
      console.error("Post media download failed:", error.message);
      res.destroy(error);
    }
  });
  downloadStream.pipe(res);
});

router.get("/mine", async (req, res) => {
  const [posts, count] = await Promise.all([
    Post.find({ author: req.userId })
      .sort({ createdAt: -1 })
      .limit(24)
      .populate("author", PUBLIC_AUTHOR_FIELDS),
    Post.countDocuments({ author: req.userId }),
  ]);
  res.json({ posts: posts.map((post) => formatPost(post, req.userId)), count });
});

router.post("/", async (req, res) => {
  const text = typeof req.body.text === "string" ? req.body.text.trim() : "";
  if (text.length > 2000) {
    return res.status(400).json({ message: "Posts must be 2,000 characters or fewer." });
  }

  let media = null;
  if (req.body.media) {
    const parsedMedia = parseMedia(req.body.media);
    if (parsedMedia.error) {
      return res.status(400).json({ message: parsedMedia.error });
    }
    media = parsedMedia.value;
  }
  if (!text && !media) {
    return res.status(400).json({ message: "Write something or attach an image or video." });
  }

  const fileId = media ? await uploadMedia(media, req.userId) : null;
  let post;
  try {
    post = await Post.create({
      author: req.userId,
      text,
      media: media
        ? { fileId, mimeType: media.mimeType, size: media.size }
        : undefined,
    });
  } catch (error) {
    if (fileId) await getPostMediaBucket().delete(fileId);
    throw error;
  }
  await post.populate("author", PUBLIC_AUTHOR_FIELDS);
  const [author, blockedUserIds] = await Promise.all([
    User.findById(req.userId).select("followers"),
    getBlockedUserIds(req.userId),
  ]);
  await createNotifications({
    app: req.app,
    recipientIds: (author?.followers || []).filter(
      (followerId) => !blockedUserIds.includes(followerId.toString())
    ),
    actorId: req.userId,
    type: "new_post",
    postId: post._id,
  });
  const count = await Post.countDocuments({ author: req.userId });
  res.status(201).json({ post: formatPost(post, req.userId), count });
});

router.put("/:postId/like", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.postId)) {
    return res.status(400).json({ message: "Invalid post." });
  }

  const post = await Post.findById(req.params.postId);
  if (!post) return res.status(404).json({ message: "Post not found." });
  if (await areUsersBlocked(req.userId, post.author)) {
    return res.status(404).json({ message: "Post not found." });
  }

  const isLiked = post.likes.some((id) => id.toString() === req.userId.toString());
  if (isLiked) {
    post.likes.pull(req.userId);
  } else {
    post.likes.addToSet(req.userId);
  }
  await post.save();
  await post.populate("author", PUBLIC_AUTHOR_FIELDS);
  if (!isLiked) {
    await createNotification({
      app: req.app,
      recipientId: post.author._id,
      actorId: req.userId,
      type: "post_liked",
      postId: post._id,
    });
  }
  res.json({ post: formatPost(post, req.userId) });
});

router.delete("/:postId", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.postId)) {
    return res.status(400).json({ message: "Invalid post." });
  }

  const post = await Post.findById(req.params.postId);
  if (!post) return res.status(404).json({ message: "Post not found." });
  if (post.author.toString() !== req.userId.toString()) {
    return res.status(403).json({ message: "You can only delete your own posts." });
  }

  if (post.media?.fileId) {
    await getPostMediaBucket().delete(post.media.fileId);
  }
  await Comment.deleteMany({ post: post._id });
  await post.deleteOne();
  const count = await Post.countDocuments({ author: req.userId });
  res.json({ message: "Post deleted.", count });
});

module.exports = router;
