function PostComposer({
  id,
  profile,
  postText,
  setPostText,
  postMedia,
  onSelectMedia,
  onRemoveMedia,
  onSubmit,
  posting,
  error,
}) {
  return (
    <form id={id} className="post-composer" onSubmit={onSubmit}>
      <div className="post-composer-avatar">
        {profile.profilePic ? (
          <img src={profile.profilePic} alt="" />
        ) : (
          (profile.name || "A").charAt(0).toUpperCase()
        )}
      </div>

      <div className="post-composer-body">
        <textarea
          placeholder="Share your creativity with the community..."
          value={postText}
          maxLength={2000}
          onChange={(event) => setPostText(event.target.value)}
          aria-label="Write a post"
        />

        {postMedia && (
          <div className="post-composer-preview">
            {postMedia.mimeType.startsWith("video/") ? (
              <video src={postMedia.data} controls />
            ) : (
              <img src={postMedia.data} alt="Selected post attachment" />
            )}
            <button type="button" onClick={onRemoveMedia}>
              Remove media
            </button>
          </div>
        )}

        {error && <p className="post-composer-error" role="alert">{error}</p>}

        <div className="post-composer-footer">
          <label className="post-media-picker">
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif,image/avif,video/mp4,video/webm,video/ogg"
              onChange={onSelectMedia}
              disabled={posting}
            />
            <span aria-hidden="true">＋</span>
            Add photo or video
          </label>
          <span className="post-character-count">{postText.length}/2000</span>
          <button
            type="submit"
            className="post-submit-button"
            disabled={posting || (!postText.trim() && !postMedia)}
          >
            {posting ? "Sharing..." : "Share post"}
          </button>
        </div>
      </div>
    </form>
  );
}

export default PostComposer;
