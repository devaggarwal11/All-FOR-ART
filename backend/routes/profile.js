const express = require("express");
const mongoose = require("mongoose");
const User = require("../models/user");
const Notification = require("../models/Notification");
const auth = require("../middleware/authMiddleware");
const { createNotification, serializeNotification } = require("../utils/createNotification");
const { areUsersBlocked, getBlockedUserIds } = require("../utils/socialBlocks");

const router = express.Router();
router.use(auth);

const publicArtistFields = "name category skills bio profilePic";
const includesId = (ids, id) =>
  ids.some((item) => item.toString() === id.toString());
const normalizeText = (value) => String(value || "").trim().toLowerCase();

router.get("/discover", async (req, res) => {
  const currentUser = await User.findById(req.userId).select(
    "category skills following connectionRequests sentConnectionRequests blockedUsers"
  );
  if (!currentUser) return res.status(404).json({ message: "Artist profile not found." });

  const users = await User.find({
    _id: {
      $ne: req.userId,
      $nin: currentUser.blockedUsers || [],
    },
    blockedUsers: { $ne: req.userId },
  })
    .select(publicArtistFields)
    .lean();
  const currentSkills = new Set(
    (currentUser.skills || []).map(normalizeText).filter(Boolean)
  );
  const currentCategory = normalizeText(currentUser.category);
  const artists = users
    .filter((user) =>
      !includesId(currentUser.following || [], user._id) &&
      !includesId(currentUser.sentConnectionRequests || [], user._id)
    )
    .map((user) => {
      const sharedSkills = (user.skills || [])
        .filter((skill) => currentSkills.has(normalizeText(skill)))
        .slice(0, 3);
      const sameCategory =
        currentCategory && currentCategory === normalizeText(user.category);
      const recommendationScore = sharedSkills.length * 3 + (sameCategory ? 2 : 0);
      const recommendationReason = sharedSkills.length
        ? `Shared skills: ${sharedSkills.join(", ")}`
        : sameCategory
          ? `Same creative field: ${user.category}`
          : user.category
            ? `Explore ${user.category}`
            : "Discover a new creative perspective";

      return {
        _id: user._id,
        name: user.name,
        category: user.category,
        skills: user.skills,
        bio: user.bio,
        profilePic: user.profilePic,
        isFollowing: includesId(currentUser.following || [], user._id),
        requestSent: includesId(currentUser.sentConnectionRequests || [], user._id),
        requestReceived: includesId(currentUser.connectionRequests || [], user._id),
        recommendationReason,
        recommendationScore,
      };
    })
    .sort((first, second) =>
      second.recommendationScore - first.recommendationScore ||
      first.name.localeCompare(second.name)
    );
  res.json({ artists });
});

router.get("/public/:userId", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.userId)) {
    return res.status(400).json({ message: "Invalid artist." });
  }

  const [artist, viewer] = await Promise.all([
    User.findById(req.params.userId)
      .select(`${publicArtistFields} followers following`),
    User.findById(req.userId)
      .select("following sentConnectionRequests connectionRequests blockedUsers"),
  ]);
  if (!artist) return res.status(404).json({ message: "Artist not found." });
  if (!viewer) return res.status(404).json({ message: "Your account was not found." });
  if (await areUsersBlocked(viewer._id, artist._id)) {
    return res.status(404).json({ message: "Artist not found." });
  }

  res.json({
    artist: {
      _id: artist._id,
      name: artist.name,
      category: artist.category,
      skills: artist.skills,
      bio: artist.bio,
      profilePic: artist.profilePic,
      followersCount: artist.followers.length,
      followingCount: artist.following.length,
      isFollowing: includesId(viewer.following, artist._id),
      requestSent: includesId(viewer.sentConnectionRequests || [], artist._id),
      requestReceived: includesId(viewer.connectionRequests || [], artist._id),
    },
  });
});

router.put("/update", async (req, res) => {
  const skills = typeof req.body.skills === "string"
    ? req.body.skills.split(",").map((skill) => skill.trim()).filter(Boolean)
    : req.body.skills;
  const user = await User.findByIdAndUpdate(
    req.userId,
    { name: req.body.name, category: req.body.category, skills, bio: req.body.bio, profilePic: req.body.profilePic },
    { new: true, runValidators: true }
  ).select("-password");
  res.json({ user });
});

router.get("/follow-stats/:userId", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.userId)) {
    return res.status(400).json({ message: "Invalid artist." });
  }
  const user = await User.findById(req.params.userId);
  if (!user) return res.status(404).json({ message: "Artist not found." });
  if (await areUsersBlocked(req.userId, user._id)) {
    return res.status(404).json({ message: "Artist not found." });
  }
  res.json({
    followersCount: user.followers.length,
    followingCount: user.following.length,
  });
});

router.get("/network", async (req, res) => {
  const user = await User.findById(req.userId)
    .select("followers following")
    .populate("followers", publicArtistFields)
    .populate("following", publicArtistFields);
  if (!user) return res.status(404).json({ message: "Artist not found." });
  const blockedIds = new Set(await getBlockedUserIds(req.userId));
  const followers = user.followers.filter(
    (artist) => artist && !blockedIds.has(artist._id.toString())
  );
  const following = user.following.filter(
    (artist) => artist && !blockedIds.has(artist._id.toString())
  );

  res.json({
    followers,
    following,
    followersCount: followers.length,
    followingCount: following.length,
  });
});

router.get("/followers/:userId", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.userId)) {
    return res.status(400).json({ message: "Invalid artist." });
  }
  const user = await User.findById(req.params.userId).populate("followers", publicArtistFields);
  if (!user) return res.status(404).json({ message: "Artist not found." });
  if (await areUsersBlocked(req.userId, user._id)) {
    return res.status(404).json({ message: "Artist not found." });
  }
  const blockedIds = new Set(await getBlockedUserIds(req.userId));
  res.json({
    followers: user.followers.filter(
      (artist) => artist && !blockedIds.has(artist._id.toString())
    ),
  });
});

router.get("/following/:userId", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.userId)) {
    return res.status(400).json({ message: "Invalid artist." });
  }
  const user = await User.findById(req.params.userId).populate("following", publicArtistFields);
  if (!user) return res.status(404).json({ message: "Artist not found." });
  if (await areUsersBlocked(req.userId, user._id)) {
    return res.status(404).json({ message: "Artist not found." });
  }
  const blockedIds = new Set(await getBlockedUserIds(req.userId));
  res.json({
    following: user.following.filter(
      (artist) => artist && !blockedIds.has(artist._id.toString())
    ),
  });
});

router.put("/follow/:id", async (req, res) => {
  const targetId = req.params.id;
  if (!mongoose.isValidObjectId(targetId) || targetId === req.userId) {
    return res.status(400).json({ message: "Invalid artist." });
  }

  const [followerBefore, targetBefore] = await Promise.all([
    User.findById(req.userId).select("following"),
    User.findById(targetId).select("followers"),
  ]);
  if (!followerBefore || !targetBefore) {
    return res.status(404).json({ message: "Artist not found." });
  }
  if (await areUsersBlocked(req.userId, targetId)) {
    return res.status(404).json({ message: "Artist not found." });
  }
  const alreadyFollowing = includesId(followerBefore.following, targetId);

  const [follower, target] = await Promise.all([
    User.findByIdAndUpdate(req.userId, { $addToSet: { following: targetId } }, { new: true })
      .select("following"),
    User.findByIdAndUpdate(targetId, { $addToSet: { followers: req.userId } }, { new: true })
      .select("followers"),
  ]);
  if (!follower || !target) {
    return res.status(404).json({ message: "Artist not found." });
  }
  if (!alreadyFollowing) {
    await createNotification({
      app: req.app,
      recipientId: targetId,
      actorId: req.userId,
      type: "followed",
    });
  }
  res.json({
    following: true,
    followersCount: target.followers.length,
    followingCount: follower.following.length,
    message: "Artist followed",
  });
});

router.put("/unfollow/:id", async (req, res) => {
  const targetId = req.params.id;
  if (!mongoose.isValidObjectId(targetId) || targetId === req.userId) {
    return res.status(400).json({ message: "Invalid artist." });
  }
  const [follower, target] = await Promise.all([
    User.findByIdAndUpdate(req.userId, { $pull: { following: targetId } }, { new: true })
      .select("following"),
    User.findByIdAndUpdate(targetId, { $pull: { followers: req.userId } }, { new: true })
      .select("followers"),
  ]);
  if (!follower || !target) {
    return res.status(404).json({ message: "Artist not found." });
  }
  res.json({
    following: false,
    followersCount: target.followers.length,
    followingCount: follower.following.length,
    message: "Artist unfollowed",
  });
});

router.post("/follow-requests/:id", async (req, res) => {
  const recipientId = req.params.id;
  if (!mongoose.isValidObjectId(recipientId) || recipientId === req.userId) {
    return res.status(400).json({ message: "Invalid artist." });
  }

  const [sender, recipient] = await Promise.all([
    User.findById(req.userId).select("following sentConnectionRequests"),
    User.findById(recipientId).select("connectionRequests sentConnectionRequests"),
  ]);
  if (!sender || !recipient) return res.status(404).json({ message: "Artist not found." });
  if (await areUsersBlocked(req.userId, recipientId)) {
    return res.status(404).json({ message: "Artist not found." });
  }
  if (includesId(sender.following, recipientId)) {
    return res.status(409).json({ message: "You already follow this artist." });
  }
  if (includesId(sender.sentConnectionRequests || [], recipientId)) {
    return res.status(409).json({ message: "Your follow request is already pending." });
  }
  if (includesId(recipient.connectionRequests, req.userId)) {
    return res.status(409).json({ message: "Review this artist's pending follow request." });
  }

  await Promise.all([
    User.updateOne(
      { _id: req.userId },
      { $addToSet: { sentConnectionRequests: recipientId } }
    ),
    User.updateOne(
      { _id: recipientId },
      { $addToSet: { connectionRequests: req.userId } }
    ),
  ]);
  await createNotification({
    app: req.app,
    recipientId,
    actorId: req.userId,
    type: "follow_request",
    status: "pending",
  });
  res.status(201).json({ message: "Follow request sent." });
});

router.get("/follow-requests", async (req, res) => {
  const user = await User.findById(req.userId)
    .select("connectionRequests")
    .populate("connectionRequests", publicArtistFields);
  res.json({ requests: user?.connectionRequests || [] });
});

router.patch("/follow-requests/:id", async (req, res) => {
  const requesterId = req.params.id;
  const { action } = req.body || {};
  if (
    !mongoose.isValidObjectId(requesterId) ||
    requesterId === req.userId ||
    !["accept", "decline"].includes(action)
  ) {
    return res.status(400).json({ message: "Invalid follow request action." });
  }

  const requester = await User.findById(requesterId).select(publicArtistFields);
  if (!requester) return res.status(404).json({ message: "Artist not found." });
  if (await areUsersBlocked(req.userId, requesterId)) {
    return res.status(404).json({ message: "Artist not found." });
  }

  const accepting = action === "accept";
  const recipient = await User.findOneAndUpdate(
    { _id: req.userId, connectionRequests: requesterId },
    {
      $pull: {
        connectionRequests: requesterId,
        sentConnectionRequests: requesterId,
      },
      ...(accepting ? { $addToSet: { followers: requesterId } } : {}),
    },
    { new: true }
  ).select("followers");
  if (!recipient) {
    return res.status(409).json({ message: "This follow request is no longer pending." });
  }

  const sender = await User.findOneAndUpdate(
    { _id: requesterId, sentConnectionRequests: req.userId },
    {
      $pull: {
        connectionRequests: req.userId,
        sentConnectionRequests: req.userId,
      },
      ...(accepting ? { $addToSet: { following: req.userId } } : {}),
    },
    { new: true }
  ).select("following");
  if (!sender) {
    const cleanup = {
      $pull: {
        connectionRequests: requesterId,
        sentConnectionRequests: requesterId,
      },
    };
    if (accepting) cleanup.$pull.followers = requesterId;
    await User.updateOne(
      { _id: req.userId },
      cleanup
    );
    return res.status(409).json({ message: "This follow request is no longer pending." });
  }

  const status = accepting ? "accepted" : "declined";
  const requestNotification = await Notification.findOneAndUpdate(
    {
      recipient: req.userId,
      actor: requesterId,
      type: "follow_request",
      status: "pending",
    },
    {
      $set: { status, readAt: new Date() },
      $setOnInsert: {
        recipient: req.userId,
        actor: requesterId,
        type: "follow_request",
      },
    },
    { upsert: true, new: true }
  ).populate("actor", "name category profilePic");

  const io = req.app.get("io");
  if (io) {
    io.to(`user:${req.userId}`).emit(
      "notification:update",
      serializeNotification(requestNotification)
    );
  }

  if (accepting) {
    await Promise.all([
      createNotification({
        app: req.app,
        recipientId: requesterId,
        actorId: req.userId,
        type: "follow_request_accepted",
      }),
      createNotification({
        app: req.app,
        recipientId: req.userId,
        actorId: requesterId,
        type: "followed",
      }),
    ]);
  } else {
    await createNotification({
      app: req.app,
      recipientId: requesterId,
      actorId: req.userId,
      type: "follow_request_declined",
    });
  }

  res.json({
    message: accepting
      ? `${requester.name} is now following you.`
      : "Follow request declined.",
    notification: serializeNotification(requestNotification),
    followersCount: recipient.followers.length,
    followingCount: sender.following.length,
    artist: {
      _id: requester._id,
      name: requester.name,
      category: requester.category,
      skills: requester.skills,
      bio: requester.bio,
      profilePic: requester.profilePic,
    },
  });
});

module.exports = router;
