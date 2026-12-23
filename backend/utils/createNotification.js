const Notification = require("../models/Notification");

const serializeNotification = (notification) => {
  const post = notification.post;
  const populatedPost = post && typeof post.text === "string";
  const postId = populatedPost ? post._id : post;
  const video = notification.video;
  const populatedVideo = video && typeof video.title === "string";

  return {
    _id: notification._id,
    actor: notification.actor,
    type: notification.type,
    postId: postId?.toString() || null,
    postPreview: populatedPost
      ? {
          text: post.text,
          media: post.media?.fileId
            ? {
                url: `/api/posts/${post._id}/media`,
                mimeType: post.media.mimeType,
              }
            : null,
        }
      : null,
    commentId: notification.comment?.toString() || null,
    projectId: notification.project?.toString() || null,
    videoId: populatedVideo ? video._id.toString() : video?.toString() || null,
    videoPreview: populatedVideo
      ? { title: video.title, type: video.type, status: video.status }
      : null,
    details: notification.details,
    status: notification.status,
    readAt: notification.readAt,
    createdAt: notification.createdAt,
  };
};

const createNotifications = async ({
  app,
  recipientIds,
  actorId,
  type,
  postId,
  commentId,
  videoId,
  projectId,
  details = "",
  status = null,
}) => {
  const uniqueRecipients = [...new Set(
    recipientIds
      .filter(Boolean)
      .map((id) => id.toString())
      .filter((id) => id !== actorId.toString())
  )];
  if (uniqueRecipients.length === 0) return [];

  const notifications = await Notification.insertMany(
    uniqueRecipients.map((recipient) => ({
      recipient,
      actor: actorId,
      type,
      post: postId,
      comment: commentId,
      video: videoId,
      project: projectId,
      details: details.slice(0, 500),
      status,
    }))
  );
  await Notification.populate(notifications, [
    { path: "actor", select: "name category profilePic" },
    { path: "post", select: "text media.fileId media.mimeType" },
    { path: "video", select: "title type status" },
  ]);

  const serialized = notifications.map(serializeNotification);
  const io = app.get("io");
  if (io) {
    notifications.forEach((notification, index) => {
      io.to(`user:${notification.recipient}`).emit("notification:new", serialized[index]);
    });
  }
  return serialized;
};

const createNotification = async (options) => {
  const [notification] = await createNotifications({
    ...options,
    recipientIds: [options.recipientId],
  });
  return notification || null;
};

module.exports = {
  createNotification,
  createNotifications,
  serializeNotification,
};
