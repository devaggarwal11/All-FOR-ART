const User = require("../models/user");

const areUsersBlocked = async (firstUserId, secondUserId) => {
  if (!firstUserId || !secondUserId) return false;
  return Boolean(await User.exists({
    $or: [
      { _id: firstUserId, blockedUsers: secondUserId },
      { _id: secondUserId, blockedUsers: firstUserId },
    ],
  }));
};

const getBlockedUserIds = async (userId) => {
  const [user, blockers] = await Promise.all([
    User.findById(userId).select("blockedUsers").lean(),
    User.find({ blockedUsers: userId }).select("_id").lean(),
  ]);
  return [...new Set([
    ...(user?.blockedUsers || []).map((id) => id.toString()),
    ...blockers.map((blocker) => blocker._id.toString()),
  ])];
};

module.exports = { areUsersBlocked, getBlockedUserIds };
