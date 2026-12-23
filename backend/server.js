const path = require("node:path");
require("dotenv").config({ path: path.join(__dirname, ".env") });

const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const http = require("http");
const { Server } = require("socket.io");
const jwt = require("jsonwebtoken");

const Conversation = require("./models/Conversation");
const Project = require("./models/Project");
const authRoutes = require("./routes/auth");
const profileRoutes = require("./routes/profile");
const chatRoutes = require("./routes/chat");
const aiRoutes = require("./routes/ai");
const projectRoutes = require("./routes/projects");
const postRoutes = require("./routes/posts");
const notificationRoutes = require("./routes/notifications");
const videoRoutes = require("./routes/videos");
const safetyRoutes = require("./routes/safety");
const muxWebhook = require("./routes/muxWebhook");
const { areUsersBlocked } = require("./utils/socialBlocks");

const app = express();
const server = http.createServer(app);
const allowedOrigins = [
  "http://localhost:5173",
  "http://localhost:5174",
  "http://localhost:5176",
  "http://127.0.0.1:5173",
  "http://127.0.0.1:5174",
  "http://127.0.0.1:5176",
  ...(process.env.FRONTEND_ORIGIN ? [process.env.FRONTEND_ORIGIN] : []),
];

const io = new Server(server, {
  cors: { origin: allowedOrigins, methods: ["GET", "POST"] },
});
app.set("io", io);

const onlineUsers = new Map();

io.use((socket, next) => {
  try {
    if (!socket.handshake.auth.token) throw new Error("Authentication required");
    const decoded = jwt.verify(socket.handshake.auth.token, process.env.JWT_SECRET);
    socket.userId = decoded.id || decoded.userId;
    if (!socket.userId) throw new Error("Invalid user");
    next();
  } catch (error) {
    next(new Error(error.message));
  }
});

io.on("connection", (socket) => {
  if (!onlineUsers.has(socket.userId)) onlineUsers.set(socket.userId, new Set());
  onlineUsers.get(socket.userId).add(socket.id);
  socket.join(`user:${socket.userId}`);
  io.emit("online-users", Array.from(onlineUsers.keys()));

  socket.on("join-conversation", async (conversationId) => {
    if (typeof conversationId !== "string" || !mongoose.isValidObjectId(conversationId)) return;

    try {
      const conversation = await Conversation.findById(conversationId);
      if (!conversation?.participants.some((id) => id.toString() === socket.userId)) return;
      const otherParticipants = conversation.participants.filter(
        (id) => id.toString() !== socket.userId
      );
      if (await Promise.all(
        otherParticipants.map((id) => areUsersBlocked(socket.userId, id))
      ).then((blockedStates) => blockedStates.some(Boolean))) return;
      socket.join(conversationId);
    } catch (error) {
      console.error("Conversation room join failed:", error.message);
    }
  });

  socket.on("leave-conversation", (conversationId) => {
    if (typeof conversationId === "string") socket.leave(conversationId);
  });

  socket.on("join-project", async (projectId) => {
    if (typeof projectId !== "string" || !mongoose.isValidObjectId(projectId)) return;

    try {
      const project = await Project.findById(projectId).select("owner members");
      const isTeamMember = project && (
        project.owner.toString() === socket.userId ||
        project.members.some((memberId) => memberId.toString() === socket.userId)
      );
      if (isTeamMember) socket.join(`project:${projectId}`);
    } catch (error) {
      console.error("Project room join failed:", error.message);
    }
  });

  socket.on("leave-project", (projectId) => {
    if (typeof projectId === "string") socket.leave(`project:${projectId}`);
  });

  socket.on("project-typing", ({ projectId, isTyping } = {}) => {
    if (
      typeof projectId !== "string" ||
      !mongoose.isValidObjectId(projectId) ||
      !socket.rooms.has(`project:${projectId}`)
    ) return;

    socket.to(`project:${projectId}`).emit("project-user-typing", {
      projectId,
      userId: socket.userId,
      isTyping: Boolean(isTyping),
    });
  });

  socket.on("typing", ({ conversationId, isTyping } = {}) => {
    if (typeof conversationId !== "string" || !socket.rooms.has(conversationId)) return;
    socket.to(conversationId).emit("user-typing", {
      userId: socket.userId,
      conversationId,
      isTyping: Boolean(isTyping),
    });
  });

  socket.on("disconnect", () => {
    const sockets = onlineUsers.get(socket.userId);
    sockets?.delete(socket.id);
    if (sockets?.size === 0) onlineUsers.delete(socket.userId);
    io.emit("online-users", Array.from(onlineUsers.keys()));
  });
});

app.use(cors({ origin: allowedOrigins }));
app.post(
  "/api/webhooks/mux",
  express.raw({ type: "application/json", limit: "1mb" }),
  muxWebhook
);
app.use(express.json({ limit: "12mb" }));

app.get("/", (req, res) => {
  res.send("ALL FOR ART API is running successfully!");
});

app.use("/api/auth", authRoutes);
app.use("/api/profile", profileRoutes);
app.use("/api/chat", chatRoutes);
app.use("/api/ai", aiRoutes);
app.use("/api/projects", projectRoutes);
app.use("/api/posts", postRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/videos", videoRoutes);
app.use("/api/safety", safetyRoutes);

app.use((err, req, res, next) => {
  res.status(err.status || 500).json({ message: err.message, type: err.type });
});

mongoose
  .connect(process.env.MONGO_URI)
  .then(() => {
    const port = process.env.PORT || 5000;
    server.listen(port, () => console.log(`ALL FOR ART server running on port ${port}`));
  })
  .catch((error) => {
    console.error("MongoDB connection error:", error.message);
    process.exit(1);
  });
