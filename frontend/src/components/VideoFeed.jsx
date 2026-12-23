import { useCallback, useEffect, useRef, useState } from "react";
import VideoPlayer from "./VideoPlayer";
import { ReportButton } from "./SafetyControls";
import { videoRequest } from "./videoApi";
import "./VideoPlatform.css";

const CATEGORY_OPTIONS = [
  "All categories",
  "Music",
  "Visual Arts",
  "Photography",
  "Dance",
  "Film",
  "Writing",
  "Other",
];

const shuffleVideos = (videos) => {
  const shuffled = [...videos];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
  }
  return shuffled;
};

function VideoComments({ videoId, allowed, onCountChange }) {
  const [comments, setComments] = useState([]);
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    videoRequest(`/${videoId}/comments`, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setComments(data.comments || []);
      })
      .catch((requestError) => {
        if (!controller.signal.aborted) setError(requestError.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [videoId]);

  const submitComment = async (event) => {
    event.preventDefault();
    const cleanText = text.trim();
    if (!cleanText || sending) return;
    setSending(true);
    setError("");
    try {
      const data = await videoRequest(`/${videoId}/comments`, {
        method: "POST",
        body: { text: cleanText },
      });
      setComments((current) => [...current, data.comment]);
      setText("");
      onCountChange?.(data.commentsCount);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="afa-video-comments" aria-label="Video comments">
      {loading ? (
        <p className="afa-video-muted">Loading comments…</p>
      ) : comments.length === 0 && !error ? (
        <p className="afa-video-muted">No comments yet. Start the conversation.</p>
      ) : (
        <div className="afa-video-comment-list">
          {comments.map((comment) => (
            <article className="afa-video-comment" key={comment._id}>
              <strong>{comment.author?.name || "Artist"}</strong>
              <p>{comment.text}</p>
              <time>{new Date(comment.createdAt).toLocaleString([], {
                dateStyle: "medium",
                timeStyle: "short",
              })}</time>
            </article>
          ))}
        </div>
      )}
      {error && <p className="afa-video-error" role="alert">{error}</p>}
      {allowed ? (
        <form className="afa-video-comment-form" onSubmit={submitComment}>
          <label className="sr-only" htmlFor={`video-comment-${videoId}`}>Write a comment</label>
          <input
            id={`video-comment-${videoId}`}
            value={text}
            onChange={(event) => setText(event.target.value)}
            maxLength={1000}
            placeholder="Write a comment…"
          />
          <button type="submit" disabled={!text.trim() || sending}>
            {sending ? "Posting…" : "Comment"}
          </button>
        </form>
      ) : (
        <p className="afa-video-muted">Comments are disabled for this video.</p>
      )}
    </section>
  );
}

function ReelCard({ video, onViewCreator, onUpdate }) {
  const cardRef = useRef(null);
  const lastProgressRef = useRef(0);
  const viewRecordedRef = useRef(false);
  const [active, setActive] = useState(false);
  const [muted, setMuted] = useState(true);
  const [liked, setLiked] = useState(video.likedByMe);
  const [saved, setSaved] = useState(video.savedByMe);
  const [following] = useState(video.isFollowingCreator);
  const [viewsCount, setViewsCount] = useState(video.viewsCount || 0);
  const [requested, setRequested] = useState(video.followRequestSent);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentCount, setCommentCount] = useState(video.commentsCount);
  const [actionError, setActionError] = useState("");

  const recordProgress = useCallback((positionSeconds, countView = false) => {
    videoRequest(`/${video._id}/progress`, {
      method: "POST",
      body: { positionSeconds },
    })
      .then((data) => {
        if (typeof data.viewsCount === "number") {
          setViewsCount(data.viewsCount);
          onUpdate(video._id, { viewsCount: data.viewsCount });
        }
      })
      .catch((requestError) => {
        if (countView) viewRecordedRef.current = false;
        setActionError(requestError.message);
      });
  }, [onUpdate, video._id]);

  useEffect(() => {
    const element = cardRef.current;
    if (!element || !("IntersectionObserver" in window)) return undefined;
    const observer = new IntersectionObserver(
      ([entry]) => setActive(entry.isIntersecting && entry.intersectionRatio >= 0.65),
      { threshold: [0, 0.65, 1] }
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!active || viewRecordedRef.current) return;
    viewRecordedRef.current = true;
    recordProgress(0, true);
  }, [active, recordProgress, video._id]);

  const updateLike = async () => {
    setActionError("");
    try {
      const data = await videoRequest(`/${video._id}/like`, { method: "PUT" });
      setLiked(data.likedByMe);
      onUpdate(video._id, { likedByMe: data.likedByMe, likesCount: data.likesCount });
    } catch (error) {
      setActionError(error.message);
    }
  };

  const updateSave = async () => {
    setActionError("");
    try {
      const data = await videoRequest(`/${video._id}/save`, { method: "PUT" });
      setSaved(data.savedByMe);
      onUpdate(video._id, { savedByMe: data.savedByMe });
    } catch (error) {
      setActionError(error.message);
    }
  };

  const requestFollow = async () => {
    setActionError("");
    try {
      await fetch(`http://localhost:5000/api/profile/follow-requests/${video.creator?._id}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
      }).then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.message || "Unable to send follow request.");
      });
      setRequested(true);
    } catch (error) {
      setActionError(error.message);
    }
  };

  const shareVideo = async () => {
    const url = `${window.location.origin}/?video=${video._id}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: video.title, url });
      } else {
        await navigator.clipboard.writeText(url);
        setActionError("Video link copied.");
      }
    } catch (error) {
      if (error.name !== "AbortError") setActionError("Unable to share this video.");
    }
  };

  const saveProgress = (event) => {
    const currentTime = event.currentTarget.currentTime;
    if (currentTime - lastProgressRef.current < 15) return;
    lastProgressRef.current = currentTime;
    recordProgress(currentTime);
  };

  const creatorName = video.creator?.name || "Artist";
  const hashtags = (video.hashtags || []).map((tag) => `#${tag}`).join(" ");

  return (
    <article className="afa-reel-card" ref={cardRef}>
      <VideoPlayer
        src={video.playbackUrl}
        poster={video.thumbnailUrl}
        autoPlay={active}
        muted={muted}
        loop
        controls={false}
        onTimeUpdate={saveProgress}
      />
      <div className="afa-reel-scrim" />
      <div className="afa-reel-copy">
        <button
          type="button"
          className="afa-video-creator"
          onClick={() => onViewCreator(video.creator)}
        >
          <span className="afa-video-avatar">
            {video.creator?.profilePic
              ? <img src={video.creator.profilePic} alt="" />
              : creatorName.charAt(0).toUpperCase()}
          </span>
          <span>{creatorName}</span>
        </button>
        {!following && !requested && (
          <button className="afa-reel-follow" type="button" onClick={requestFollow}>Follow</button>
        )}
        {requested && <span className="afa-reel-requested">Requested</span>}
        <h2>{video.title}</h2>
        <p className="afa-reel-stats">
          {viewsCount.toLocaleString()} views <span aria-hidden="true">·</span>{" "}
          {(video.likesCount || 0).toLocaleString()} likes
        </p>
        {video.description && <p>{video.description}</p>}
        {hashtags && <p className="afa-video-hashtags">{hashtags}</p>}
      </div>
      <div className="afa-reel-actions" aria-label="Reel actions">
        <button type="button" onClick={updateLike} aria-pressed={liked}>
          <span>{liked ? "♥" : "♡"}</span><small>{video.likesCount || 0}</small>
        </button>
        <button
          type="button"
          onClick={() => setCommentsOpen((open) => !open)}
          aria-expanded={commentsOpen}
        >
          <span>◌</span><small>{commentCount || 0}</small>
        </button>
        <button type="button" onClick={shareVideo}><span>↗</span><small>Share</small></button>
        <button type="button" onClick={updateSave} aria-pressed={saved}>
          <span>{saved ? "◆" : "◇"}</span><small>{saved ? "Saved" : "Save"}</small>
        </button>
        {String(video.creator?._id) !== String(localStorage.getItem("userId")) && (
          <ReportButton targetType="video" targetId={video._id} />
        )}
      </div>
      <button
        className="afa-reel-mute"
        type="button"
        onClick={() => setMuted((value) => !value)}
        aria-label={muted ? "Unmute reel" : "Mute reel"}
      >
        {muted ? "Muted" : "Sound on"}
      </button>
      {commentsOpen && (
        <div className="afa-reel-comments">
          <VideoComments
            videoId={video._id}
            allowed={video.allowComments}
            onCountChange={(count) => {
              setCommentCount(count);
              onUpdate(video._id, { commentsCount: count });
            }}
          />
        </div>
      )}
      {actionError && <p className="afa-video-action-message" role="status">{actionError}</p>}
    </article>
  );
}

function VideoWatchPage({ videoId, onBack, onOpenVideo, onViewCreator }) {
  const [video, setVideo] = useState(null);
  const [related, setRelated] = useState([]);
  const [playlists, setPlaylists] = useState([]);
  const [playlistId, setPlaylistId] = useState("");
  const [newPlaylistTitle, setNewPlaylistTitle] = useState("");
  const [showNewPlaylist, setShowNewPlaylist] = useState(false);
  const [loadedVideoId, setLoadedVideoId] = useState("");
  const [error, setError] = useState("");
  const [actionMessage, setActionMessage] = useState("");
  const [liked, setLiked] = useState(false);
  const [saved, setSaved] = useState(false);
  const [commentsCount, setCommentsCount] = useState(0);
  const lastProgressRef = useRef(0);
  const viewRecordedRef = useRef(false);
  const loading = loadedVideoId !== videoId;

  useEffect(() => {
    lastProgressRef.current = 0;
    viewRecordedRef.current = false;
  }, [videoId]);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      videoRequest(`/${videoId}`, { signal: controller.signal }),
      videoRequest("/playlists", { signal: controller.signal }),
    ])
      .then(([videoData, playlistData]) => {
        if (controller.signal.aborted) return;
        const loadedVideo = videoData.video;
        setVideo(loadedVideo);
        setLiked(loadedVideo.likedByMe);
        setSaved(loadedVideo.savedByMe);
        setCommentsCount(loadedVideo.commentsCount);
        setPlaylists(playlistData.playlists || []);
        return videoRequest(
          `/?type=video&category=${encodeURIComponent(loadedVideo.category || "")}&exclude=${loadedVideo._id}&limit=6`,
          { signal: controller.signal }
        );
      })
      .then((relatedData) => {
        if (!controller.signal.aborted && relatedData) setRelated(relatedData.videos || []);
      })
      .catch((requestError) => {
        if (!controller.signal.aborted) setError(requestError.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadedVideoId(videoId);
      });
    return () => controller.abort();
  }, [videoId]);

  const saveProgress = (event) => {
    const currentTime = event.currentTarget.currentTime;
    if (currentTime - lastProgressRef.current < 15) return;
    lastProgressRef.current = currentTime;
    videoRequest(`/${videoId}/progress`, {
      method: "POST",
      body: { positionSeconds: currentTime },
    }).catch((requestError) => setError(requestError.message));
  };

  const recordPlaybackStart = (event) => {
    if (viewRecordedRef.current) return;
    viewRecordedRef.current = true;
    videoRequest(`/${videoId}/progress`, {
    method: "POST",
    body: { positionSeconds: event.currentTarget.currentTime || 0 },
    }).catch((requestError) => {
    viewRecordedRef.current = false;
    setError(requestError.message);
    });
  };

  const toggleLike = async () => {
    try {
      const data = await videoRequest(`/${videoId}/like`, { method: "PUT" });
      setLiked(data.likedByMe);
      setVideo((current) => ({ ...current, likesCount: data.likesCount }));
    } catch (requestError) {
      setError(requestError.message);
    }
  };

  const toggleSave = async () => {
    try {
      const data = await videoRequest(`/${videoId}/save`, { method: "PUT" });
      setSaved(data.savedByMe);
    } catch (requestError) {
      setError(requestError.message);
    }
  };

  const addToPlaylist = async (event) => {
    event.preventDefault();
    if (!playlistId) return;
    try {
      const data = await videoRequest(
        `/playlists/${playlistId}/videos/${videoId}`,
        { method: "PUT" }
      );
      setActionMessage(data.message);
    } catch (requestError) {
      setError(requestError.message);
    }
  };

  const createPlaylist = async (event) => {
    event.preventDefault();
    const title = newPlaylistTitle.trim();
    if (!title) return;
    try {
      const data = await videoRequest("/playlists", {
        method: "POST",
        body: { title },
      });
      setPlaylists((current) => [data.playlist, ...current]);
      setPlaylistId(data.playlist._id);
      setNewPlaylistTitle("");
      setShowNewPlaylist(false);
      setActionMessage("Playlist created.");
    } catch (requestError) {
      setError(requestError.message);
    }
  };

  if (loading) return <p className="afa-video-state">Loading video…</p>;
  if (error && !video) {
    return (
      <div className="afa-video-state">
        <p className="afa-video-error" role="alert">{error}</p>
        <button type="button" onClick={onBack}>Back to videos</button>
      </div>
    );
  }
  if (!video) return null;

  return (
    <section className="afa-watch-layout">
      <div className="afa-watch-main">
        <button className="afa-video-back" type="button" onClick={onBack}>← All videos</button>
        {video.status !== "ready" ? (
          <p className="afa-video-state">This video is still processing.</p>
        ) : (
          <VideoPlayer
            src={video.playbackUrl}
            poster={video.thumbnailUrl}
            startAt={video.progressSeconds}
            controls
            onPlay={recordPlaybackStart}
            onTimeUpdate={saveProgress}
            onEnded={(event) => {
              videoRequest(`/${videoId}/progress`, {
                method: "POST",
                body: { positionSeconds: event.currentTarget.duration || 0 },
              }).catch((requestError) => setError(requestError.message));
            }}
          />
        )}
        <h1>{video.title}</h1>
        <div className="afa-watch-creator-row">
          <button
            type="button"
            className="afa-video-creator"
            onClick={() => onViewCreator(video.creator)}
          >
            <span className="afa-video-avatar">
              {video.creator?.profilePic
                ? <img src={video.creator.profilePic} alt="" />
                : (video.creator?.name || "A").charAt(0).toUpperCase()}
            </span>
            <span>{video.creator?.name || "Artist"}</span>
          </button>
          <span>{video.viewsCount || 0} views</span>
          <span>{new Date(video.createdAt).toLocaleDateString()}</span>
        </div>
        <div className="afa-watch-actions">
          <button type="button" onClick={toggleLike} aria-pressed={liked}>
            {liked ? "♥" : "♡"} {video.likesCount || 0}
          </button>
          <button type="button" onClick={toggleSave}>{saved ? "Saved" : "Save"}</button>
          <form onSubmit={addToPlaylist}>
            <label className="sr-only" htmlFor={`playlist-${videoId}`}>Add to playlist</label>
            <select
              id={`playlist-${videoId}`}
              value={playlistId}
              onChange={(event) => setPlaylistId(event.target.value)}
            >
              <option value="">Add to playlist…</option>
              {playlists.filter((playlist) => playlist.owner?._id === localStorage.getItem("userId") ||
                playlist.owner === localStorage.getItem("userId"))
                .map((playlist) => (
                  <option value={playlist._id} key={playlist._id}>{playlist.title}</option>
                ))}
            </select>
            <button type="submit" disabled={!playlistId}>Add</button>
          </form>
          <button type="button" onClick={() => setShowNewPlaylist((visible) => !visible)}>
            New playlist
          </button>
          {String(video.creator?._id) !== String(localStorage.getItem("userId")) && (
            <ReportButton targetType="video" targetId={video._id} />
          )}
        </div>
        {showNewPlaylist && (
          <form className="afa-new-playlist-form" onSubmit={createPlaylist}>
            <label htmlFor={`new-playlist-${videoId}`}>Playlist name</label>
            <input
              id={`new-playlist-${videoId}`}
              maxLength={100}
              value={newPlaylistTitle}
              onChange={(event) => setNewPlaylistTitle(event.target.value)}
            />
            <button type="submit" disabled={!newPlaylistTitle.trim()}>Create</button>
          </form>
        )}
        {actionMessage && <p className="afa-video-muted" role="status">{actionMessage}</p>}
        {error && <p className="afa-video-error" role="alert">{error}</p>}
        {video.description && <p className="afa-watch-description">{video.description}</p>}
        <section className="afa-watch-comments">
          <h2>Comments <span>{commentsCount}</span></h2>
          <VideoComments
            videoId={videoId}
            allowed={video.allowComments}
            onCountChange={setCommentsCount}
          />
        </section>
      </div>
      <aside className="afa-related-videos">
        <h2>Related videos</h2>
        {related.length === 0 ? (
          <p className="afa-video-muted">More videos will appear here as creators publish.</p>
        ) : related.map((item) => (
          <button
            type="button"
            className="afa-related-video"
            key={item._id}
            onClick={() => onOpenVideo(item._id)}
          >
            <span className="afa-video-thumbnail">
              {item.thumbnailUrl
                ? <img src={item.thumbnailUrl} alt="" />
                : <span aria-hidden="true">▶</span>}
            </span>
            <span><strong>{item.title}</strong><small>{item.creator?.name || "Artist"}</small></span>
          </button>
        ))}
      </aside>
    </section>
  );
}

function VideoFeed({ type, onViewCreator, onOpenStudio }) {
  const [videos, setVideos] = useState([]);
  const [searchText, setSearchText] = useState("");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [libraryMode, setLibraryMode] = useState("feed");
  const [libraryVideos, setLibraryVideos] = useState([]);
  const [libraryError, setLibraryError] = useState("");
  const [loadedLibraryRequest, setLoadedLibraryRequest] = useState("");
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [feedError, setFeedError] = useState(null);
  const [loadedFeedRequest, setLoadedFeedRequest] = useState("");
  const [selectedVideoId, setSelectedVideoId] = useState(() =>
    type === "video" ? new URLSearchParams(window.location.search).get("video") || "" : ""
  );
  const [reloadId, setReloadId] = useState(0);
  const sentinelRef = useRef(null);
  const loadingRef = useRef(false);
  const cursorRef = useRef(null);
  const generationRef = useRef(0);
  const videosRef = useRef([]);
  const feedRequestKey = `${type}:${category}:${query}:${reloadId}`;
  const loading = loadedFeedRequest !== feedRequestKey;
  const error = feedError?.key === feedRequestKey ? feedError.message : "";

  const selectVideo = useCallback((videoId) => {
    setSelectedVideoId(videoId);
    const url = new URL(window.location.href);
    if (videoId) url.searchParams.set("video", videoId);
    else url.searchParams.delete("video");
    window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
  }, []);

  useEffect(() => {
    const timeout = setTimeout(() => setQuery(searchText.trim()), 300);
    return () => clearTimeout(timeout);
  }, [searchText]);

  useEffect(() => {
    if (type !== "video" || libraryMode === "feed") return undefined;
    const controller = new AbortController();
    const requestKey = `${libraryMode}:${reloadId}`;
    videoRequest(libraryMode === "saved" ? "/saved" : "/history", {
      signal: controller.signal,
    })
      .then((data) => {
        if (!controller.signal.aborted) {
          setLibraryVideos(data.videos || []);
          setLibraryError("");
        }
      })
      .catch((requestError) => {
        if (!controller.signal.aborted) {
          setLibraryError(`${requestKey}|${requestError.message}`);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadedLibraryRequest(requestKey);
      });
    return () => controller.abort();
  }, [libraryMode, reloadId, type]);

  const loadPage = useCallback(async (reset = false) => {
    if (loadingRef.current && !reset) return;
    if (!reset && !cursorRef.current) return;
    if (reset) {
      cursorRef.current = null;
      videosRef.current = [];
      setVideos([]);
      setHasMore(true);
    }
    const generation = reset ? generationRef.current + 1 : generationRef.current;
    if (reset) generationRef.current = generation;
    loadingRef.current = true;
    if (!reset) setLoadingMore(true);
    const pageCursor = reset ? "" : cursorRef.current;
    const params = new URLSearchParams({ type, limit: "12" });
    if (pageCursor) params.set("cursor", pageCursor);
    if (query) params.set("q", query);
    if (category) params.set("category", category);

    try {
      const data = await videoRequest(`/?${params.toString()}`);
      if (generation !== generationRef.current) return;
      const page = data.videos || [];
      const orderedPage = type === "reel" ? shuffleVideos(page) : page;
      const nextVideos = reset
        ? orderedPage
        : [...videosRef.current, ...orderedPage.filter(
            (item) => !videosRef.current.some((existing) => existing._id === item._id)
          )];
      videosRef.current = nextVideos;
      setVideos(nextVideos);
      cursorRef.current = data.nextCursor || null;
      setHasMore(Boolean(data.nextCursor));
      setFeedError(null);
    } catch (requestError) {
      if (generation === generationRef.current) {
        setFeedError({ key: feedRequestKey, message: requestError.message });
      }
    } finally {
      if (generation === generationRef.current) {
        loadingRef.current = false;
        setLoadedFeedRequest(feedRequestKey);
        setLoadingMore(false);
      }
    }
  }, [category, feedRequestKey, query, type]);

  useEffect(() => {
    loadPage(true);
  }, [loadPage]);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (
      !sentinel ||
      !hasMore ||
      selectedVideoId ||
      libraryMode !== "feed" ||
      !("IntersectionObserver" in window)
    ) {
      return undefined;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && !loadingRef.current) loadPage(false);
      },
      { rootMargin: "700px" }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, libraryMode, loadPage, selectedVideoId]);

  const updateVideo = (id, patch) => {
    setVideos((current) => {
      const updated = current.map((video) => video._id === id ? { ...video, ...patch } : video);
      videosRef.current = updated;
      return updated;
    });
  };
  const displayedVideos = libraryMode === "feed" ? videos : libraryVideos;
  const libraryRequestKey = `${libraryMode}:${reloadId}`;
  const collectionLoading = libraryMode === "feed"
    ? loading
    : loadedLibraryRequest !== libraryRequestKey;
  const collectionError = libraryMode === "feed"
    ? error
    : libraryError.startsWith(`${libraryRequestKey}|`)
      ? libraryError.slice(libraryRequestKey.length + 1)
      : "";

  if (selectedVideoId && type === "video") {
    return (
      <VideoWatchPage
        key={selectedVideoId}
        videoId={selectedVideoId}
        onBack={() => selectVideo("")}
        onOpenVideo={selectVideo}
        onViewCreator={onViewCreator}
      />
    );
  }

  return (
    <section className={`afa-video-page ${type === "reel" ? "afa-reels-page" : "afa-videos-page"}`}>
      <div className="afa-video-page-heading">
        <div>
          <p className="afa-video-kicker">ALL FOR ART · VIDEO</p>
          <h1>{type === "reel" ? "AFA Reels" : "AFA Videos"}</h1>
          <p>{type === "reel"
            ? "Artist Reels are shuffled when you open this section. The visible Reel plays while you’re here."
            : "Watch and discover creative work from the community."}</p>
        </div>
        <div className="afa-video-page-actions">
          {type === "reel" && (
            <button
              type="button"
              className="afa-video-secondary-button"
              onClick={() => setReloadId((value) => value + 1)}
            >
              Shuffle Reels
            </button>
          )}
          <button type="button" className="afa-video-primary-button" onClick={onOpenStudio}>
            Upload video
          </button>
        </div>
      </div>

      {type === "video" && (
        <>
        <div className="afa-video-filters afa-video-library-tabs" role="group" aria-label="Video library">
          <button type="button" aria-pressed={libraryMode === "feed"} onClick={() => setLibraryMode("feed")}>
            Discover
          </button>
          <button type="button" aria-pressed={libraryMode === "saved"} onClick={() => setLibraryMode("saved")}>
            Saved videos
          </button>
          <button type="button" aria-pressed={libraryMode === "history"} onClick={() => setLibraryMode("history")}>
            Watch history
          </button>
        </div>
        {libraryMode === "feed" && <div className="afa-video-filters">
          <label>
            <span className="sr-only">Search videos</span>
            <input
              type="search"
              value={searchText}
              onChange={(event) => setSearchText(event.target.value)}
              placeholder="Search videos, creators, or hashtags"
            />
          </label>
          <label>
            <span className="sr-only">Filter by category</span>
            <select value={category} onChange={(event) => setCategory(
              event.target.value === "All categories" ? "" : event.target.value
            )}>
              {CATEGORY_OPTIONS.map((item) => (
                <option key={item} value={item === "All categories" ? "" : item}>{item}</option>
              ))}
            </select>
          </label>
          <button type="button" onClick={() => setReloadId((value) => value + 1)}>Refresh</button>
        </div>}
        </>
      )}

      {collectionError && (
        <div className="afa-video-error-box" role="alert">
          <span>{collectionError}</span>
          <button type="button" onClick={() => setReloadId((value) => value + 1)}>Try again</button>
        </div>
      )}
      {collectionLoading ? (
        <p className="afa-video-state">Loading {type === "reel" ? "reels" : "videos"}…</p>
      ) : displayedVideos.length === 0 && !collectionError ? (
        <div className="afa-video-empty">
          <strong>{libraryMode === "saved"
            ? "No saved videos yet."
            : libraryMode === "history"
              ? "Your watch history is empty."
              : type === "reel"
                ? "No public artist reels yet."
              : `No ${type === "reel" ? "reels" : "videos"} yet.`}</strong>
          <p>{libraryMode === "feed" && type === "reel"
            ? "Reels appear after an artist uploads one and Mux finishes processing it. Configure Mux in backend/.env, then publish from Creator Studio."
            : libraryMode === "feed"
              ? "Upload a creative video to start the community feed."
            : "Videos you save or watch will appear here."}</p>
          <button type="button" className="afa-video-primary-button" onClick={onOpenStudio}>
            Open Creator Studio
          </button>
        </div>
      ) : type === "reel" ? (
        <div className="afa-reels-feed">
          {displayedVideos.map((video) => (
            <ReelCard
              key={video._id}
              video={video}
              onViewCreator={onViewCreator}
              onUpdate={updateVideo}
            />
          ))}
        </div>
      ) : (
        <div className="afa-video-grid">
          {displayedVideos.map((video) => (
            <button
              type="button"
              className="afa-video-tile"
              key={video._id}
              onClick={() => selectVideo(video._id)}
            >
              <span className="afa-video-thumbnail">
                {video.thumbnailUrl
                  ? <img src={video.thumbnailUrl} alt="" />
                  : <span aria-hidden="true">▶</span>}
                <span className="afa-video-duration">
                  {video.duration ? `${Math.floor(video.duration / 60)}:${String(Math.floor(video.duration % 60)).padStart(2, "0")}` : ""}
                </span>
              </span>
              <span className="afa-video-tile-copy">
                <strong>{video.title}</strong>
                <span>{video.creator?.name || "Artist"} · {video.viewsCount || 0} views</span>
                {video.progressSeconds > 0 && (
                  <span>Resume at {Math.floor(video.progressSeconds / 60)}:{String(Math.floor(video.progressSeconds % 60)).padStart(2, "0")}</span>
                )}
                <span>{video.category}{video.hashtags?.length ? ` · ${video.hashtags.map((tag) => `#${tag}`).join(" ")}` : ""}</span>
              </span>
            </button>
          ))}
        </div>
      )}
      {libraryMode === "feed" && (
        <>
          <div ref={sentinelRef} className="afa-video-feed-sentinel" aria-hidden="true" />
          {loadingMore && <p className="afa-video-state">Loading more…</p>}
          {!hasMore && videos.length > 0 && <p className="afa-video-muted afa-video-end">You’re all caught up.</p>}
        </>
      )}
    </section>
  );
}

export default VideoFeed;
