const mongoose = require("mongoose");

const notificationSchema = new mongoose.Schema(
  {
    recipient: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    actor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    type: {
      type: String,
      enum: [
        "follow_request",
        "follow_request_accepted",
        "follow_request_declined",
        "followed",
        "post_liked",
        "post_commented",
        "new_post",
        "new_reel",
        "new_video",
        "video_liked",
        "video_commented",
        "new_project",
        "project_application",
        "project_application_accepted",
        "project_application_declined",
        "project_status",
        "project_task",
        "project_message",
        "message_received",
      ],
      required: true,
    },
    post: { type: mongoose.Schema.Types.ObjectId, ref: "Post" },
    comment: { type: mongoose.Schema.Types.ObjectId, ref: "Comment" },
    video: { type: mongoose.Schema.Types.ObjectId, ref: "Video" },
    project: { type: mongoose.Schema.Types.ObjectId, ref: "Project" },
    details: { type: String, trim: true, maxlength: 500, default: "" },
    status: {
      type: String,
      enum: ["pending", "accepted", "declined", null],
      default: null,
    },
    readAt: { type: Date, default: null },
  },
  { timestamps: true }
);

notificationSchema.index({ recipient: 1, createdAt: -1 });
notificationSchema.index({ recipient: 1, readAt: 1, createdAt: -1 });

module.exports = mongoose.model("Notification", notificationSchema);
