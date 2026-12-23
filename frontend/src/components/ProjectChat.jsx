import { useCallback, useEffect, useRef, useState } from "react";
import "./ProjectChat.css";

const API_URL = "http://localhost:5000/api/projects";

async function fetchProjectMessages(projectId) {
  const response = await fetch(`${API_URL}/${projectId}/messages`, {
    headers: {
      Authorization: `Bearer ${localStorage.getItem("token")}`,
    },
  });
  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.message || "Unable to load project chat.");
  }

  return data.messages || [];
}

function mergeMessages(existing, incoming) {
  const messagesById = new Map();
  [...existing, ...incoming].forEach((message) => {
    messagesById.set(message._id, message);
  });

  return [...messagesById.values()].sort(
    (first, second) =>
      new Date(first.createdAt).getTime() - new Date(second.createdAt).getTime()
  );
}

function formatTime(value) {
  return new Date(value).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

function ProjectChat({ projectId, currentUserId, socket }) {
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [typingUser, setTypingUser] = useState(null);
  const messageEndRef = useRef(null);
  const typingTimer = useRef(null);

  const loadMessages = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const loadedMessages = await fetchProjectMessages(projectId);
      setMessages((existing) => mergeMessages(existing, loadedMessages));
    } catch (requestError) {
      setError(requestError.message || "Unable to load project chat.");
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    let active = true;

    fetchProjectMessages(projectId)
      .then((loadedMessages) => {
        if (active) setMessages((existing) => mergeMessages(existing, loadedMessages));
      })
      .catch((requestError) => {
        if (active) setError(requestError.message || "Unable to load project chat.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [projectId]);

  useEffect(() => {
    if (!socket) return undefined;

    const joinProject = () => socket.emit("join-project", projectId);
    const receiveMessage = (message) => {
      if (message.projectId !== projectId) return;
      setMessages((existing) => mergeMessages(existing, [message]));
    };
    const receiveTyping = (data) => {
      if (data.projectId !== projectId || data.userId === currentUserId) return;
      setTypingUser(data.isTyping ? data.userId : null);
    };

    if (socket.connected) joinProject();
    socket.on("connect", joinProject);
    socket.on("project-message", receiveMessage);
    socket.on("project-user-typing", receiveTyping);

    return () => {
      socket.off("connect", joinProject);
      socket.off("project-message", receiveMessage);
      socket.off("project-user-typing", receiveTyping);
      if (typingTimer.current) clearTimeout(typingTimer.current);
      if (socket.connected) {
        socket.emit("project-typing", { projectId, isTyping: false });
        socket.emit("leave-project", projectId);
      }
    };
  }, [currentUserId, projectId, socket]);

  useEffect(() => {
    messageEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const sendMessage = async (event) => {
    event.preventDefault();
    const messageText = text.trim();
    if (!messageText || sending) return;

    setSending(true);
    setError("");

    try {
      const response = await fetch(`${API_URL}/${projectId}/messages`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
        body: JSON.stringify({ text: messageText }),
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Unable to send your message.");
      }

      setMessages((existing) => mergeMessages(existing, [data.message]));
      setText((currentText) =>
        currentText.trim() === messageText ? "" : currentText
      );
      if (typingTimer.current) clearTimeout(typingTimer.current);
      if (socket?.connected) {
        socket.emit("project-typing", { projectId, isTyping: false });
      }
    } catch (requestError) {
      setError(requestError.message || "Unable to send your message.");
    } finally {
      setSending(false);
    }
  };

  const updateText = (event) => {
    const nextText = event.target.value;
    setText(nextText);

    if (!socket?.connected) return;
    socket.emit("project-typing", {
      projectId,
      isTyping: Boolean(nextText.trim()),
    });
    if (typingTimer.current) clearTimeout(typingTimer.current);
    if (nextText.trim()) {
      typingTimer.current = setTimeout(() => {
        socket.emit("project-typing", { projectId, isTyping: false });
      }, 1000);
    }
  };

  const handleKeyDown = (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  };

  return (
    <section className="project-panel project-chat-panel">
      <div className="project-panel-heading">
        <div>
          <h3>Project team chat</h3>
          <p>Private conversation for the project owner and accepted team members.</p>
        </div>
        <span className="project-chat-badge">TEAM ONLY</span>
      </div>

      {error && (
        <div className="project-chat-error" role="alert">
          <span>{error}</span>
          {!messages.length && (
            <button type="button" onClick={loadMessages} disabled={loading}>
              Try again
            </button>
          )}
        </div>
      )}

      <div
        className="project-chat-history"
        role="log"
        aria-label="Project team messages"
        aria-live="polite"
        aria-relevant="additions"
      >
        {loading && messages.length === 0 ? (
          <p className="project-chat-placeholder">Loading team chat...</p>
        ) : messages.length === 0 ? (
          <p className="project-chat-placeholder">
            No messages yet. Start the conversation with your team.
          </p>
        ) : (
          messages.map((message) => {
            const isOwnMessage =
              String(message.sender?._id || message.sender) === String(currentUserId);

            return (
              <article
                className={`project-chat-message ${isOwnMessage ? "own-message" : ""}`}
                key={message._id}
              >
                <div className="project-chat-message-meta">
                  <strong>
                    {isOwnMessage ? "You" : message.sender?.name || "Team member"}
                  </strong>
                  <time dateTime={message.createdAt}>{formatTime(message.createdAt)}</time>
                </div>
                <p>{message.text}</p>
              </article>
            );
          })
        )}
        <div ref={messageEndRef} />
      </div>

      {typingUser && <p className="project-chat-typing">A team member is typing...</p>}

      <form className="project-chat-form" onSubmit={sendMessage}>
        <textarea
          aria-label="Write a team message"
          maxLength={2000}
          rows={2}
          value={text}
          onChange={updateText}
          onKeyDown={handleKeyDown}
          placeholder="Write a message to your project team..."
        />
        <div className="project-chat-form-footer">
          <span>Enter to send · Shift + Enter for a new line</span>
          <button
            className="projects-primary-button"
            type="submit"
            disabled={!text.trim() || sending}
          >
            {sending ? "Sending..." : "Send message"}
          </button>
        </div>
      </form>
    </section>
  );
}

export default ProjectChat;
