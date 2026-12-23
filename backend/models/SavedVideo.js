const mongoose = require("mongoose");

const savedVideoSchema = new mongoose.Schema(
  {
    video: { type: mongoose.Schema.Types.ObjectId, ref: "Video", required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true }
);

savedVideoSchema.index({ video: 1, user: 1 }, { unique: true });
savedVideoSchema.index({ user: 1, createdAt: -1 });

module.exports = mongoose.model("SavedVideo", savedVideoSchema);
