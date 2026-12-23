const express = require("express");
const mongoose = require("mongoose");
const auth = require("../middleware/authMiddleware");
const User = require("../models/user");
const Post = require("../models/Post");
const Video = require("../models/Video");
const Conversation = require("../models/Conversation");
const Notification = require("../models/Notification");
const ModerationReport = require("../models/ModerationReport");
const { getBlockedUserIds } = require("../utils/socialBlocks");

const router = express.Router();
const moderatorEmails = () => (process.env.MODERATION_ADMIN_EMAILS || "")
  .split(",")
  .map((email) => email.trim().toLowerCase())
  .filter(Boolean);

router.use(auth);

const isModerator = async (userId) => {
  const allowedEmails = moderatorEmails();
  if (allowedEmails.length === 0) return false;
  const user = await User.findById(userId).select("email");
  return Boolean(user?.email && allowedEmails.includes(user.email.toLowerCase()));
};

const requireModerator = async (req, res, next) => {
  if (moderatorEmails().length === 0) {
    return res.status(503).json({
      message: "Report review is not configured. Set MODERATION_ADMIN_EMAILS in backend/.env.",
    });
  }
  if (!await isModerator(req.userId)) {
    return res.status(403).json({ message: "You do not have moderation access." });
  }
  return next();
};

router.get("/moderation-access", async (req, res) => {
  res.json({ isModerator: await isModerator(req.userId) });
});

router.get("/blocks", async (req, res) => {
  const user = await User.findById(req.userId)
    .select("blockedUsers")
    .populate("blockedUsers", "name category profilePic");
  res.json({ blockedUsers: user?.blockedUsers || [] });
});

router.post("/blocks/:userId", async (req, res) => {
  const { userId } = req.params;
  if (!mongoose.isValidObjectId(userId) || userId === req.userId.toString()) {
    return res.status(400).json({ message: "Choose a valid artist to block." });
  }
  const target = await User.findById(userId).select("name");
  if (!target) return res.status(404).json({ message: "Artist not found." });

  await Promise.all([
    User.updateOne(
      { _id: req.userId },
      {
        $addToSet: { blockedUsers: userId },
        $pull: {
          followers: userId,
          following: userId,
          connections: userId,
          connectionRequests: userId,
          sentConnectionRequests: userId,
        },
      }
    ),
    User.updateOne(
      { _id: userId },
      {
        $pull: {
          followers: req.userId,
          following: req.userId,
          connections: req.userId,
          connectionRequests: req.userId,
          sentConnectionRequests: req.userId,
        },
      }
    ),
    Notification.updateMany(
      {
        type: "follow_request",
        status: "pending",
        $or: [
          { recipient: req.userId, actor: userId },
          { recipient: userId, actor: req.userId },
        ],
      },
      { $set: { status: "declined", readAt: new Date() } }
    ),
  ]);

  const conversationIds = await Conversation.find({
    participants: { $all: [req.userId, userId] },
  }).distinct("_id");
  const io = req.app.get("io");
  for (const conversationId of conversationIds) {
    const roomId = conversationId.toString();
    io?.in(roomId).socketsLeave(roomId);
  }
  io?.to(`user:${req.userId}`).emit("social-block", { otherUserId: userId });
  io?.to(`user:${userId}`).emit("social-block", { otherUserId: req.userId.toString() });

  res.status(201).json({ message: `${target.name} has been blocked.` });
});

router.delete("/blocks/:userId", async (req, res) => {
  const { userId } = req.params;
  if (!mongoose.isValidObjectId(userId) || userId === req.userId.toString()) {
    return res.status(400).json({ message: "Choose a valid artist to unblock." });
  }
  const result = await User.updateOne(
    { _id: req.userId },
    { $pull: { blockedUsers: userId } }
  );
  if (result.matchedCount === 0) {
    return res.status(404).json({ message: "Account not found." });
  }
  res.json({ message: "Artist unblocked." });
});

router.post("/reports", async (req, res) => {
  if (moderatorEmails().length === 0) {
    return res.status(503).json({
      message: "Reporting is not available until MODERATION_ADMIN_EMAILS is configured.",
    });
  }

  const { targetType, targetId, reason } = req.body || {};
  const details = typeof req.body?.details === "string" ? req.body.details.trim() : "";
  if (
    !["account", "post", "video"].includes(targetType) ||
    !mongoose.isValidObjectId(targetId) ||
    !["spam", "harassment", "inappropriate", "copyright", "impersonation", "other"].includes(reason) ||
    details.length > 1000
  ) {
    return res.status(400).json({ message: "Enter a valid report type, reason, and details." });
  }

  const reportsInLastDay = await ModerationReport.countDocuments({
    reporter: req.userId,
    createdAt: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
  });
  if (reportsInLastDay >= 20) {
    return res.status(429).json({ message: "You have reached the daily report limit." });
  }

  let reportedUserId;
  if (targetType === "account") {
    if (targetId.toString() === req.userId.toString()) {
      return res.status(400).json({ message: "You cannot report your own account." });
    }
    if (!await User.exists({ _id: targetId })) {
      return res.status(404).json({ message: "Artist not found." });
    }
    reportedUserId = targetId;
  } else if (targetType === "post") {
    const post = await Post.findById(targetId).select("author");
    if (!post) return res.status(404).json({ message: "Post not found." });
    reportedUserId = post.author;
  } else {
    const video = await Video.findById(targetId).select("creator");
    if (!video) return res.status(404).json({ message: "Video not found." });
    reportedUserId = video.creator;
  }

  if (reportedUserId.toString() === req.userId.toString()) {
    return res.status(400).json({ message: "You cannot report your own content." });
  }

  try {
    const report = await ModerationReport.create({
      reporter: req.userId,
      reportedUser: reportedUserId,
      targetType,
      targetId,
      reason,
      details,
    });
    return res.status(201).json({
      message: "Report sent to the moderation team.",
      report: { _id: report._id, status: report.status, createdAt: report.createdAt },
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ message: "You have already reported this item." });
    }
    throw error;
  }
});

router.get("/reports/mine", async (req, res) => {
  const reports = await ModerationReport.find({ reporter: req.userId })
    .sort({ createdAt: -1 })
    .limit(50)
    .select("targetType reason status createdAt");
  res.json({ reports });
});

router.get("/moderation/reports", requireModerator, async (req, res) => {
  const reports = await ModerationReport.find({ status: "pending" })
    .sort({ createdAt: 1 })
    .limit(100)
    .populate("reporter", "name email")
    .populate("reportedUser", "name email");
  res.json({ reports });
});

router.patch("/moderation/reports/:reportId", requireModerator, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.reportId)) {
    return res.status(400).json({ message: "Invalid report." });
  }
  const { status } = req.body || {};
  const reviewNotes = typeof req.body?.reviewNotes === "string"
    ? req.body.reviewNotes.trim()
    : "";
  if (!["actioned", "dismissed"].includes(status) || reviewNotes.length > 1000) {
    return res.status(400).json({ message: "Choose a valid review decision and notes." });
  }

  const report = await ModerationReport.findOneAndUpdate(
    { _id: req.params.reportId, status: "pending" },
    {
      $set: {
        status,
        reviewNotes,
        reviewedBy: req.userId,
        reviewedAt: new Date(),
      },
    },
    { new: true, runValidators: true }
  );
  if (!report) return res.status(409).json({ message: "This report was already reviewed." });
  res.json({ report });
});

router.get("/blocked-users", async (req, res) => {
  res.json({ userIds: await getBlockedUserIds(req.userId) });
});

router.get("/status", async (req, res) => {
  res.json({ reportingReady: moderatorEmails().length > 0 });
});

module.exports = router;
