import { useEffect, useRef, useState } from "react";
import { ReportButton } from "./SafetyControls";

function PostAttachment({ post, isVideo }) {
  const containerRef = useRef(null);
  const mediaUrlRef = useRef("");
  const [mediaUrl, setMediaUrl] = useState("");
  const [mediaError, setMediaError] = useState("");

  useEffect(() => {
    const controller = new AbortController();

    const loadMedia = async () => {
      try {
        const response = await fetch(`http://localhost:5000${post.media.url}`, {
          headers: {
            Authorization: `Bearer ${localStorage.getItem("token")}`,
          },
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("Unable to load this media.");

        const mediaBlob = await response.blob();
        if (controller.signal.aborted) return;
        mediaUrlRef.current = URL.createObjectURL(mediaBlob);
        setMediaUrl(mediaUrlRef.current);
      } catch (error) {
        if (!controller.signal.aborted) {
          setMediaError(error.message || "Unable to load this media.");
        }
      }
    };

    const element = containerRef.current;
    const observer = element && "IntersectionObserver" in window
      ? new IntersectionObserver((entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            observer.disconnect();
            loadMedia();
          }
        }, { rootMargin: "200px" })
      : null;
    if (observer) {
      observer.observe(element);
    } else {
      loadMedia();
    }

    return () => {
      controller.abort();
      observer?.disconnect();
      if (mediaUrlRef.current) {
        URL.revokeObjectURL(mediaUrlRef.current);
        mediaUrlRef.current = "";
      }
    };
  }, [post.media.url]);

  return (
    <div className="post-attachment" ref={containerRef}>
      {mediaUrl ? (
        isVideo ? (
          <video src={mediaUrl} controls preload="metadata" playsInline />
        ) : (
          <img src={mediaUrl} alt={`${post.author?.name || "Artist"}'s post`} />
        )
      ) : (
        <p className="post-media-status">
          {mediaError || "Loading media..."}
        </p>
      )}
    </div>
  );
}

function PostCard({
  post,
  isOwnPost,
  deleting,
  onLike,
  onDelete,
  onMessage,
  onConnect,
  onViewProfile,
}) {
  const author = post.author || {};
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentsLoaded, setCommentsLoaded] = useState(false);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [comments, setComments] = useState([]);
  const [commentsCountOverride, setCommentsCountOverride] = useState(null);
  const commentsCount = Math.max(
    post.commentsCount || 0,
    commentsCountOverride || 0
  );
  const [commentText, setCommentText] = useState("");
  const [commentError, setCommentError] = useState("");
  const [submittingComment, setSubmittingComment] = useState(false);
  const createdAt = post.createdAt
    ? new Date(post.createdAt).toLocaleString([], {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "";
  const isVideo = post.media?.mimeType?.startsWith("video/");

  useEffect(() => {
    if (!commentsOpen || commentsLoaded) return undefined;

    const controller = new AbortController();
    const loadComments = async () => {
      setCommentsLoading(true);
      setCommentError("");
      try {
        const response = await fetch(
          `http://localhost:5000/api/posts/${post._id}/comments`,
          {
            headers: {
              Authorization: `Bearer ${localStorage.getItem("token")}`,
            },
            signal: controller.signal,
          }
        );
        const data = await response.json();
        if (!response.ok) throw new Error(data.message || "Unable to load comments.");
        if (!controller.signal.aborted) {
          setComments(data.comments || []);
          setCommentsCountOverride(data.commentsCount || 0);
          setCommentsLoaded(true);
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          setCommentError(error.message || "Unable to load comments.");
        }
      } finally {
        if (!controller.signal.aborted) setCommentsLoading(false);
      }
    };

    loadComments();
    return () => controller.abort();
  }, [commentsOpen, commentsLoaded, post._id]);

  const submitComment = async (event) => {
    event.preventDefault();
    const text = commentText.trim();
    if (!text || submittingComment) return;

    setSubmittingComment(true);
    setCommentError("");
    try {
      const response = await fetch(
        `http://localhost:5000/api/posts/${post._id}/comments`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${localStorage.getItem("token")}`,
          },
          body: JSON.stringify({ text }),
        }
      );
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Unable to add comment.");
      setComments((current) => [...current, data.comment]);
      setCommentsCountOverride(data.commentsCount);
      setCommentsLoaded(true);
      setCommentText("");
    } catch (error) {
      setCommentError(error.message || "Unable to add comment.");
    } finally {
      setSubmittingComment(false);
    }
  };

  return (
    <article className="post-card">
      <div className="post-user">
        <div className="user-avatar post-author-avatar">
          {author.profilePic ? (
            <img src={author.profilePic} alt="" />
          ) : (
            (author.name || "A").charAt(0).toUpperCase()
          )}
        </div>
        <div className="post-author-copy">
          {onViewProfile ? (
            <button
              type="button"
              className="post-author-profile-link"
              onClick={() => onViewProfile(author)}
            >
              {author.name || "Artist"}
            </button>
          ) : (
            <h3>{author.name || "Artist"}</h3>
          )}
          <p>{author.category || "Creative artist"}{createdAt ? ` · ${createdAt}` : ""}</p>
        </div>
        {isOwnPost && (
          <button
            type="button"
            className="post-delete-button"
            onClick={() => onDelete(post._id)}
            disabled={deleting}
          >
            {deleting ? "Deleting..." : "Delete"}
          </button>
        )}
        {!isOwnPost && <ReportButton targetType="post" targetId={post._id} />}
      </div>

      {post.text && <p className="post-description">{post.text}</p>}

      {post.media?.url && <PostAttachment post={post} isVideo={isVideo} />}

      <div className="post-actions">
        <button
          type="button"
          className={post.likedByMe ? "liked" : ""}
          onClick={() => onLike(post._id)}
          aria-pressed={post.likedByMe}
        >
          {post.likedByMe ? "♥" : "♡"} {post.likesCount || 0} Likes
        </button>
        <button
          type="button"
          className="post-comments-toggle"
          aria-expanded={commentsOpen}
          onClick={() => setCommentsOpen((open) => !open)}
        >
          ◌ Comments {commentsCount}
        </button>
        {!isOwnPost && (
          <>
            <button type="button" onClick={() => onMessage(author)}>
              ✉ Message
            </button>
            {onConnect && (
              <button type="button" onClick={onConnect}>
                + Connect
              </button>
            )}
          </>
        )}
      </div>

      {commentsOpen && (
        <section className="post-comments" aria-label="Post comments">
          {commentsLoading ? (
            <p className="post-comments-status">Loading comments...</p>
          ) : comments.length === 0 && !commentError ? (
            <p className="post-comments-status">No comments yet. Start the conversation.</p>
          ) : (
            <div className="post-comment-list">
              {comments.map((comment) => {
                const commentAuthor = comment.author || {};
                const commentDate = comment.createdAt
                  ? new Date(comment.createdAt).toLocaleString([], {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })
                  : "";
                return (
                  <article className="post-comment" key={comment._id}>
                    <div className="post-comment-avatar">
                      {commentAuthor.profilePic ? (
                        <img src={commentAuthor.profilePic} alt="" />
                      ) : (
                        (commentAuthor.name || "A").charAt(0).toUpperCase()
                      )}
                    </div>
                    <div className="post-comment-content">
                      <div className="post-comment-heading">
                        {onViewProfile && commentAuthor._id ? (
                          <button
                            type="button"
                            className="post-author-profile-link"
                            onClick={() => onViewProfile(commentAuthor)}
                          >
                            {commentAuthor.name || "Artist"}
                          </button>
                        ) : (
                          <strong>{commentAuthor.name || "Artist"}</strong>
                        )}
                        {commentDate && <time>{commentDate}</time>}
                      </div>
                      <p>{comment.text}</p>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {commentError && <p className="post-feed-error" role="alert">{commentError}</p>}

          <form className="post-comment-form" onSubmit={submitComment}>
            <label className="sr-only" htmlFor={`post-comment-${post._id}`}>
              Write a comment
            </label>
            <input
              id={`post-comment-${post._id}`}
              value={commentText}
              onChange={(event) => setCommentText(event.target.value)}
              maxLength={1000}
              placeholder="Write a comment..."
            />
            <button type="submit" disabled={submittingComment || !commentText.trim()}>
              {submittingComment ? "Posting..." : "Comment"}
            </button>
          </form>
        </section>
      )}
    </article>
  );
}

export default PostCard;
