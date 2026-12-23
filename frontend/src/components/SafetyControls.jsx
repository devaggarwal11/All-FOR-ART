import { useCallback, useEffect, useState } from "react";
import "./SafetyControls.css";
import { safetyRequest } from "./safetyApi";

const reportReasons = [
  ["spam", "Spam or scams"],
  ["harassment", "Harassment or bullying"],
  ["inappropriate", "Inappropriate content"],
  ["copyright", "Copyright concern"],
  ["impersonation", "Impersonation"],
  ["other", "Something else"],
];

export function ReportButton({ targetType, targetId }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("spam");
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const submitReport = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const data = await safetyRequest("/reports", {
        method: "POST",
        body: { targetType, targetId, reason, details },
      });
      setNotice(data.message);
      setOpen(false);
      setDetails("");
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="afa-safety-control">
      <button
        className="afa-safety-text-button"
        type="button"
        onClick={() => {
          setOpen(true);
          setError("");
        }}
      >
        Report
      </button>
      {notice && <span className="afa-safety-notice" role="status">{notice}</span>}
      {open && (
        <div className="afa-safety-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !busy) setOpen(false);
        }}>
          <section
            className="afa-safety-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby={`afa-report-title-${targetType}-${targetId}`}
          >
            <button
              className="afa-safety-dialog-close"
              type="button"
              aria-label="Close report form"
              onClick={() => setOpen(false)}
              disabled={busy}
            >
              ×
            </button>
            <p className="afa-safety-kicker">COMMUNITY SAFETY</p>
            <h2 id={`afa-report-title-${targetType}-${targetId}`}>Report this {targetType}</h2>
            <p>Submitted reports are available to authorized moderators for review.</p>
            <form onSubmit={submitReport}>
              <label>
                What is the issue?
                <select value={reason} onChange={(event) => setReason(event.target.value)}>
                  {reportReasons.map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </label>
              <label>
                Additional details (optional)
                <textarea
                  value={details}
                  onChange={(event) => setDetails(event.target.value)}
                  maxLength={1000}
                  rows={4}
                  placeholder="Share context that can help us review this report."
                />
              </label>
              {error && <p className="afa-safety-error" role="alert">{error}</p>}
              <div className="afa-safety-dialog-actions">
                <button type="button" onClick={() => setOpen(false)} disabled={busy}>
                  Cancel
                </button>
                <button type="submit" disabled={busy}>
                  {busy ? "Sending…" : "Send report"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </span>
  );
}

export function BlockButton({ userId, onBlocked }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const blockUser = async () => {
    if (!window.confirm("Block this artist? Their profiles, posts, videos, follows, and direct messages will be hidden from each other. Existing project collaboration remains unchanged.")) {
      return;
    }
    setBusy(true);
    setError("");
    try {
      await safetyRequest(`/blocks/${userId}`, { method: "POST" });
      onBlocked?.(userId);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="afa-safety-control">
      <button
        className="afa-safety-text-button danger"
        type="button"
        onClick={blockUser}
        disabled={busy}
      >
        {busy ? "Blocking…" : "Block artist"}
      </button>
      {error && <span className="afa-safety-error" role="alert">{error}</span>}
    </span>
  );
}

export function BlockedAccounts() {
  const [open, setOpen] = useState(false);
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(false);
  const [workingId, setWorkingId] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return undefined;
    let active = true;
    safetyRequest("/blocks")
      .then((data) => {
        if (active) setUsers(data.blockedUsers || []);
      })
      .catch((requestError) => {
        if (active) setError(requestError.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open]);

  const unblock = async (userId) => {
    setWorkingId(userId);
    setError("");
    try {
      await safetyRequest(`/blocks/${userId}`, { method: "DELETE" });
      setUsers((current) => current.filter((user) => user._id !== userId));
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setWorkingId("");
    }
  };

  return (
    <section className="afa-blocked-accounts">
      <button
        type="button"
        className="afa-safety-manage-button"
        aria-expanded={open}
        onClick={() => {
          setError("");
          setLoading(!open);
          setOpen((current) => !current);
        }}
      >
        {open ? "Hide blocked accounts" : "Manage blocked accounts"}
      </button>
      {open && (
        <div className="afa-blocked-list">
          <h3>Blocked accounts</h3>
          {loading ? (
            <p>Loading blocked accounts…</p>
          ) : users.length === 0 && !error ? (
            <p>You have not blocked any artists.</p>
          ) : (
            users.map((user) => (
              <div className="afa-blocked-user" key={user._id}>
                <span>{user.name} · {user.category || "Artist"}</span>
                <button
                  type="button"
                  disabled={workingId === user._id}
                  onClick={() => unblock(user._id)}
                >
                  {workingId === user._id ? "Unblocking…" : "Unblock"}
                </button>
              </div>
            ))
          )}
          {error && <p className="afa-safety-error" role="alert">{error}</p>}
        </div>
      )}
    </section>
  );
}

export function ModerationCenter() {
  const [reports, setReports] = useState([]);
  const [notes, setNotes] = useState({});
  const [loading, setLoading] = useState(true);
  const [workingId, setWorkingId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadReports = useCallback(async () => {
    setError("");
    try {
      const data = await safetyRequest("/moderation/reports");
      setReports(data.reports || []);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    safetyRequest("/moderation/reports")
      .then((data) => {
        if (active) setReports(data.reports || []);
      })
      .catch((requestError) => {
        if (active) setError(requestError.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const review = async (reportId, status) => {
    setWorkingId(reportId);
    setError("");
    setNotice("");
    try {
      await safetyRequest(`/moderation/reports/${reportId}`, {
        method: "PATCH",
        body: { status, reviewNotes: notes[reportId] || "" },
      });
      setReports((current) => current.filter((report) => report._id !== reportId));
      setNotice(status === "actioned" ? "Report marked as actioned." : "Report dismissed.");
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setWorkingId("");
    }
  };

  return (
    <section className="dashboard-content afa-moderation-page">
      <div className="afa-moderation-heading">
        <div>
          <p className="afa-safety-kicker">COMMUNITY SAFETY</p>
          <h1>Moderation queue</h1>
          <p>Review reports and record the outcome for the moderation team.</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setLoading(true);
            loadReports();
          }}
          disabled={loading}
        >
          Refresh
        </button>
      </div>
      {notice && <p className="afa-safety-notice" role="status">{notice}</p>}
      {error && <p className="afa-safety-error" role="alert">{error}</p>}
      {loading ? (
        <p>Loading reports…</p>
      ) : reports.length === 0 ? (
        <div className="afa-moderation-empty">
          <strong>No pending reports</strong>
          <p>The queue is clear for now.</p>
        </div>
      ) : (
        <div className="afa-moderation-list">
          {reports.map((report) => (
            <article className="afa-moderation-report" key={report._id}>
              <div>
                <span className="afa-moderation-type">{report.targetType} · {report.reason}</span>
                <h2>{report.reportedUser?.name || "Unknown account"}</h2>
                <p>Reported by {report.reporter?.name || "Artist"} ({report.reporter?.email || "no email"})</p>
                <p>Target ID: <code>{report.targetId}</code></p>
                {report.details && <blockquote>{report.details}</blockquote>}
                <time>{new Date(report.createdAt).toLocaleString()}</time>
              </div>
              <label>
                Review notes (optional)
                <textarea
                  value={notes[report._id] || ""}
                  maxLength={1000}
                  onChange={(event) => setNotes((current) => ({
                    ...current,
                    [report._id]: event.target.value,
                  }))}
                />
              </label>
              <div className="afa-moderation-actions">
                <button
                  type="button"
                  disabled={workingId === report._id}
                  onClick={() => review(report._id, "dismissed")}
                >
                  Dismiss
                </button>
                <button
                  type="button"
                  disabled={workingId === report._id}
                  onClick={() => review(report._id, "actioned")}
                >
                  Mark actioned
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
