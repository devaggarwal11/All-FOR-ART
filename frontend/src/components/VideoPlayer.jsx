import { useEffect, useRef, useState } from "react";
import Hls from "hls.js";

function VideoPlayer({
  src,
  poster,
  autoPlay = false,
  muted = false,
  loop = false,
  controls = true,
  startAt = 0,
  onTimeUpdate,
  onPlay,
  onEnded,
  onError,
}) {
  const videoRef = useRef(null);
  const disposedRef = useRef(false);
  const onErrorRef = useRef(onError);
  const [error, setError] = useState("");

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !src) return undefined;
    let hls;
    disposedRef.current = false;
    setError("");

    const handleMediaError = () => {
      if (!disposedRef.current) {
        const message = "This video could not be played. Try again later.";
        setError(message);
        onErrorRef.current?.(message);
      }
    };
    const handleLoadedMetadata = () => {
      if (startAt > 0 && Number.isFinite(startAt)) {
        video.currentTime = Math.min(startAt, Math.max(0, video.duration - 1));
      }
    };

    if (Hls.isSupported() && src.includes(".m3u8")) {
      hls = new Hls({ enableWorker: true });
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data.fatal) handleMediaError();
      });
      hls.loadSource(src);
      hls.attachMedia(video);
    } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = src;
    } else {
      handleMediaError();
    }

    video.addEventListener("error", handleMediaError);
    video.addEventListener("loadedmetadata", handleLoadedMetadata, { once: true });

    return () => {
      disposedRef.current = true;
      video.removeEventListener("error", handleMediaError);
      video.removeEventListener("loadedmetadata", handleLoadedMetadata);
      hls?.destroy();
      video.removeAttribute("src");
      video.load();
    };
  }, [src, startAt]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = muted;
    if (autoPlay) {
      video.play().catch(() => {});
    } else {
      video.pause();
    }
  }, [autoPlay, muted, src]);

  return (
    <div className="afa-video-player">
      <video
        ref={videoRef}
        poster={poster || undefined}
        controls={controls}
        muted={muted}
        loop={loop}
        playsInline
        preload="metadata"
        onTimeUpdate={onTimeUpdate}
        onPlay={onPlay}
        onEnded={onEnded}
        onError={() => {
          if (!error) {
            const message = "This video could not be played. Try again later.";
            setError(message);
            onErrorRef.current?.(message);
          }
        }}
      />
      {error && <p className="afa-video-player-error" role="alert">{error}</p>}
    </div>
  );
}

export default VideoPlayer;
