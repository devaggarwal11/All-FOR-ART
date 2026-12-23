const express = require("express");
const mongoose = require("mongoose");
const Notification = require("../models/Notification");
const User = require("../models/user");
const auth = require("../middleware/authMiddleware");
const { serializeNotification } = require("../utils/createNotification");

const router = express.Router();
router.use(auth);

router.get("/", async (req, res) => {
  const user = await User.findById(req.userId).select("connectionRequests");
  const pendingRequests = user?.connectionRequests || [];
  await Promise.all(
    pendingRequests.map((actor) =>
      Notification.updateOne(
        {
          recipient: req.userId,
          actor,
          type: "follow_request",
          status: "pending",
        },
        {
          $setOnInsert: {
            recipient: req.userId,
            actor,
            type: "follow_request",
            status: "pending",
          },
        },
        { upsert: true }
      )
    )
  );

  const [notifications, unreadCount] = await Promise.all([
    Notification.find({ recipient: req.userId })
      .sort({ createdAt: -1 })
      .limit(50)
      .populate("actor", "name category profilePic")
      .populate("post", "text media.fileId media.mimeType")
      .populate("video", "title type status"),
    Notification.countDocuments({ recipient: req.userId, readAt: null }),
  ]);
  res.json({
    notifications: notifications.map(serializeNotification),
    unreadCount,
  });
});

router.patch("/read-all", async (req, res) => {
  const result = await Notification.updateMany(
    { recipient: req.userId, readAt: null },
    { $set: { readAt: new Date() } }
  );
  res.json({ markedRead: result.modifiedCount || 0 });
});

router.patch("/:notificationId/read", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.notificationId)) {
    return res.status(400).json({ message: "Invalid notification." });
  }

  const notification = await Notification.findOneAndUpdate(
    { _id: req.params.notificationId, recipient: req.userId },
    { $set: { readAt: new Date() } },
    { new: true }
  )
    .populate("actor", "name category profilePic")
    .populate("post", "text media.fileId media.mimeType")
    .populate("video", "title type status");
  if (!notification) return res.status(404).json({ message: "Notification not found." });

  res.json({ notification: serializeNotification(notification) });
});

module.exports = router;
