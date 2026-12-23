const express = require("express");
const mongoose = require("mongoose");
const auth = require("../middleware/authMiddleware");
const Conversation = require("../models/Conversation");
const Message = require("../models/Message");
const User = require("../models/user");
const { createNotifications } = require("../utils/createNotification");
const { areUsersBlocked } = require("../utils/socialBlocks");

const router = express.Router();
router.use(auth);

router.post("/conversation/:artistId", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.artistId) ||
      req.params.artistId === req.userId.toString()) {
    return res.status(400).json({ message: "Choose a valid artist." });
  }
  const artist = await User.findById(req.params.artistId).select("_id");
  if (!artist) return res.status(404).json({ message: "Artist not found." });
  if (await areUsersBlocked(req.userId, req.params.artistId)) {
    return res.status(404).json({ message: "Artist not found." });
  }
  let conversation = await Conversation.findOne({
    participants: { $all: [req.userId, req.params.artistId] },
  });
  if (!conversation) {
    conversation = await Conversation.create({
      participants: [req.userId, req.params.artistId],
    });
  }
  res.json({ conversation });
});

router.get("/messages/:conversationId", async (req, res) => {
  const conversation = await Conversation.findById(req.params.conversationId);
  if (!conversation?.participants.some((id) => id.toString() === req.userId)) {
    return res.status(403).json({ message: "Access denied" });
  }
  const otherParticipants = conversation.participants.filter(
    (id) => id.toString() !== req.userId.toString()
  );
  if ((await Promise.all(
    otherParticipants.map((id) => areUsersBlocked(req.userId, id))
  )).some(Boolean)) {
    return res.status(404).json({ message: "Conversation not found." });
  }
  const messages = await Message.find({ conversationId: req.params.conversationId }).sort({ createdAt: 1 });
  res.json({
    messages: messages.map((message) => ({
      _id: message._id,
      sender: message.sender.toString(),
      text: message.text,
      createdAt: message.createdAt,
    })),
  });
});

router.post("/send/:conversationId", async (req, res) => {
  const conversation = await Conversation.findById(req.params.conversationId);
  if (!conversation?.participants.some((id) => id.toString() === req.userId)) {
    return res.status(403).json({ message: "Access denied" });
  }
  const otherParticipants = conversation.participants.filter(
    (id) => id.toString() !== req.userId.toString()
  );
  if ((await Promise.all(
    otherParticipants.map((id) => areUsersBlocked(req.userId, id))
  )).some(Boolean)) {
    return res.status(404).json({ message: "Conversation not found." });
  }
  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  if (!text || text.length > 2000) {
    return res.status(400).json({ message: "Messages must be between 1 and 2,000 characters." });
  }
  const message = await Message.create({
    conversationId: req.params.conversationId,
    sender: req.userId,
    text,
  });
  const newMessage = {
    _id: message._id,
    sender: req.userId,
    text: message.text,
    conversationId: req.params.conversationId,
    createdAt: message.createdAt,
  };

  req.app.get("io").to(req.params.conversationId).emit("receive-message", newMessage);
  await createNotifications({
    app: req.app,
    recipientIds: conversation.participants,
    actorId: req.userId,
    type: "message_received",
    details: text,
  });
  res.status(201).json({ newMessage });
});

module.exports = router;
