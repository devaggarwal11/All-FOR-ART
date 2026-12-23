const express = require("express");
const mongoose = require("mongoose");
const auth = require("../middleware/authMiddleware");
const Project = require("../models/Project");
const ProjectMessage = require("../models/ProjectMessage");
const User = require("../models/user");
const { createNotification, createNotifications } = require("../utils/createNotification");

const router = express.Router();
router.use(auth);

const projectFields = [
  ["owner", "name category profilePic"],
  ["members", "name category profilePic"],
  ["applications.applicant", "name category profilePic"],
  ["tasks.assignedTo", "name category"],
];

const populateProject = (query) =>
  projectFields.reduce(
    (populatedQuery, [path, select]) => populatedQuery.populate(path, select),
    query
  );

const isTeamMember = (project, userId) =>
  project.owner.toString() === userId ||
  project.members.some((memberId) => memberId.toString() === userId);

const findProject = async (projectId) => {
  if (!mongoose.isValidObjectId(projectId)) return null;
  return Project.findById(projectId);
};

const serializeProjectMessage = (message) => ({
  _id: message._id,
  projectId: message.projectId.toString(),
  sender: message.sender
    ? {
        _id: message.sender._id,
        name: message.sender.name,
        category: message.sender.category,
        profilePic: message.sender.profilePic,
      }
    : { name: "Former member" },
  text: message.text,
  createdAt: message.createdAt,
});

router.get("/", async (req, res) => {
  const projects = await populateProject(
    Project.find({
      $or: [
        { status: "open" },
        { owner: req.userId },
        { members: req.userId },
      ],
    }).sort({ updatedAt: -1 })
  );

  res.json({
    projects: projects.map((project) => {
      const isOwner = project.owner._id.toString() === req.userId;
      const isMember = project.members.some(
        (member) => member._id.toString() === req.userId
      );
      const ownApplication = project.applications.find(
        (application) => application.applicant._id.toString() === req.userId
      );

      return {
        ...project.toObject(),
        applications: isOwner ? project.applications : [],
        tasks: isOwner || isMember ? project.tasks : [],
        applicationCount: project.applications.length,
        applicationStatus: ownApplication?.status || null,
      };
    }),
  });
});

router.get("/:projectId/messages", async (req, res) => {
  const project = await findProject(req.params.projectId);
  if (!project) return res.status(404).json({ message: "Project not found." });
  if (!isTeamMember(project, req.userId)) {
    return res.status(403).json({ message: "Only project team members can view this chat." });
  }

  const messages = await ProjectMessage.find({ projectId: project._id })
    .sort({ createdAt: -1 })
    .limit(100)
    .populate("sender", "name category profilePic");

  res.json({ messages: messages.reverse().map(serializeProjectMessage) });
});

router.post("/:projectId/messages", async (req, res) => {
  const project = await findProject(req.params.projectId);
  if (!project) return res.status(404).json({ message: "Project not found." });
  if (!isTeamMember(project, req.userId)) {
    return res.status(403).json({ message: "Only project team members can send messages." });
  }

  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  if (!text || text.length > 2000) {
    return res.status(400).json({ message: "Messages must be between 1 and 2000 characters." });
  }

  const message = await ProjectMessage.create({
    projectId: project._id,
    sender: req.userId,
    text,
  });
  await message.populate("sender", "name category profilePic");

  const newMessage = serializeProjectMessage(message);
  req.app.get("io").to(`project:${project._id}`).emit("project-message", newMessage);
  await createNotifications({
    app: req.app,
    recipientIds: [project.owner, ...project.members],
    actorId: req.userId,
    type: "project_message",
    projectId: project._id,
    details: project.title,
  });
  res.status(201).json({ message: newMessage });
});

router.post("/", async (req, res) => {
  const { title, description, requiredSkills, deadline } = req.body || {};
  const skills = Array.isArray(requiredSkills)
    ? requiredSkills
    : typeof requiredSkills === "string"
      ? requiredSkills.split(",")
      : [];
  const normalizedSkills = [...new Set(
    skills.map((skill) => String(skill).trim()).filter(Boolean)
  )].slice(0, 10);

  if (!title?.trim() || !description?.trim() || normalizedSkills.length === 0) {
    return res.status(400).json({
      message: "Add a project title, description, and at least one required skill.",
    });
  }

  if (title.trim().length > 100 || description.trim().length > 3000) {
    return res.status(400).json({ message: "Project details exceed the allowed length." });
  }

  const parsedDeadline = deadline ? new Date(deadline) : null;
  if (deadline && Number.isNaN(parsedDeadline.getTime())) {
    return res.status(400).json({ message: "Enter a valid project deadline." });
  }

  const project = await Project.create({
    title: title.trim(),
    description: description.trim(),
    requiredSkills: normalizedSkills,
    deadline: parsedDeadline,
    owner: req.userId,
  });

  const creator = await User.findById(req.userId).select("followers");
  await createNotifications({
    app: req.app,
    recipientIds: creator?.followers || [],
    actorId: req.userId,
    type: "new_project",
    projectId: project._id,
    details: project.title,
  });
  res.status(201).json({ project });
});

router.post("/:projectId/applications", async (req, res) => {
  const project = await findProject(req.params.projectId);
  if (!project) return res.status(404).json({ message: "Project not found." });
  if (project.status !== "open") {
    return res.status(409).json({ message: "This project is no longer accepting applications." });
  }
  if (isTeamMember(project, req.userId)) {
    return res.status(409).json({ message: "You are already part of this project." });
  }

  const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
  if (message.length > 500) {
    return res.status(400).json({ message: "Application message must be 500 characters or fewer." });
  }

  let application = project.applications.find(
    (item) => item.applicant.toString() === req.userId
  );
  if (application && application.status !== "declined") {
    return res.status(409).json({ message: "You have already applied to this project." });
  }
  if (application) {
    application.message = message;
    application.status = "pending";
    application.appliedAt = new Date();
  } else {
    project.applications.push({ applicant: req.userId, message });
  }

  await project.save();
  await createNotification({
    app: req.app,
    recipientId: project.owner,
    actorId: req.userId,
    type: "project_application",
    projectId: project._id,
    details: project.title,
  });
  res.status(201).json({ message: "Your application was sent." });
});

router.patch("/:projectId/applications/:applicationId", async (req, res) => {
  const project = await findProject(req.params.projectId);
  if (!project) return res.status(404).json({ message: "Project not found." });
  if (project.owner.toString() !== req.userId) {
    return res.status(403).json({ message: "Only the project owner can review applications." });
  }

  const { status } = req.body || {};
  if (!["accepted", "declined"].includes(status)) {
    return res.status(400).json({ message: "Choose accept or decline for this application." });
  }

  const application = project.applications.id(req.params.applicationId);
  if (!application) return res.status(404).json({ message: "Application not found." });
  if (application.status !== "pending") {
    return res.status(409).json({ message: "This application has already been reviewed." });
  }
  if (status === "accepted" && project.status !== "open") {
    return res.status(409).json({ message: "Reopen the project before accepting applicants." });
  }

  application.status = status;
  if (status === "accepted") project.members.addToSet(application.applicant);
  await project.save();

  await createNotification({
    app: req.app,
    recipientId: application.applicant,
    actorId: req.userId,
    type: status === "accepted"
      ? "project_application_accepted"
      : "project_application_declined",
    projectId: project._id,
    details: project.title,
  });
  res.json({ message: status === "accepted" ? "Artist added to the team." : "Application declined." });
});

router.patch("/:projectId/status", async (req, res) => {
  const project = await findProject(req.params.projectId);
  if (!project) return res.status(404).json({ message: "Project not found." });
  if (project.owner.toString() !== req.userId) {
    return res.status(403).json({ message: "Only the project owner can update its status." });
  }

  const { status } = req.body || {};
  if (!["open", "in-progress", "completed"].includes(status)) {
    return res.status(400).json({ message: "Choose a valid project status." });
  }
  project.status = status;
  await project.save();
  await createNotifications({
    app: req.app,
    recipientIds: [project.owner, ...project.members],
    actorId: req.userId,
    type: "project_status",
    projectId: project._id,
    details: project.title,
  });

  res.json({ message: "Project status updated." });
});

router.post("/:projectId/tasks", async (req, res) => {
  const project = await findProject(req.params.projectId);
  if (!project) return res.status(404).json({ message: "Project not found." });
  if (!isTeamMember(project, req.userId)) {
    return res.status(403).json({ message: "Only project team members can add tasks." });
  }

  const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";
  const assignedTo = req.body?.assignedTo || null;
  if (!title || title.length > 120) {
    return res.status(400).json({ message: "Task title must be between 1 and 120 characters." });
  }
  if (assignedTo) {
    const isAssignedToTeam = mongoose.isValidObjectId(assignedTo) &&
      (assignedTo === project.owner.toString() ||
        project.members.some((memberId) => memberId.toString() === assignedTo));
    if (!isAssignedToTeam) {
      return res.status(400).json({ message: "Assign tasks to a member of this project." });
    }
  }

  project.tasks.push({ title, assignedTo, createdBy: req.userId });
  await project.save();
  await createNotifications({
    app: req.app,
    recipientIds: [project.owner, ...project.members],
    actorId: req.userId,
    type: "project_task",
    projectId: project._id,
    details: title,
  });
  res.status(201).json({ message: "Task added." });
});

router.patch("/:projectId/tasks/:taskId", async (req, res) => {
  const project = await findProject(req.params.projectId);
  if (!project) return res.status(404).json({ message: "Project not found." });
  if (!isTeamMember(project, req.userId)) {
    return res.status(403).json({ message: "Only project team members can update tasks." });
  }

  const task = project.tasks.id(req.params.taskId);
  if (!task) return res.status(404).json({ message: "Task not found." });
  if (typeof req.body?.completed !== "boolean") {
    return res.status(400).json({ message: "Task completion must be true or false." });
  }

  task.completed = req.body.completed;
  await project.save();
  await createNotifications({
    app: req.app,
    recipientIds: [project.owner, ...project.members],
    actorId: req.userId,
    type: "project_task",
    projectId: project._id,
    details: task.title,
  });
  res.json({ message: "Task updated." });
});

module.exports = router;
