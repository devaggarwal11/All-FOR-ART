const mongoose = require("mongoose");

const videoSchema = new mongoose.Schema(
  {
    creator: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    type: {
      type: String,
      enum: ["reel", "video"],
      required: true,
    },
    title: { type: String, required: true, trim: true, maxlength: 150 },
    description: { type: String, trim: true, maxlength: 5000, default: "" },
    category: { type: String, trim: true, maxlength: 80, default: "Other" },
    hashtags: {
      type: [{ type: String, trim: true, lowercase: true, maxlength: 40 }],
      default: [],
    },
    visibility: {
      type: String,
      enum: ["public", "unlisted", "private"],
      default: "public",
    },
    allowComments: { type: Boolean, default: true },
    allowRemix: { type: Boolean, default: false },
    status: {
      type: String,
      enum: ["uploading", "processing", "ready", "errored"],
      default: "uploading",
    },
    muxUploadId: { type: String, default: "" },
    muxAssetId: { type: String, default: "" },
    playbackId: { type: String, default: "" },
    duration: { type: Number, default: 0, min: 0 },
    aspectRatio: { type: String, default: "" },
    viewsCount: { type: Number, default: 0, min: 0 },
    likesCount: { type: Number, default: 0, min: 0 },
    commentsCount: { type: Number, default: 0, min: 0 },
    errorMessage: { type: String, trim: true, maxlength: 500, default: "" },
  },
  { timestamps: true }
);

videoSchema.index({ type: 1, status: 1, visibility: 1, createdAt: -1 });
videoSchema.index({ creator: 1, createdAt: -1 });
videoSchema.index({ muxUploadId: 1 }, { sparse: true });
videoSchema.index({ muxAssetId: 1 }, { sparse: true });

module.exports = mongoose.model("Video", videoSchema);
