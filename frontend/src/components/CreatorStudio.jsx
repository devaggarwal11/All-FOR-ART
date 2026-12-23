import { useCallback, useEffect, useRef, useState } from "react";
import { videoRequest } from "./videoApi";
import VideoPlayer from "./VideoPlayer";
import "./VideoPlatform.css";

const EMPTY_FORM = {
  type: "reel",
  title: "",
  description: "",
  category: "Music",
  hashtags: "",
  visibility: "public",
  allowComments: true,
  allowRemix: false,
};

function uploadToMux(uploadUrl, file, onProgress) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", uploadUrl);
    request.setRequestHeader("Content-Type", file.type);
    request.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    });
    request.addEventListener("load", () => {
      if (request.status >= 200 && request.status < 300) {
        resolve();
      } else {
        reject(new Error("Mux rejected the upload. Check the video format and retry."));
      }
    });
    request.addEventListener("error", () => reject(new Error("Network error while uploading. Please retry.")));
    request.addEventListener("abort", () => reject(new Error("The video upload was cancelled.")));
    request.send(file);
  });
}

function statusLabel(status) {
  if (status === "ready") return "Ready";
  if (status === "errored") return "Upload failed";
  if (status === "processing") return "Processing";
  return "Uploading";
}

function statusGuidance(video) {
  const destination = video.type === "reel" ? "AFA Reels" : "AFA Videos";
  if (video.status === "uploading") {
    return "Waiting for Mux to confirm the upload. It is not in the feed yet.";
  }
  if (video.status === "processing") {
    return `Mux is processing it. Public uploads appear in ${destination} once ready.`;
  }
  if (video.status === "errored") {
    return "Choose the original video file again to retry the upload.";
  }
  if (video.visibility === "public") {
    return `Published in ${destination}.`;
  }
  return `Ready, but ${video.visibility}; it will not appear in public feeds.`;
}

function CreatorStudio({ onOpenFeed }) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const previewUrlRef = useRef("");
  const fileInputRef = useRef(null);
  const [videos, setVideos] = useState([]);
  const [progress, setProgress] = useState(0);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [configuration, setConfiguration] = useState(null);
  const [configurationError, setConfigurationError] = useState("");
  const [previewVideoId, setPreviewVideoId] = useState("");

  const loadVideos = useCallback(() => videoRequest("/mine"), []);

  const refreshVideos = useCallback(async () => {
    try {
      const data = await loadVideos();
      setVideos(data.videos || []);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }, [loadVideos]);

  useEffect(() => {
    let active = true;
    loadVideos()
      .then((data) => {
        if (active) setVideos(data.videos || []);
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
  }, [loadVideos]);

  useEffect(() => {
    let active = true;
    videoRequest("/configuration")
    .then((data) => {
      if (active) {
        setConfiguration(data);
        setConfigurationError("");
      }
    })
    .catch((requestError) => {
      if (active) setConfigurationError(requestError.message);
    });
    return () => {
    active = false;
    };
  }, []);

  useEffect(() => {
    if (!videos.some((video) => ["uploading", "processing"].includes(video.status))) {
      return undefined;
    }
    const interval = setInterval(refreshVideos, 10000);
    return () => clearInterval(interval);
  }, [refreshVideos, videos]);

  useEffect(() => () => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
  }, []);

  const updateSelectedFile = (nextFile) => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = nextFile ? URL.createObjectURL(nextFile) : "";
    setPreviewUrl(previewUrlRef.current);
    setFile(nextFile);
    if (!nextFile && fileInputRef.current) fileInputRef.current.value = "";
  };

  const updateForm = (event) => {
    const { name, value, checked, type } = event.target;
    setForm((current) => ({ ...current, [name]: type === "checkbox" ? checked : value }));
  };

  const uploadVideo = async (event, retryId = "") => {
    event?.preventDefault();
    if (!file || uploading) return;
    if (!file.type.startsWith("video/")) {
      setError("Choose a supported video file.");
      return;
    }
    setError("");
    setNotice("");
    setUploading(true);
    setProgress(0);
    const existingVideo = retryId ? videos.find((video) => video._id === retryId) : null;
    const uploadType = existingVideo?.type || form.type;
    const uploadVisibility = existingVideo?.visibility || form.visibility;
    let videoId = retryId;
    try {
      const data = retryId
        ? await videoRequest(`/${retryId}/retry-upload`, { method: "POST" })
        : await videoRequest("/uploads", {
            method: "POST",
            body: {
              ...form,
              hashtags: form.hashtags.split(",").map((tag) => tag.trim()).filter(Boolean),
            },
          });
      videoId = data.video._id;
      setVideos((current) => [
        data.video,
        ...current.filter((video) => video._id !== data.video._id),
      ]);
      await uploadToMux(data.uploadUrl, file, setProgress);
      const destination = uploadType === "reel" ? "AFA Reels" : "AFA Videos";
      const visibilityMessage = uploadVisibility === "public"
        ? ` It will appear in ${destination} after Mux marks it ready.`
        : ` It will not appear in public feeds because it is ${uploadVisibility}.`;
      setNotice(`Upload sent to Mux. Track its status in Recent uploads.${visibilityMessage}`);
      setForm(EMPTY_FORM);
      updateSelectedFile(null);
      await refreshVideos();
    } catch (requestError) {
      let message = requestError.message || "Unable to upload this video.";
      if (videoId) {
        try {
          await videoRequest(`/${videoId}/upload-failed`, {
            method: "POST",
            body: { message },
          });
        } catch (statusError) {
          message += ` Upload status could not be updated: ${statusError.message}`;
        }
      }
      setError(message);
      await refreshVideos();
    } finally {
      setUploading(false);
    }
  };

  const retryUpload = (videoId) => {
    if (!file) {
      setError("Choose the video file again before retrying.");
      return;
    }
    uploadVideo(null, videoId);
  };

  const deleteVideo = async (videoId) => {
    if (!window.confirm("Delete this video? This cannot be undone.")) return;
    setError("");
    try {
      await videoRequest(`/${videoId}`, { method: "DELETE" });
      setVideos((current) => current.filter((video) => video._id !== videoId));
      setNotice("Video deleted.");
    } catch (requestError) {
      setError(requestError.message);
    }
  };

  return (
    <section className="afa-video-page afa-studio-page">
      <div className="afa-video-page-heading">
        <div>
          <p className="afa-video-kicker">ALL FOR ART · CREATOR STUDIO</p>
          <h1>Publish a video</h1>
          <p>
            Upload and manage your videos here. Public Reels appear in AFA Reels and
            public long videos in AFA Videos after Mux finishes processing them.
          </p>
        </div>
      </div>

      {configurationError && (
        <div className="afa-video-setup-warning" role="alert">
          <strong>Could not check video publishing setup.</strong>
          <p>{configurationError}</p>
        </div>
      )}
      {configuration && !configuration.ready && (
        <div className="afa-video-setup-warning" role="status">
          <strong>Finish video publishing setup</strong>
          <p>
            Add the missing Mux settings to <code>backend/.env</code>, then restart the
            backend. For local uploads, <code>MUX_UPLOAD_CORS_ORIGIN</code> must exactly
            match <code>{window.location.origin}</code>.
          </p>
          {!configuration.originMatches && (
            <p>The configured upload origin is missing or does not match this browser address.</p>
          )}
          {configuration.missing.length > 0 && (
            <ul>
              {configuration.missing.map((key) => <li key={key}><code>{key}</code></li>)}
            </ul>
          )}
          {!configuration.processingReady && (
            <p>Mux processing callbacks are not ready, so uploads cannot become playable.</p>
          )}
          {!configuration.playbackReady && (
            <p>Signed playback is not ready, so published videos cannot be viewed securely.</p>
          )}
        </div>
      )}

      <form className="afa-studio-form" onSubmit={uploadVideo}>
        <div className="afa-studio-type-switch" role="group" aria-label="Video format">
          <button
            type="button"
            className={form.type === "reel" ? "selected" : ""}
            onClick={() => setForm((current) => ({ ...current, type: "reel" }))}
          >
            Short reel
          </button>
          <button
            type="button"
            className={form.type === "video" ? "selected" : ""}
            onClick={() => setForm((current) => ({ ...current, type: "video" }))}
          >
            Long video
          </button>
        </div>

        <label>
          Title
          <input
            name="title"
            value={form.title}
            onChange={updateForm}
            maxLength={150}
            required
            placeholder={form.type === "reel" ? "Name this reel" : "Give your video a clear title"}
          />
        </label>
        <label>
          Description
          <textarea
            name="description"
            value={form.description}
            onChange={updateForm}
            maxLength={5000}
            rows={4}
            placeholder="Tell viewers what you created"
          />
        </label>
        <div className="afa-studio-fields">
          <label>
            Category
            <select name="category" value={form.category} onChange={updateForm}>
              {["Music", "Visual Arts", "Photography", "Dance", "Film", "Writing", "Other"].map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
          </label>
          <label>
            Hashtags
            <input
              name="hashtags"
              value={form.hashtags}
              onChange={updateForm}
              maxLength={300}
              placeholder="music, studio, practice"
            />
          </label>
          <label>
            Privacy
            <select name="visibility" value={form.visibility} onChange={updateForm}>
              <option value="public">Public</option>
              <option value="unlisted">Unlisted</option>
              <option value="private">Private</option>
            </select>
          </label>
        </div>
        <div className="afa-studio-permissions">
          <label><input type="checkbox" name="allowComments" checked={form.allowComments} onChange={updateForm} /> Allow comments</label>
          <label><input type="checkbox" name="allowRemix" checked={form.allowRemix} onChange={updateForm} /> Allow remix requests</label>
        </div>
        <label className="afa-studio-file">
          Select video
          <input
            ref={fileInputRef}
            type="file"
            accept="video/mp4,video/webm,video/ogg,video/quicktime,video/x-m4v"
            onChange={(event) => {
              updateSelectedFile(event.target.files?.[0] || null);
              setError("");
            }}
            disabled={uploading}
          />
        </label>
        {file && <p className="afa-video-muted">{file.name} · {(file.size / (1024 * 1024)).toFixed(1)} MB</p>}
        {previewUrl && <video className="afa-studio-preview" src={previewUrl} controls playsInline />}
        {uploading && (
          <div className="afa-upload-progress" role="status" aria-live="polite">
            <div><span>Uploading to Mux</span><strong>{progress}%</strong></div>
            <progress value={progress} max="100" />
          </div>
        )}
        {error && <p className="afa-video-error" role="alert">{error}</p>}
        {notice && <p className="afa-video-success" role="status">{notice}</p>}
        <button
          className="afa-video-primary-button"
          type="submit"
          disabled={uploading || !file || !form.title.trim() || configuration?.ready !== true}
        >
          {uploading
            ? "Uploading…"
            : configuration?.ready === true
              ? "Upload and publish"
              : "Complete Mux setup to publish"}
        </button>
      </form>

      <section className="afa-studio-library">
        <div className="afa-video-section-heading">
          <div>
            <p className="afa-video-kicker">YOUR LIBRARY</p>
            <h2>Recent uploads</h2>
            <p className="afa-studio-library-help">
              Creator Studio tracks processing, privacy, and playback. If an upload stays
              at Uploading, check that Mux can reach your backend's public HTTPS
              <code>/api/webhooks/mux</code> endpoint and delivers
              <code>video.upload.asset_created</code>. Mux cannot reach localhost.
            </p>
          </div>
          <button type="button" onClick={refreshVideos}>Refresh status</button>
        </div>
        {loading ? (
          <p className="afa-video-muted">Loading uploads…</p>
        ) : videos.length === 0 ? (
          <p className="afa-video-muted">Your uploads will appear here.</p>
        ) : (
          <div className="afa-studio-upload-list">
            {videos.map((video) => (
              <article className="afa-studio-upload-item" key={video._id}>
                <div>
                  <strong>{video.title}</strong>
                  <span>
                    {video.type === "reel" ? "Reel" : "Video"} · {statusLabel(video.status)} · {video.visibility}
                  </span>
                  <small>{statusGuidance(video)}</small>
                  {video.errorMessage && <small>{video.errorMessage}</small>}
                </div>
                <div className="afa-studio-upload-actions">
                  {video.status === "ready" && video.playbackUrl && (
                    <button
                      type="button"
                      onClick={() => setPreviewVideoId((current) => current === video._id ? "" : video._id)}
                    >
                      {previewVideoId === video._id ? "Close preview" : "Preview"}
                    </button>
                  )}
                  {video.status === "ready" && video.visibility === "public" && (
                    <button
                      type="button"
                      onClick={() => onOpenFeed?.(video.type)}
                    >
                      {video.type === "reel" ? "Open AFA Reels" : "Open AFA Videos"}
                    </button>
                  )}
                  {video.status === "errored" && (
                    <button type="button" onClick={() => retryUpload(video._id)} disabled={uploading}>
                      Retry upload
                    </button>
                  )}
                  <button type="button" className="afa-video-danger-button" onClick={() => deleteVideo(video._id)}>
                    Delete
                  </button>
                </div>
                {previewVideoId === video._id && video.status === "ready" && video.playbackUrl && (
                  <div className={`afa-studio-library-preview ${video.type === "reel" ? "reel" : ""}`}>
                    <VideoPlayer src={video.playbackUrl} poster={video.thumbnailUrl} />
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </section>
    </section>
  );
}

export default CreatorStudio;
