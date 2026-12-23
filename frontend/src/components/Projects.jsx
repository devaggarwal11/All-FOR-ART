import { useCallback, useEffect, useMemo, useState } from "react";
import ProjectChat from "./ProjectChat";
import "./Projects.css";

const API_URL = "http://localhost:5000/api/projects";

const emptyProjectForm = {
  title: "",
  description: "",
  requiredSkills: "",
  deadline: "",
};

async function projectRequest(path, { method = "GET", body } = {}) {
  const headers = {
    Authorization: `Bearer ${localStorage.getItem("token")}`,
  };

  if (body !== undefined) headers["Content-Type"] = "application/json";

  const response = await fetch(`${API_URL}${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.message || "The project request failed.");
  }

  return data;
}

function isProjectMember(project, userId) {
  return (
    String(project.owner?._id) === String(userId) ||
    project.members.some((member) => String(member._id) === String(userId))
  );
}

function formatDate(value) {
  if (!value) return "";
  return new Date(value).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function Projects({ currentUserId, socket }) {
  const [projects, setProjects] = useState([]);
  const [filter, setFilter] = useState("discover");
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [projectForm, setProjectForm] = useState(emptyProjectForm);
  const [applicationMessage, setApplicationMessage] = useState("");
  const [taskTitle, setTaskTitle] = useState("");
  const [assignedTo, setAssignedTo] = useState("");
  const [minimumDeadline] = useState(() => new Date().toISOString().slice(0, 10));

  const refreshProjects = useCallback(async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    setError("");

    try {
      const data = await projectRequest("");
      setProjects(data.projects || []);
      return true;
    } catch (requestError) {
      setError(requestError.message || "Unable to load projects.");
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;

    projectRequest("")
      .then((data) => {
        if (active) setProjects(data.projects || []);
      })
      .catch((requestError) => {
        if (active) setError(requestError.message || "Unable to load projects.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const myProjects = useMemo(
    () => projects.filter((project) => isProjectMember(project, currentUserId)),
    [projects, currentUserId]
  );
  const discoverProjects = useMemo(
    () => projects.filter(
      (project) =>
        project.status === "open" &&
        !isProjectMember(project, currentUserId)
    ),
    [projects, currentUserId]
  );
  const visibleProjects = filter === "mine" ? myProjects : discoverProjects;
  const selectedProject = visibleProjects.find(
    (project) => project._id === selectedProjectId
  );

  const createProject = async (event) => {
    event.preventDefault();
    setError("");
    setNotice("");
    setWorking("create");

    try {
      const data = await projectRequest("", {
        method: "POST",
        body: {
          ...projectForm,
          requiredSkills: projectForm.requiredSkills
            .split(",")
            .map((skill) => skill.trim())
            .filter(Boolean),
        },
      });

      setProjectForm(emptyProjectForm);
      setShowCreateForm(false);
      setFilter("mine");
      setSelectedProjectId(data.project._id);
      const refreshed = await refreshProjects(false);
      if (refreshed) setNotice("Your project is live. Artists can now apply to join.");
    } catch (requestError) {
      setError(requestError.message || "Unable to create the project.");
    } finally {
      setWorking("");
    }
  };

  const runProjectAction = async (actionKey, action, successMessage) => {
    setError("");
    setNotice("");
    setWorking(actionKey);

    try {
      await action();
      const refreshed = await refreshProjects(false);
      if (refreshed) setNotice(successMessage);
    } catch (requestError) {
      setError(requestError.message || "The project action could not be completed.");
    } finally {
      setWorking("");
    }
  };

  const submitApplication = (event) => {
    event.preventDefault();
    if (!selectedProject) return;

    runProjectAction(
      "apply",
      async () => {
        await projectRequest(`/${selectedProject._id}/applications`, {
          method: "POST",
          body: { message: applicationMessage },
        });
        setApplicationMessage("");
      },
      "Your application has been sent to the project owner."
    );
  };

  const reviewApplication = (applicationId, status) => {
    if (!selectedProject) return;

    runProjectAction(
      `${status}-${applicationId}`,
      () => projectRequest(
        `/${selectedProject._id}/applications/${applicationId}`,
        { method: "PATCH", body: { status } }
      ),
      status === "accepted" ? "Artist added to your project team." : "Application declined."
    );
  };

  const updateStatus = (status) => {
    if (!selectedProject) return;

    runProjectAction(
      "status",
      () => projectRequest(`/${selectedProject._id}/status`, {
        method: "PATCH",
        body: { status },
      }),
      "Project status updated."
    );
  };

  const addTask = (event) => {
    event.preventDefault();
    if (!selectedProject || !taskTitle.trim()) return;

    runProjectAction(
      "task",
      async () => {
        await projectRequest(`/${selectedProject._id}/tasks`, {
          method: "POST",
          body: { title: taskTitle, assignedTo: assignedTo || null },
        });
        setTaskTitle("");
        setAssignedTo("");
      },
      "Task added to the project."
    );
  };

  const toggleTask = (task) => {
    if (!selectedProject) return;

    runProjectAction(
      `task-${task._id}`,
      () => projectRequest(`/${selectedProject._id}/tasks/${task._id}`, {
        method: "PATCH",
        body: { completed: !task.completed },
      }),
      task.completed ? "Task reopened." : "Task marked complete."
    );
  };

  const teamMembers = selectedProject
    ? [selectedProject.owner, ...selectedProject.members]
    : [];
  const isOwner =
    selectedProject &&
    String(selectedProject.owner?._id) === String(currentUserId);
  const isMember = selectedProject && isProjectMember(selectedProject, currentUserId);
  const showApplyCard = Boolean(
    selectedProject && !isOwner && !isMember && selectedProject.status === "open"
  );

  return (
    <section className="dashboard-content projects-page">
      <div className="projects-heading">
        <div>
          <p className="projects-eyebrow">MAKE SOMETHING TOGETHER</p>
          <h1>Collaboration projects</h1>
          <p>Find a creative team, share your skills, and bring an idea to life.</p>
        </div>
        <button
          className="projects-primary-button"
          type="button"
          onClick={() => {
            setShowCreateForm((isOpen) => !isOpen);
            setError("");
          }}
        >
          {showCreateForm ? "Close form" : "＋ Start a project"}
        </button>
      </div>

      {notice && <p className="projects-notice" role="status">{notice}</p>}
      {error && <p className="projects-error" role="alert">{error}</p>}

      {showCreateForm && (
        <form className="project-create-form" onSubmit={createProject}>
          <div className="project-form-heading">
            <div>
              <h2>Share your project idea</h2>
              <p>Be clear about the outcome and the artists you need.</p>
            </div>
          </div>
          <label>
            Project title
            <input
              required
              maxLength={100}
              value={projectForm.title}
              onChange={(event) =>
                setProjectForm({ ...projectForm, title: event.target.value })
              }
              placeholder="Example: Create an original music video"
            />
          </label>
          <label>
            Project brief
            <textarea
              required
              maxLength={3000}
              rows={4}
              value={projectForm.description}
              onChange={(event) =>
                setProjectForm({ ...projectForm, description: event.target.value })
              }
              placeholder="Describe the idea, goals, and what collaborators can expect."
            />
          </label>
          <div className="project-form-row">
            <label>
              Skills needed
              <input
                required
                value={projectForm.requiredSkills}
                onChange={(event) =>
                  setProjectForm({ ...projectForm, requiredSkills: event.target.value })
                }
                placeholder="Singer, filmmaker, editor"
              />
              <small>Separate skills with commas.</small>
            </label>
            <label>
              Target date <span className="optional-label">Optional</span>
              <input
                type="date"
                min={minimumDeadline}
                value={projectForm.deadline}
                onChange={(event) =>
                  setProjectForm({ ...projectForm, deadline: event.target.value })
                }
              />
            </label>
          </div>
          <div className="project-form-actions">
            <button
              className="projects-secondary-button"
              type="button"
              onClick={() => setShowCreateForm(false)}
            >
              Cancel
            </button>
            <button
              className="projects-primary-button"
              type="submit"
              disabled={working === "create"}
            >
              {working === "create" ? "Publishing..." : "Publish project"}
            </button>
          </div>
        </form>
      )}

      <div className="projects-toolbar">
        <div className="projects-tabs" role="tablist" aria-label="Project lists">
          <button
            className={filter === "discover" ? "active" : ""}
            type="button"
            role="tab"
            aria-selected={filter === "discover"}
            onClick={() => {
              setFilter("discover");
              setSelectedProjectId("");
              setError("");
            }}
          >
            Discover projects
          </button>
          <button
            className={filter === "mine" ? "active" : ""}
            type="button"
            role="tab"
            aria-selected={filter === "mine"}
            onClick={() => {
              setFilter("mine");
              setSelectedProjectId("");
              setError("");
            }}
          >
            My projects <span>{myProjects.length}</span>
          </button>
        </div>
        <button
          className="projects-refresh-button"
          type="button"
          onClick={() => refreshProjects()}
          disabled={loading}
        >
          {loading ? "Refreshing..." : "Refresh"}
        </button>
      </div>

      {loading ? (
        <div className="projects-empty-state">Loading projects...</div>
      ) : selectedProject ? (
        <div className={`project-detail-layout ${showApplyCard ? "with-apply" : ""}`}>
          <div className="project-detail-main">
            <button
              className="projects-back-button"
              type="button"
              onClick={() => setSelectedProjectId("")}
            >
              ← Back to projects
            </button>
            <article className="project-detail-card">
              <div className="project-detail-topline">
                <span className={`project-status status-${selectedProject.status}`}>
                  {selectedProject.status.replace("-", " ")}
                </span>
                {selectedProject.deadline && (
                  <span className="project-deadline">
                    Target date: {formatDate(selectedProject.deadline)}
                  </span>
                )}
              </div>
              <h2>{selectedProject.title}</h2>
              <p className="project-owner">
                Started by <strong>{selectedProject.owner?.name || "Artist"}</strong>
                {selectedProject.owner?.category && ` · ${selectedProject.owner.category}`}
              </p>
              <p className="project-description">{selectedProject.description}</p>
              <div className="project-skill-list">
                {selectedProject.requiredSkills.map((skill) => (
                  <span className="project-skill" key={skill}>{skill}</span>
                ))}
              </div>
              <div className="project-team-section">
                <h3>Project team <span>{teamMembers.length}</span></h3>
                <div className="project-team-list">
                  {teamMembers.map((member) => (
                    <div className="project-team-member" key={member._id}>
                      <div className="project-avatar">
                        {member.profilePic
                          ? <img src={member.profilePic} alt="" />
                          : (member.name || "A").charAt(0).toUpperCase()}
                      </div>
                      <div>
                        <strong>{member.name}</strong>
                        <small>
                          {String(member._id) === String(selectedProject.owner?._id)
                            ? "Project lead"
                            : member.category || "Artist"}
                        </small>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {isOwner && (
                <div className="project-status-control">
                  <label htmlFor="project-status">Project status</label>
                  <select
                    id="project-status"
                    value={selectedProject.status}
                    disabled={Boolean(working)}
                    onChange={(event) => updateStatus(event.target.value)}
                  >
                    <option value="open">Open for applications</option>
                    <option value="in-progress">In progress</option>
                    <option value="completed">Completed</option>
                  </select>
                </div>
              )}
            </article>

            {isOwner && (
              <section className="project-panel">
                <div className="project-panel-heading">
                  <div>
                    <h3>Applications</h3>
                    <p>{selectedProject.applicationCount || 0} artist(s) interested</p>
                  </div>
                </div>
                {selectedProject.applications.length === 0 ? (
                  <p className="project-muted">Applications will appear here.</p>
                ) : (
                  <div className="project-applications">
                    {selectedProject.applications.map((application) => (
                      <article className="project-application" key={application._id}>
                        <div className="project-application-header">
                          <div>
                            <strong>{application.applicant?.name || "Artist"}</strong>
                            <span>{application.applicant?.category || "Artist"}</span>
                          </div>
                          <span className={`application-status application-${application.status}`}>
                            {application.status}
                          </span>
                        </div>
                        {application.message && <p>{application.message}</p>}
                        {application.status === "pending" && (
                          <div className="project-form-actions">
                            <button
                              className="projects-secondary-button"
                              type="button"
                              disabled={Boolean(working)}
                              onClick={() => reviewApplication(application._id, "declined")}
                            >
                              Decline
                            </button>
                            <button
                              className="projects-primary-button"
                              type="button"
                              disabled={Boolean(working) || selectedProject.status !== "open"}
                              onClick={() => reviewApplication(application._id, "accepted")}
                            >
                              Accept artist
                            </button>
                          </div>
                        )}
                      </article>
                    ))}
                  </div>
                )}
              </section>
            )}

            {isMember && (
              <section className="project-panel">
                <div className="project-panel-heading">
                  <div>
                    <h3>Shared task board</h3>
                    <p>Keep the team aligned on the next steps.</p>
                  </div>
                </div>
                <form className="project-task-form" onSubmit={addTask}>
                  <input
                    required
                    maxLength={120}
                    value={taskTitle}
                    onChange={(event) => setTaskTitle(event.target.value)}
                    placeholder="Add a task for the team"
                  />
                  <select
                    value={assignedTo}
                    onChange={(event) => setAssignedTo(event.target.value)}
                    aria-label="Assign task to"
                  >
                    <option value="">Unassigned</option>
                    {teamMembers.map((member) => (
                      <option key={member._id} value={member._id}>{member.name}</option>
                    ))}
                  </select>
                  <button
                    className="projects-primary-button"
                    type="submit"
                    disabled={Boolean(working) || !taskTitle.trim()}
                  >
                    Add task
                  </button>
                </form>
                {selectedProject.tasks.length === 0 ? (
                  <p className="project-muted">No tasks yet. Add the first step for your team.</p>
                ) : (
                  <div className="project-task-list">
                    {selectedProject.tasks.map((task) => (
                      <label className="project-task" key={task._id}>
                        <input
                          type="checkbox"
                          checked={task.completed}
                          disabled={Boolean(working)}
                          onChange={() => toggleTask(task)}
                        />
                        <span className={task.completed ? "task-completed" : ""}>
                          {task.title}
                        </span>
                        {task.assignedTo?.name && (
                          <small>{task.assignedTo.name}</small>
                        )}
                      </label>
                    ))}
                  </div>
                )}
              </section>
            )}

            {isMember && (
              <ProjectChat
                key={selectedProject._id}
                currentUserId={currentUserId}
                projectId={selectedProject._id}
                socket={socket}
              />
            )}
          </div>

          {showApplyCard && (
            <aside className="project-apply-card">
              <h3>Join this project</h3>
              {selectedProject.applicationStatus === "pending" ? (
                <p className="project-muted">Your application is waiting for the project lead.</p>
              ) : selectedProject.applicationStatus === "accepted" ? (
                <p className="project-muted">You’re already part of this team.</p>
              ) : (
                <form onSubmit={submitApplication}>
                  <label htmlFor="project-application-message">
                    Tell the project lead how you can help
                  </label>
                  <textarea
                    id="project-application-message"
                    maxLength={500}
                    rows={4}
                    value={applicationMessage}
                    onChange={(event) => setApplicationMessage(event.target.value)}
                    placeholder="Share your relevant skills or ideas."
                  />
                  <button
                    className="projects-primary-button"
                    type="submit"
                    disabled={working === "apply"}
                  >
                    {working === "apply"
                      ? "Sending..."
                      : selectedProject.applicationStatus === "declined"
                        ? "Apply again"
                        : "Apply to join"}
                  </button>
                </form>
              )}
            </aside>
          )}
        </div>
      ) : (
        <div className="projects-list">
          {visibleProjects.length === 0 ? (
            <div className="projects-empty-state">
              <h2>{filter === "mine" ? "Your project space is ready" : "No open projects yet"}</h2>
              <p>
                {filter === "mine"
                  ? "Start a project idea or apply to join one from Discover."
                  : "Be the first to share an idea and invite artists to collaborate."}
              </p>
              {filter === "mine" && (
                <button
                  className="projects-primary-button"
                  type="button"
                  onClick={() => setShowCreateForm(true)}
                >
                  Start a project
                </button>
              )}
            </div>
          ) : (
            <div className="project-card-grid">
              {visibleProjects.map((project) => (
                <article className="project-card" key={project._id}>
                  <div className="project-card-topline">
                    <span className={`project-status status-${project.status}`}>
                      {project.status.replace("-", " ")}
                    </span>
                    {project.deadline && <span>Due {formatDate(project.deadline)}</span>}
                  </div>
                  <h2>{project.title}</h2>
                  <p className="project-card-owner">
                    By {project.owner?.name || "Artist"}
                    {project.owner?.category && ` · ${project.owner.category}`}
                  </p>
                  <p className="project-card-description">{project.description}</p>
                  <div className="project-skill-list">
                    {project.requiredSkills.slice(0, 4).map((skill) => (
                      <span className="project-skill" key={skill}>{skill}</span>
                    ))}
                    {project.requiredSkills.length > 4 && (
                      <span className="project-skill">+{project.requiredSkills.length - 4}</span>
                    )}
                  </div>
                  <div className="project-card-footer">
                    <span>
                      {project.members.length + 1} team member(s)
                      {filter === "mine" && isProjectMember(project, currentUserId) &&
                        project.applicationCount > 0 &&
                        String(project.owner?._id) === String(currentUserId) &&
                        ` · ${project.applicationCount} application(s)`}
                    </span>
                    <button
                      className="projects-secondary-button"
                      type="button"
                      onClick={() => setSelectedProjectId(project._id)}
                    >
                      View project
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export default Projects;
