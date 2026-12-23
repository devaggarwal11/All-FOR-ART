const mongoose = require("mongoose");

const playlistSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    title: { type: String, required: true, trim: true, maxlength: 100 },
    description: { type: String, trim: true, maxlength: 500, default: "" },
    visibility: {
      type: String,
      enum: ["public", "private"],
      default: "public",
    },
    videos: [{ type: mongoose.Schema.Types.ObjectId, ref: "Video" }],
  },
  { timestamps: true }
);

playlistSchema.index({ owner: 1, updatedAt: -1 });

module.exports = mongoose.model("Playlist", playlistSchema);
