import { useState, useEffect, useRef } from "react";
import { io } from "socket.io-client";
import Projects from "./components/Projects";
import PostComposer from "./components/PostComposer";
import PostCard from "./components/PostCard";
import VideoFeed from "./components/VideoFeed";
import CreatorStudio from "./components/CreatorStudio";
import {
  BlockButton,
  BlockedAccounts,
  ModerationCenter,
  ReportButton,
} from "./components/SafetyControls";
import { safetyRequest } from "./components/safetyApi";
import "./App.css";

const MAX_POST_MEDIA_BYTES = 8 * 1024 * 1024;
const SUPPORTED_POST_MEDIA = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
  "video/mp4",
  "video/webm",
  "video/ogg",
]);
const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || "";
const APPLE_CLIENT_ID = import.meta.env.VITE_APPLE_CLIENT_ID || "";
const APPLE_REDIRECT_URI = import.meta.env.VITE_APPLE_REDIRECT_URI || "";
let googleIdentityScriptPromise;
let appleIdentityScriptPromise;

const loadGoogleIdentity = () => {
  if (window.google?.accounts?.id) return Promise.resolve();
  if (googleIdentityScriptPromise) return googleIdentityScriptPromise;

  googleIdentityScriptPromise = new Promise((resolve, reject) => {
    let script = document.querySelector('script[data-auth-provider="google"]');
    const handleLoad = () => resolve();
    const handleError = () => reject(new Error("Google sign-in could not be loaded."));

    if (!script) {
      script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.defer = true;
      script.dataset.authProvider = "google";
    }

    script.addEventListener("load", handleLoad, { once: true });
    script.addEventListener("error", handleError, { once: true });
    if (!script.isConnected) document.head.appendChild(script);
  }).catch((error) => {
    googleIdentityScriptPromise = null;
    throw error;
  });
  return googleIdentityScriptPromise;
};

const loadAppleIdentity = () => {
  if (window.AppleID?.auth) return Promise.resolve();
  if (appleIdentityScriptPromise) return appleIdentityScriptPromise;

  appleIdentityScriptPromise = new Promise((resolve, reject) => {
    let script = document.querySelector('script[data-auth-provider="apple"]');
    const handleLoad = () => resolve();
    const handleError = () => reject(new Error("Apple sign-in could not be loaded."));

    if (!script) {
      script = document.createElement("script");
      script.src = "https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/en_US/appleid.auth.js";
      script.async = true;
      script.dataset.authProvider = "apple";
    }

    script.addEventListener("load", handleLoad, { once: true });
    script.addEventListener("error", handleError, { once: true });
    if (!script.isConnected) document.head.appendChild(script);
  }).catch((error) => {
    appleIdentityScriptPromise = null;
    throw error;
  });
  return appleIdentityScriptPromise;
};

function GoogleSignInButton({ mode, onCredential, onUnavailable, disabled }) {
  const mountRef = useRef(null);
  const credentialHandlerRef = useRef(onCredential);
  const unavailableHandlerRef = useRef(onUnavailable);
  const effectGenerationRef = useRef(0);

  useEffect(() => {
    credentialHandlerRef.current = onCredential;
    unavailableHandlerRef.current = onUnavailable;
  }, [onCredential, onUnavailable]);

  useEffect(() => {
    if (!GOOGLE_CLIENT_ID) return undefined;
    const generation = ++effectGenerationRef.current;

    loadGoogleIdentity()
      .then(() => {
        if (
          generation !== effectGenerationRef.current ||
          !mountRef.current ||
          !window.google?.accounts?.id
        ) return;
        mountRef.current.replaceChildren();
        window.google.accounts.id.initialize({
          client_id: GOOGLE_CLIENT_ID,
          auto_select: false,
          callback: (response) => {
            if (response.credential) {
              credentialHandlerRef.current(response.credential);
            } else {
              unavailableHandlerRef.current("Google did not return a sign-in credential.");
            }
          },
        });
        window.google.accounts.id.renderButton(mountRef.current, {
          theme: "outline",
          size: "large",
          shape: "rectangular",
          text: mode === "signup" ? "signup_with" : "signin_with",
          logo_alignment: "left",
          width: Math.min(Math.floor(mountRef.current.clientWidth || 350), 400),
        });
      })
      .catch((error) => {
        if (generation === effectGenerationRef.current) {
          unavailableHandlerRef.current(error.message);
        }
      });

    return () => {
      if (generation === effectGenerationRef.current) {
        effectGenerationRef.current += 1;
      }
    };
  }, [mode]);

  if (!GOOGLE_CLIENT_ID) {
    return (
      <button
        className="google-btn provider-config-button"
        type="button"
        disabled={disabled}
        onClick={() => onUnavailable("Google sign-in needs VITE_GOOGLE_CLIENT_ID configured in the frontend.")}
      >
        <span className="google-mark" aria-hidden="true">G</span>
        Continue with Google
      </button>
    );
  }

  return (
    <div
      className="google-signin-widget"
      ref={mountRef}
      aria-label="Continue with Google"
      aria-disabled={disabled}
    />
  );
}

const notificationDescription = (notification) => {
  switch (notification.type) {
    case "follow_request":
      if (notification.status === "accepted") return "followed you after you accepted the request.";
      if (notification.status === "declined") return "sent you a follow request that was declined.";
      return "sent you a follow request.";
    case "follow_request_accepted":
      return "accepted your follow request.";
    case "follow_request_declined":
      return "declined your follow request.";
    case "followed":
      return "started following you.";
    case "post_liked":
      return "liked your post.";
    case "post_commented":
      return "commented on your post.";
    case "new_post":
      return "shared a new post.";
    case "new_reel":
      return "shared a new reel.";
    case "new_video":
      return "published a new video.";
    case "video_liked":
      return "liked your video.";
    case "video_commented":
      return "commented on your video.";
    case "new_project":
      return "shared a new collaboration idea.";
    case "project_application":
      return `applied to join ${notification.details || "your project"}.`;
    case "project_application_accepted":
      return `accepted you for ${notification.details || "a project"}.`;
    case "project_application_declined":
      return `declined your application for ${notification.details || "a project"}.`;
    case "project_status":
      return `updated the status of ${notification.details || "a project"}.`;
    case "project_task":
      return `updated a task in ${notification.details || "your project"}.`;
    case "project_message":
      return `sent a message in ${notification.details || "your project chat"}.`;
    case "message_received":
      return "sent you a message.";
    default:
      return "has an update for you.";
  }
};

function NotificationPostPreview({ notification }) {
  const media = notification.postPreview?.media;
  const mediaUrlRef = useRef("");
  const [mediaUrl, setMediaUrl] = useState("");
  const [mediaError, setMediaError] = useState(false);
  const isVideo = media?.mimeType?.startsWith("video/");

  useEffect(() => {
    if (!media?.url || isVideo) return undefined;

    const controller = new AbortController();
    const loadMedia = async () => {
      try {
        const response = await fetch(`http://localhost:5000${media.url}`, {
          headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("Unable to load preview.");
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        mediaUrlRef.current = URL.createObjectURL(blob);
        setMediaUrl(mediaUrlRef.current);
      } catch {
        if (!controller.signal.aborted) setMediaError(true);
      }
    };

    loadMedia();
    return () => {
      controller.abort();
      if (mediaUrlRef.current) {
        URL.revokeObjectURL(mediaUrlRef.current);
        mediaUrlRef.current = "";
      }
    };
  }, [isVideo, media?.url]);

  const previewText = notification.postPreview?.text?.trim();
  const mediaLabel = media ? (isVideo ? "Video post" : "Photo post") : "Text post";

  return (
    <div className="notification-post-preview">
      {media && mediaUrl && !isVideo ? (
        <img src={mediaUrl} alt="" />
      ) : (
        <div className="notification-post-placeholder" aria-hidden="true">
          {media ? (isVideo ? "VIDEO" : (mediaError ? "PHOTO" : "…")) : "POST"}
        </div>
      )}
      <div className="notification-post-copy">
        <span>{notification.type === "post_commented" ? "COMMENTED POST" : "LIKED POST"}</span>
        <p>{previewText || mediaLabel}</p>
        {notification.type === "post_commented" && notification.details && (
          <blockquote>{notification.details}</blockquote>
        )}
      </div>
    </div>
  );
}

function App() {
  const [mode, setMode] = useState("signup");
  const [showPassword, setShowPassword] = useState(false);
  const [loggedIn, setLoggedIn] = useState(false);
  const [authFeedback, setAuthFeedback] = useState(null);
  const [authBusy, setAuthBusy] = useState("");

  const [activeTab, setActiveTab] = useState(() =>
    new URLSearchParams(window.location.search).has("video") ? "AFA Videos" : "Home"
  );
  const [postText, setPostText] = useState("");
  const [postMedia, setPostMedia] = useState(null);
  const [postError, setPostError] = useState("");
  const [posting, setPosting] = useState(false);
  const [postMutationVersion, setPostMutationVersion] = useState(0);
  const [postsLoading, setPostsLoading] = useState(true);
  const [postsError, setPostsError] = useState("");
  const [profilePosts, setProfilePosts] = useState([]);
  const [profilePostCount, setProfilePostCount] = useState(0);
  const [profilePostsLoading, setProfilePostsLoading] = useState(true);
  const [profilePostsError, setProfilePostsError] = useState("");
  const [deletingPostId, setDeletingPostId] = useState("");
  const [chatText, setChatText] = useState("");
  const [chatSearch, setChatSearch] = useState("");
  const [aiQuestion, setAiQuestion] = useState("");
  const [aiLoading, setAiLoading] = useState(false);

 const [artists, setArtists] = useState([]);
const [loadingArtists, setLoadingArtists] = useState(false);
const [artistError, setArtistError] = useState("");
 const [artistSearch, setArtistSearch] = useState("");
 const [artistCategory, setArtistCategory] = useState("");
 const [canModerate, setCanModerate] = useState(false);
const [followFeedback, setFollowFeedback] = useState(null);
const [notifications, setNotifications] = useState([]);
const [unreadNotificationCount, setUnreadNotificationCount] = useState(0);
const [notificationsError, setNotificationsError] = useState("");
const [notificationActionId, setNotificationActionId] = useState("");
  const [form, setForm] = useState({
    

    name: "",
    email: "",
    password: "",
    category: "",
  });

 const [profile, setProfile] = useState({
  name: "",
  category: "",
  skills: "",
  bio: "",
  profilePic: "",
});
 const [profileDraft, setProfileDraft] = useState({
   name: "",
   category: "",
   skills: "",
   bio: "",
   profilePic: "",
 });
 const [isEditingProfile, setIsEditingProfile] = useState(false);
 const [savingProfile, setSavingProfile] = useState(false);
 const [profileFeedback, setProfileFeedback] = useState(null);
 const [followersCount, setFollowersCount] = useState(0);
const [followingCount, setFollowingCount] = useState(0);
 const [viewedArtistId, setViewedArtistId] = useState("");
 const [viewedArtist, setViewedArtist] = useState(null);
 const [viewedArtistPosts, setViewedArtistPosts] = useState([]);
 const [viewedArtistPostCount, setViewedArtistPostCount] = useState(0);
 const [viewedArtistLoading, setViewedArtistLoading] = useState(false);
 const [viewedArtistError, setViewedArtistError] = useState("");
 const [profileReturnTab, setProfileReturnTab] = useState("Home");
 const [followersList, setFollowersList] = useState([]);
const [followingList, setFollowingList] = useState([]);
const [showFollowList, setShowFollowList] = useState("");
const [showNotifications, setShowNotifications] = useState(false);
const [showMobileMenu, setShowMobileMenu] = useState(false);
const notificationMenuRef = useRef(null);
const notificationIdsRef = useRef(new Set());
const unreadNotificationIdsRef = useRef(new Set());
const profilePostsSectionRef = useRef(null);


 const [posts, setPosts] = useState([]);

 

  const [messages, setMessages] = useState([]);
  const [selectedChat, setSelectedChat] = useState("");
  const [selectedArtistId, setSelectedArtistId] = useState(null);
  const [currentConversationId, setCurrentConversationId] = useState(null);
const [onlineUsers, setOnlineUsers] = useState([]);
const [chatSocket, setChatSocket] = useState(null);
const [typingUser, setTypingUser] = useState(null);
const [chatLoading, setChatLoading] = useState(false);
const [sendingMessage, setSendingMessage] = useState(false);
const [chatError, setChatError] = useState("");
const chatRequestId = useRef(0);
const typingTimer = useRef(null);
const socketRef = useRef(null);
const chatMessagesEndRef = useRef(null);

  const [aiMessages, setAiMessages] = useState([
    {
      sender: "ai",
      text: "Hello! I'm your AI Art Assistant. Ask me anything about music, painting, photography, dance or any creative skill. ✨",
    },
  ]);

  useEffect(() => {
  const fetchArtists = async () => {
   if (!loggedIn || activeTab !== "Artist Recommendations") return;

    try {
      setLoadingArtists(true);
      setArtistError("");

      const token = localStorage.getItem("token");

      const response = await fetch(
        "http://localhost:5000/api/profile/discover",
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );
console.log("REQUEST STATUS:", response.status);
console.log("REQUEST URL:", response.url);
console.log("REQUEST CONTENT TYPE:", response.headers.get("content-type"));
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Failed to fetch artists");
      }

      setArtists(data.artists || []);

      console.log("ARTISTS LOADED:", data.artists);
    } catch (error) {
      console.log("DISCOVER ERROR:", error);
      setArtistError(error.message);
    } finally {
      setLoadingArtists(false);
    }
  };

  fetchArtists();
}, [loggedIn, activeTab]);

useEffect(() => {
  let active = true;
  if (!loggedIn) {
    return () => {
      active = false;
    };
  }
  safetyRequest("/moderation-access")
    .then((data) => {
      if (active) setCanModerate(data.isModerator === true);
    })
    .catch((error) => {
      console.error("Moderation access check failed:", error.message);
      if (active) setCanModerate(false);
    });
  return () => {
    active = false;
  };
}, [loggedIn]);

useEffect(() => {
  if (!showNotifications) return undefined;

  const closeOnOutsideClick = (event) => {
    if (!notificationMenuRef.current?.contains(event.target)) {
      setShowNotifications(false);
    }
  };
  const closeOnEscape = (event) => {
    if (event.key === "Escape") setShowNotifications(false);
  };

  document.addEventListener("mousedown", closeOnOutsideClick);
  document.addEventListener("keydown", closeOnEscape);
  return () => {
    document.removeEventListener("mousedown", closeOnOutsideClick);
    document.removeEventListener("keydown", closeOnEscape);
  };
}, [showNotifications]);

useEffect(() => {
  if (!showMobileMenu) return undefined;
  const closeOnEscape = (event) => {
    if (event.key === "Escape") setShowMobileMenu(false);
  };
  document.addEventListener("keydown", closeOnEscape);
  return () => document.removeEventListener("keydown", closeOnEscape);
}, [showMobileMenu]);

useEffect(() => {
  if (!loggedIn || !["Messages", "My Profile"].includes(activeTab)) return undefined;

  let active = true;
  const fetchNetwork = async () => {
    try {
      const response = await fetch("http://localhost:5000/api/profile/network", {
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Unable to load your network.");
      if (!active) return;
      setFollowersList(data.followers || []);
      setFollowingList(data.following || []);
      setFollowersCount(data.followersCount || 0);
      setFollowingCount(data.followingCount || 0);
    } catch (error) {
      if (active) setFollowFeedback({ type: "error", message: error.message });
    }
  };

  fetchNetwork();
  return () => {
    active = false;
  };
}, [loggedIn, activeTab]);

useEffect(() => {
  if (!loggedIn) return undefined;

  let active = true;
  const fetchNotifications = async () => {
    try {
      const response = await fetch("http://localhost:5000/api/notifications", {
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Unable to load notifications.");
      if (active) {
        const serverNotifications = data.notifications || [];
        const serverIds = new Set(serverNotifications.map((item) => item._id));
        setNotifications((current) => {
          const liveNotifications = current.filter((item) => !serverIds.has(item._id));
          const merged = [...liveNotifications, ...serverNotifications].slice(0, 50);
          notificationIdsRef.current = new Set(merged.map((item) => item._id));
          return merged;
        });
        const liveUnreadIds = [...unreadNotificationIdsRef.current]
          .filter((id) => !serverIds.has(id));
        const serverUnreadIds = serverNotifications
          .filter((item) => !item.readAt)
          .map((item) => item._id);
        unreadNotificationIdsRef.current = new Set([
          ...liveUnreadIds,
          ...serverUnreadIds,
        ]);
        setUnreadNotificationCount(
          Math.max(data.unreadCount || 0, unreadNotificationIdsRef.current.size)
        );
      }
    } catch (error) {
      if (active) setNotificationsError(error.message || "Unable to load notifications.");
    }
  };

  fetchNotifications();
  return () => {
    active = false;
  };
}, [loggedIn, showNotifications]);

const fetchFollowing = async () => {
  try {
    const response = await fetch(
      `http://localhost:5000/api/profile/following/${localStorage.getItem("userId")}`,
      { headers: { Authorization: `Bearer ${localStorage.getItem("token")}` } }
    );
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || "Unable to load following.");
    setFollowingList(data.following || []);
    setShowFollowList("Following");
  } catch (error) {
    setFollowFeedback({ type: "error", message: error.message });
  }
};

const fetchFollowers = async () => {
  try {
    const response = await fetch(
      `http://localhost:5000/api/profile/followers/${localStorage.getItem("userId")}`,
      { headers: { Authorization: `Bearer ${localStorage.getItem("token")}` } }
    );
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || "Unable to load followers.");
    setFollowersList(data.followers || []);
    setShowFollowList("Followers");
  } catch (error) {
    setFollowFeedback({ type: "error", message: error.message });
  }
};

useEffect(() => {
  if (!loggedIn || activeTab !== "Home") return undefined;

  let active = true;
  const fetchPosts = async () => {
    setPostsLoading(true);
    setPostsError("");
    try {
      const response = await fetch("http://localhost:5000/api/posts", {
        headers: {
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Unable to load community posts.");
      if (active) setPosts(data.posts || []);
    } catch (error) {
      if (active) setPostsError(error.message || "Unable to load community posts.");
    } finally {
      if (active) setPostsLoading(false);
    }
  };

  fetchPosts();
  return () => {
    active = false;
  };
}, [loggedIn, activeTab, postMutationVersion]);

useEffect(() => {
  if (!loggedIn || activeTab !== "My Profile") return undefined;

  let active = true;
  const fetchMyPosts = async () => {
    setProfilePostsLoading(true);
    setProfilePostsError("");
    try {
      const response = await fetch("http://localhost:5000/api/posts/mine", {
        headers: {
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Unable to load your posts.");
      if (active) {
        setProfilePosts(data.posts || []);
        setProfilePostCount(data.count || 0);
      }
    } catch (error) {
      if (active) setProfilePostsError(error.message || "Unable to load your posts.");
    } finally {
      if (active) setProfilePostsLoading(false);
    }
  };

  fetchMyPosts();
  return () => {
    active = false;
  };
}, [loggedIn, activeTab, postMutationVersion]);

useEffect(() => {
  if (!loggedIn || activeTab !== "Artist Profile" || !viewedArtistId) return undefined;

  let active = true;
  const loadArtistProfile = async () => {
    setViewedArtistLoading(true);
    setViewedArtistError("");
    try {
      const headers = {
        Authorization: `Bearer ${localStorage.getItem("token")}`,
      };
      const [profileResponse, postsResponse] = await Promise.all([
        fetch(`http://localhost:5000/api/profile/public/${viewedArtistId}`, { headers }),
        fetch(`http://localhost:5000/api/posts/user/${viewedArtistId}`, { headers }),
      ]);
      const [profileData, postsData] = await Promise.all([
        profileResponse.json(),
        postsResponse.json(),
      ]);
      if (!profileResponse.ok) {
        throw new Error(profileData.message || "Unable to load this artist's profile.");
      }
      if (!postsResponse.ok) {
        throw new Error(postsData.message || "Unable to load this artist's posts.");
      }
      if (!active) return;
      setViewedArtist(profileData.artist);
      setViewedArtistPosts(postsData.posts || []);
      setViewedArtistPostCount(postsData.count || 0);
    } catch (error) {
      if (active) setViewedArtistError(error.message || "Unable to load this artist's profile.");
    } finally {
      if (active) setViewedArtistLoading(false);
    }
  };

  loadArtistProfile();
  return () => {
    active = false;
  };
}, [loggedIn, activeTab, viewedArtistId]);

 const handleChange = (e) => {
  setForm({
    ...form,
    [e.target.name]: e.target.value,
  });
};

const handleProfileImage = (e) => {
  const file = e.target.files[0];

  if (!file) return;

  if (!file.type.startsWith("image/")) {
    setProfileFeedback({ type: "error", message: "Choose an image file." });
    return;
  }

  if (file.size > 1024 * 1024) {
    setProfileFeedback({ type: "error", message: "Profile images must be smaller than 1 MB." });
    return;
  }

  const reader = new FileReader();

  reader.onloadend = () => {
    if (typeof reader.result !== "string") {
      setProfileFeedback({ type: "error", message: "The selected image could not be loaded." });
      return;
    }
    setProfileDraft((prev) => ({
      ...prev,
      profilePic: reader.result,
    }));
  };
  reader.onerror = () => {
    setProfileFeedback({ type: "error", message: "The selected image could not be loaded." });
  };

  reader.readAsDataURL(file);
};

const saveProfile = async (event) => {
  event.preventDefault();
  setSavingProfile(true);
  setProfileFeedback(null);

  try {
    const token = localStorage.getItem("token");
    const profileToSave = {
      name: profileDraft.name.trim(),
      category: profileDraft.category.trim(),
      skills: profileDraft.skills
        .split(",")
        .map((skill) => skill.trim())
        .filter(Boolean),
      bio: profileDraft.bio.trim(),
      profilePic: profileDraft.profilePic || "",
    };
    const response = await fetch(
      "http://localhost:5000/api/profile/update",
      {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(profileToSave),
      }
    );

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.message || "Profile update failed.");
    }

    const updatedProfile = {
      name: data.user.name,
      category: data.user.category,
      skills: (data.user.skills || []).join(", "),
      bio: data.user.bio || "",
      profilePic: data.user.profilePic || "",
    };
    setProfile(updatedProfile);
    setProfileDraft(updatedProfile);
    setIsEditingProfile(false);
    setProfileFeedback({ type: "success", message: "Your artist profile has been updated." });

  } catch (error) {
    console.error("Profile Error:", error);
    setProfileFeedback({
      type: "error",
      message: error.message || "Unable to update your profile. Please try again.",
    });
  } finally {
    setSavingProfile(false);
  }
};

  const postAuthJson = async (route, payload) => {
    const response = await fetch(`http://localhost:5000/api/auth/${route}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || "Authentication failed.");
    return data;
  };

  const finishAuthentication = (data) => {
    localStorage.setItem("token", data.token);
    localStorage.setItem("userId", data.user.id);
    const signedInProfile = {
      name: data.user.name,
      category: data.user.category,
      skills: (data.user.skills || []).join(", "),
      bio: data.user.bio || "",
      profilePic: data.user.profilePic || "",
    };
    setProfile(signedInProfile);
    setProfileDraft(signedInProfile);
    setCanModerate(false);
    setLoggedIn(true);
    setForm({ name: "", email: "", password: "", category: "" });
    setAuthFeedback(null);
  };

  const changeAuthMode = (nextMode) => {
    setMode(nextMode);
    setAuthFeedback(null);
  };

  const completeSocialAuthentication = async (provider, credential, providerName = "") => {
    setAuthBusy(provider);
    setAuthFeedback(null);
    try {
      const data = await postAuthJson(provider, {
        credential,
        name: providerName || form.name.trim(),
        category: form.category,
      });
      finishAuthentication(data);
    } catch (error) {
      setAuthFeedback({ type: "error", message: error.message });
    } finally {
      setAuthBusy("");
    }
  };

  const handleAppleSignIn = async () => {
    if (!APPLE_CLIENT_ID) {
      setAuthFeedback({
        type: "error",
        message: "Apple sign-in needs VITE_APPLE_CLIENT_ID configured in the frontend.",
      });
      return;
    }

    setAuthBusy("apple");
    setAuthFeedback(null);
    try {
      await loadAppleIdentity();
      const state = window.crypto.randomUUID();
      window.AppleID.auth.init({
        clientId: APPLE_CLIENT_ID,
        scope: "name email",
        redirectURI: APPLE_REDIRECT_URI || window.location.origin,
        state,
        usePopup: true,
      });
      const result = await window.AppleID.auth.signIn();
      if (result.authorization?.state !== state) {
        throw new Error("Apple sign-in state could not be verified. Please try again.");
      }
      const appleName = [
        result.user?.name?.firstName,
        result.user?.name?.lastName,
      ].filter(Boolean).join(" ");
      await completeSocialAuthentication(
        "apple",
        result.authorization?.id_token,
        appleName,
      );
    } catch (error) {
      setAuthFeedback({ type: "error", message: error.message || "Apple sign-in failed." });
    } finally {
      setAuthBusy("");
    }
  };

  const handleLogin = async (event) => {
    event.preventDefault();
    if (authBusy) return;
    setAuthFeedback(null);

    setAuthBusy(mode === "signup" ? "signup" : "login");
    try {
      const data = mode === "signup"
        ? await postAuthJson("signup", {
            name: form.name.trim(),
            email: form.email.trim(),
            password: form.password,
            category: form.category,
          })
        : await postAuthJson("login", {
            email: form.email.trim(),
            password: form.password,
          });
      finishAuthentication(data);
    } catch (error) {
      setAuthFeedback({ type: "error", message: error.message });
    } finally {
      setAuthBusy("");
    }
  };

  const handlePostMedia = (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    if (!SUPPORTED_POST_MEDIA.has(file.type)) {
      setPostMedia(null);
      setPostError("Choose a JPEG, PNG, WebP, GIF, AVIF, MP4, WebM, or OGG file.");
      return;
    }
    if (file.size > MAX_POST_MEDIA_BYTES) {
      setPostMedia(null);
      setPostError("Choose a photo or video no larger than 8 MB.");
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string") {
        setPostError("Unable to read this media file.");
        return;
      }
      setPostMedia({
        data: reader.result,
        mimeType: file.type,
        size: file.size,
      });
      setPostError("");
    };
    reader.onerror = () => setPostError("Unable to read this media file.");
    reader.readAsDataURL(file);
  };

  const createPost = async (event) => {
    event.preventDefault();
    const text = postText.trim();
    if (!text && !postMedia) return;

    setPosting(true);
    setPostError("");
    try {
      const response = await fetch("http://localhost:5000/api/posts", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
        body: JSON.stringify({ text, media: postMedia }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Unable to share your post.");

      setPosts((current) => [data.post, ...current.filter((post) => post._id !== data.post._id)]);
      setProfilePosts((current) => [
        data.post,
        ...current.filter((post) => post._id !== data.post._id),
      ].slice(0, 24));
      setProfilePostCount(data.count ?? profilePostCount + 1);
      setPostMutationVersion((version) => version + 1);
      setPostText("");
      setPostMedia(null);
    } catch (error) {
      setPostError(error.message || "Unable to share your post.");
    } finally {
      setPosting(false);
    }
  };

  const updatePostInLists = (updatedPost) => {
    const updateList = (current) =>
      current.map((post) => post._id === updatedPost._id ? updatedPost : post);
    setPosts(updateList);
    setProfilePosts(updateList);
    setViewedArtistPosts(updateList);
  };

  const likePost = async (postId) => {
    try {
      const response = await fetch(`http://localhost:5000/api/posts/${postId}/like`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Unable to update the like.");
      updatePostInLists(data.post);
    } catch (error) {
      const message = error.message || "Unable to update the like.";
      setPostsError(message);
      setProfilePostsError(message);
    }
  };

  const deletePost = async (postId) => {
    if (!window.confirm("Delete this post? This cannot be undone.")) return;

    setDeletingPostId(postId);
    setPostsError("");
    setProfilePostsError("");
    try {
      const response = await fetch(`http://localhost:5000/api/posts/${postId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Unable to delete your post.");
      setPosts((current) => current.filter((post) => post._id !== postId));
      setProfilePosts((current) => current.filter((post) => post._id !== postId));
      setProfilePostCount(data.count ?? Math.max(0, profilePostCount - 1));
      setPostMutationVersion((version) => version + 1);
    } catch (error) {
      const message = error.message || "Unable to delete your post.";
      setPostsError(message);
      setProfilePostsError(message);
    } finally {
      setDeletingPostId("");
    }
  };
const requestFollow = async (id) => {
  setFollowFeedback(null);
  try {
    const response = await fetch(`http://localhost:5000/api/profile/follow-requests/${id}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || "Unable to send follow request.");

    setArtists((current) =>
      current.map((artist) =>
        artist._id === id ? { ...artist, requestSent: true } : artist
      )
    );
    setFollowFeedback({ type: "success", message: data.message });
  } catch (error) {
    setFollowFeedback({ type: "error", message: error.message });
  }
};

const respondToFollowRequest = async (notification, action) => {
  const requesterId = notification.actor?._id;
  if (!requesterId) return;

  setNotificationActionId(notification._id);
  setFollowFeedback(null);
  try {
    const response = await fetch(
      `http://localhost:5000/api/profile/follow-requests/${requesterId}`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
        body: JSON.stringify({ action }),
      }
    );
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || "Unable to update follow request.");

    setNotifications((current) =>
      current.map((item) => item._id === notification._id ? data.notification : item)
    );
    notificationIdsRef.current.add(notification._id);
    if (unreadNotificationIdsRef.current.delete(notification._id)) {
      setUnreadNotificationCount((count) => Math.max(0, count - 1));
    }
    if (action === "accept") {
      setFollowersCount(data.followersCount);
      setFollowersList((current) =>
        current.some((artist) => artist._id === data.artist._id)
          ? current
          : [data.artist, ...current]
      );
    }
    setArtists((current) =>
      current.map((artist) =>
        artist._id === requesterId
          ? { ...artist, requestReceived: false, requestSent: false }
          : artist
      )
    );
    setFollowFeedback({ type: "success", message: data.message });
  } catch (error) {
    setFollowFeedback({ type: "error", message: error.message });
  } finally {
    setNotificationActionId("");
  }
};

const markAllNotificationsRead = async () => {
  try {
    const response = await fetch("http://localhost:5000/api/notifications/read-all", {
      method: "PATCH",
      headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || "Unable to update notifications.");
    const readAt = new Date().toISOString();
    setNotifications((current) => current.map((item) => ({ ...item, readAt })));
    unreadNotificationIdsRef.current.clear();
    setUnreadNotificationCount(0);
  } catch (error) {
    setNotificationsError(error.message || "Unable to update notifications.");
  }
};

const toggleNotifications = async () => {
  if (showNotifications) {
    setShowNotifications(false);
    return;
  }
  setNotificationsError("");
  await markAllNotificationsRead();
  setShowNotifications(true);
};

const openArtistProfile = (artistOrId) => {
  const artistId = typeof artistOrId === "object" ? artistOrId?._id : artistOrId;
  if (!artistId) return;

  if (String(artistId) === String(localStorage.getItem("userId"))) {
    setActiveTab("My Profile");
    return;
  }

  if (activeTab === "Artist Profile" && String(artistId) === viewedArtistId) return;

  if (activeTab !== "Artist Profile") setProfileReturnTab(activeTab);
  setViewedArtistId(String(artistId));
  setViewedArtist(null);
  setViewedArtistPosts([]);
  setViewedArtistPostCount(0);
  setActiveTab("Artist Profile");
};

// OPEN CHAT FUNCTION

const openChat = async (artist) => {
  const requestId = ++chatRequestId.current;

  setChatLoading(true);
  setChatError("");
  setSelectedChat(artist.name || "Artist");
  setSelectedArtistId(artist._id);
  setMessages([]);
  setChatText("");
  setCurrentConversationId(null);
  setTypingUser(null);

  try {
    const token = localStorage.getItem("token");
    const response = await fetch(
      `http://localhost:5000/api/chat/conversation/${artist._id}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
        },
      }
    );

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.message || "Unable to open chat");
    }

    const conversationId = data.conversation._id;
    if (requestId !== chatRequestId.current) return;

    setCurrentConversationId(conversationId);

    const messageResponse = await fetch(
      `http://localhost:5000/api/chat/messages/${conversationId}`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      }
    );

    const messageData = await messageResponse.json();

    if (!messageResponse.ok) {
      throw new Error(messageData.message || "Unable to load messages");
    }

    if (requestId !== chatRequestId.current) return;
    setMessages((currentMessages) => {
      const mergedMessages = [...(messageData.messages || [])];
      currentMessages.forEach((message) => {
        if (!mergedMessages.some((item) => item._id === message._id)) {
          mergedMessages.push(message);
        }
      });
      return mergedMessages.sort(
        (first, second) =>
          new Date(first.createdAt).getTime() - new Date(second.createdAt).getTime()
      );
    });
  } catch (error) {
    if (requestId === chatRequestId.current) {
      console.error("Open chat error:", error);
      setChatError(error.message || "Unable to load this conversation.");
    }
  } finally {
    if (requestId === chatRequestId.current) setChatLoading(false);
  }
};






// SEND MESSAGE FUNCTION

const sendMessage = async () => {
  const text = chatText.trim();
  if (!text || !currentConversationId || chatLoading || sendingMessage) return;

  const token = localStorage.getItem("token");
  const conversationId = currentConversationId;
  setSendingMessage(true);
  setChatError("");

  try {
    const response = await fetch(
      `http://localhost:5000/api/chat/send/${conversationId}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ text }),
      }
    );

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.message || "Message sending failed");
    }

    if (currentConversationId !== conversationId) return;

    setMessages((previousMessages) =>
      previousMessages.some((message) => message._id === data.newMessage._id)
        ? previousMessages
        : [...previousMessages, data.newMessage]
    );
    setChatText((currentText) => (currentText.trim() === text ? "" : currentText));

  } catch (error) {
    console.error("Send Message Error:", error);
    setChatError(error.message || "Message sending failed. Please try again.");
  } finally {
    setSendingMessage(false);
  }
};


// AI ASSISTANT FUNCTION

const askAI = async () => {
  const question = aiQuestion.trim();
  if (!question || aiLoading) return;

  const conversation = [...aiMessages, { sender: "me", text: question }];
  setAiMessages(conversation);
  setAiQuestion("");
  setAiLoading(true);

  try {
    const response = await fetch("http://localhost:5000/api/ai/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${localStorage.getItem("token")}`,
      },
      body: JSON.stringify({
        messages: conversation.map((message) => ({
          role: message.sender === "me" ? "user" : "model",
          text: message.text,
        })),
      }),
    });
    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.message || "The AI assistant could not respond.");
    }

    setAiMessages((previousMessages) => [
      ...previousMessages,
      { sender: "ai", text: data.reply },
    ]);
  } catch (error) {
    console.error("AI Assistant Error:", error);
    setAiMessages((previousMessages) => [
      ...previousMessages,
      {
        sender: "ai",
        text: error.message || "Could not reach the AI assistant. Please try again.",
      },
    ]);
  } finally {
    setAiLoading(false);
  }
};
const menuItems = [
  { name: "Home", icon: "⌂" },
  { name: "Artist Recommendations", icon: "✧" },
  { name: "AFA Reels", icon: "▶" },
  { name: "AFA Videos", icon: "▣" },
  { name: "Creator Studio", icon: "＋" },
  { name: "Projects", icon: "✦" },
  { name: "Messages", label: "Chat", icon: "✉" },
  { name: "AI Assistant", icon: "✦" },
  { name: "My Profile", icon: "◉" },
];
const moderationMenuItem = { name: "Moderation", icon: "⚑" };
const mobileNavItems = [
  { name: "Home", label: "Home", icon: "home" },
  { name: "AFA Reels", label: "Reels", icon: "reels" },
  { name: "Creator Studio", label: "Create", icon: "create" },
  { name: "Messages", label: "Chat", icon: "chat" },
  { name: "My Profile", label: "Profile", icon: "profile" },
];

function MobileNavIcon({ type }) {
  const commonProps = {
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    "aria-hidden": true,
  };

  if (type === "home") {
    return (
      <svg {...commonProps}>
        <path d="m3 10 9-7 9 7" />
        <path d="M5 9v11h14V9M9 20v-6h6v6" />
      </svg>
    );
  }
  if (type === "reels") {
    return (
      <svg {...commonProps}>
        <rect x="5" y="3" width="14" height="18" rx="3" />
        <path d="m10 9 5 3-5 3z" />
        <path d="m8 3 3 4m5-4 3 4" />
      </svg>
    );
  }
  if (type === "videos") {
    return (
      <svg {...commonProps}>
        <rect x="3" y="5" width="18" height="14" rx="3" />
        <path d="m10 9 5 3-5 3z" />
      </svg>
    );
  }
  if (type === "create") {
    return (
      <svg {...commonProps}>
        <path d="M12 7v10M7 12h10" />
      </svg>
    );
  }
  if (type === "chat") {
    return (
      <svg {...commonProps}>
        <path d="M20 5H4a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h3v3l4-3h9a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1Z" />
        <path d="M8 11.5h.01M12 11.5h.01M16 11.5h.01" />
      </svg>
    );
  }
  if (type === "moderation") {
    return (
      <svg {...commonProps}>
        <path d="M5 21V4m1 1h12l-3 4 3 4H6" />
      </svg>
    );
  }
  return (
    <svg {...commonProps}>
      <circle cx="12" cy="8" r="4" />
      <path d="M4.5 21a7.5 7.5 0 0 1 15 0" />
    </svg>
  );
}

const chatContacts = [...new Map(
  [...followersList, ...followingList].map((artist) => [artist._id, artist])
).values()];
const activeChatArtist = chatContacts.find(
  (artist) => artist._id === selectedArtistId
);
const filteredChatContacts = chatContacts.filter((artist) =>
  `${artist.name || ""} ${artist.category || ""}`
    .toLowerCase()
    .includes(chatSearch.trim().toLowerCase())
);
const normalizedArtistSearch = artistSearch.trim().toLowerCase();
const filteredArtists = artists.filter((artist) => {
  const searchText = [
    artist.name,
    artist.category,
    artist.bio,
    ...(artist.skills || []),
  ].join(" ").toLowerCase();
  return (
    (!normalizedArtistSearch || searchText.includes(normalizedArtistSearch)) &&
    (!artistCategory || artist.category === artistCategory)
  );
});
const artistCategories = [...new Set(
  artists.map((artist) => artist.category).filter(Boolean)
)].sort((first, second) => first.localeCompare(second));
const dashboardMenuItems = canModerate
  ? [...menuItems, moderationMenuItem]
  : menuItems;

useEffect(() => {
  if (activeTab === "Messages") {
    chatMessagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }
}, [activeTab, messages, typingUser]);

  const selectedProfileList =
    showFollowList === "Followers" ? followersList : followingList;
  const profileSkills = (profile.skills || "")
    .split(",")
    .map((skill) => skill.trim())
    .filter(Boolean);
  const creatorSetupTasks = [
    { id: "profile-photo", label: "Add a profile photo", complete: Boolean(profile.profilePic) },
    { id: "creative-skills", label: "Add your creative skills", complete: profileSkills.length > 0 },
    { id: "artist-bio", label: "Write a short artist bio", complete: Boolean(profile.bio.trim()) },
    { id: "first-post", label: "Share your first creation", complete: profilePostCount > 0 },
  ];
  const completedSetupTasks = creatorSetupTasks.filter((task) => task.complete).length;
  const nextSetupTask = creatorSetupTasks.find((task) => !task.complete);
  const viewedArtistSkills = Array.isArray(viewedArtist?.skills)
    ? viewedArtist.skills.map((skill) => skill.trim()).filter(Boolean)
    : [];

// REAL-TIME SOCKET CONNECTION
useEffect(() => {
  if (!loggedIn) return;

  const token = localStorage.getItem("token");

  const newSocket = io("http://localhost:5000", {
    auth: { token },
  });

  socketRef.current = newSocket;

  newSocket.on("connect", () => {
    setChatSocket(newSocket);
    console.log("SOCKET CONNECTED:", newSocket.id);
  });

  newSocket.on("disconnect", () => {
    setChatSocket((activeSocket) =>
      activeSocket === newSocket ? null : activeSocket
    );
  });

  newSocket.on("connect_error", (error) => {
    console.log("SOCKET ERROR:", error.message);
  });

  newSocket.on("online-users", (users) => {
    setOnlineUsers(users);
  });

  const refreshNetwork = async () => {
    try {
      const response = await fetch("http://localhost:5000/api/profile/network", {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await response.json();
      if (!response.ok) return;
      setFollowersList(data.followers || []);
      setFollowingList(data.following || []);
      setFollowersCount(data.followersCount || 0);
      setFollowingCount(data.followingCount || 0);
    } catch (error) {
      console.error("Live follow update failed:", error.message);
    }
  };

  newSocket.on("notification:new", (notification) => {
    if (!notification?._id) return;
    if (notificationIdsRef.current.has(notification._id)) {
      setNotifications((current) =>
        current.map((item) => item._id === notification._id ? notification : item)
      );
      return;
    }

    notificationIdsRef.current.add(notification._id);
    setNotifications((current) => [notification, ...current].slice(0, 50));
    if (!notification.readAt) {
      unreadNotificationIdsRef.current.add(notification._id);
      setUnreadNotificationCount((count) => count + 1);
    }
    if (notification.type === "follow_request") {
      setShowNotifications(true);
      setArtists((current) =>
        current.map((artist) =>
          artist._id === notification.actor?._id
            ? { ...artist, requestReceived: true }
            : artist
        )
      );
    }
    if (notification.type === "follow_request_accepted") {
      setArtists((current) =>
        current.map((artist) =>
          artist._id === notification.actor?._id
            ? { ...artist, isFollowing: true, requestSent: false }
            : artist
        )
      );
      refreshNetwork();
    }
    if (notification.type === "followed") refreshNetwork();
  });

  newSocket.on("notification:update", (notification) => {
    if (!notification?._id) return;
    notificationIdsRef.current.add(notification._id);
    setNotifications((current) => {
      const exists = current.some((item) => item._id === notification._id);
      return exists
        ? current.map((item) => item._id === notification._id ? notification : item)
        : [notification, ...current].slice(0, 50);
    });
    if (notification.readAt && unreadNotificationIdsRef.current.delete(notification._id)) {
      setUnreadNotificationCount((count) => Math.max(0, count - 1));
    }
  });

  return () => {
    if (typingTimer.current) clearTimeout(typingTimer.current);
    if (socketRef.current === newSocket) socketRef.current = null;
    newSocket.disconnect();
  };
}, [loggedIn]);

useEffect(() => {
  const activeSocket = socketRef.current;
  if (!loggedIn || !activeSocket || !currentConversationId) return;

  const conversationId = currentConversationId;
  const joinConversation = () => {
    activeSocket.emit("join-conversation", conversationId);
  };
  const receiveMessage = (message) => {
    if (message.conversationId !== conversationId) return;
    setMessages((previousMessages) =>
      previousMessages.some((item) => item._id === message._id)
        ? previousMessages
        : [...previousMessages, message]
    );
  };
  const receiveTyping = (data) => {
    if (data.conversationId !== conversationId) return;
    setTypingUser(data.isTyping ? data.userId : null);
  };

  if (activeSocket.connected) joinConversation();
  activeSocket.on("connect", joinConversation);
  activeSocket.on("receive-message", receiveMessage);
  activeSocket.on("user-typing", receiveTyping);

  return () => {
    activeSocket.off("connect", joinConversation);
    activeSocket.off("receive-message", receiveMessage);
    activeSocket.off("user-typing", receiveTyping);
    if (activeSocket.connected) activeSocket.emit("leave-conversation", conversationId);
  };
}, [loggedIn, currentConversationId]);

useEffect(() => {
  if (!loggedIn || !chatSocket) return undefined;
  const handleSocialBlock = async ({ otherUserId } = {}) => {
    if (!otherUserId) return;
    const blockedId = String(otherUserId);
    setArtists((current) => current.filter((artist) => String(artist._id) !== blockedId));
    if (String(selectedArtistId) === blockedId) {
      setCurrentConversationId(null);
      setSelectedArtistId(null);
      setSelectedChat("");
      setMessages([]);
      setChatText("");
      setChatError("Direct messages with this artist are unavailable.");
    }
    if (String(viewedArtistId) === blockedId) {
      setViewedArtist(null);
      setViewedArtistId("");
      setViewedArtistPosts([]);
      setActiveTab("Home");
    }
    try {
      const response = await fetch("http://localhost:5000/api/profile/network", {
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Unable to refresh your artist network.");
      setFollowersList(data.followers || []);
      setFollowingList(data.following || []);
      setFollowersCount(data.followersCount || 0);
      setFollowingCount(data.followingCount || 0);
    } catch (error) {
      console.error("Social block network refresh failed:", error.message);
    }
  };
  chatSocket.on("social-block", handleSocialBlock);
  return () => chatSocket.off("social-block", handleSocialBlock);
}, [loggedIn, chatSocket, selectedArtistId, viewedArtistId]);

// MAIN DASHBOARD

if (loggedIn) {
    return (
      <div className="app-dashboard">

        <aside className="sidebar">

          <div className="sidebar-brand">
            ALL FOR ART<span>.</span>
          </div>

          <p className="sidebar-label">MENU</p>

          <nav>
            {dashboardMenuItems.map((item) => (
              <button
                key={item.name}
                className={
                  activeTab === item.name ? "nav-item active" : "nav-item"
                }
                onClick={() => {
                  setShowNotifications(false);
                  setActiveTab(item.name);
                }}
              >
                {item.name === "My Profile" ? (
                  <span className="nav-profile-avatar" aria-hidden="true">
                    {profile.profilePic ? (
                      <img src={profile.profilePic} alt="" />
                    ) : (
                      (profile.name || "A").charAt(0).toUpperCase()
                    )}
                  </span>
                ) : (
                  <span>{item.icon}</span>
                )}
                {item.label || item.name}
              </button>
            ))}
          </nav>

          <div className="sidebar-bottom">
            <div className="sidebar-user">
              <div className="user-avatar">
                {profile.name.charAt(0).toUpperCase()}
              </div>

              <div>
                <h4>{profile.name}</h4>
                <p>{profile.category || "Artist"}</p>
              </div>
            </div>
<button
  className="logout-btn"
  onClick={() => {
    localStorage.removeItem("token");
    localStorage.removeItem("userId");
    setCanModerate(false);
    setLoggedIn(false);
    setActiveTab("Home");
  }}
>
  Logout
</button>
          </div>

        </aside>

        {showMobileMenu && (
          <>
            <button
              type="button"
              className="mobile-menu-backdrop"
              aria-label="Close navigation menu"
              onClick={() => setShowMobileMenu(false)}
            />
            <aside id="mobile-menu-drawer" className="mobile-menu-drawer" aria-label="Mobile menu">
              <div className="mobile-menu-heading">
                <div>
                  <strong>ALL FOR ART<span>.</span></strong>
                  <small>Your creative community</small>
                </div>
                <button
                  type="button"
                  aria-label="Close navigation menu"
                  onClick={() => setShowMobileMenu(false)}
                >
                  ×
                </button>
              </div>
              <nav aria-label="Main navigation">
                {dashboardMenuItems.map((item) => (
                  <button
                    key={item.name}
                    type="button"
                    className={activeTab === item.name ? "mobile-drawer-item active" : "mobile-drawer-item"}
                    aria-current={activeTab === item.name ? "page" : undefined}
                    onClick={() => {
                      setShowNotifications(false);
                      setShowMobileMenu(false);
                      setActiveTab(item.name);
                    }}
                  >
                    <span aria-hidden="true">{item.icon}</span>
                    {item.name === "Moderation" ? "Review" : item.label || item.name}
                  </button>
                ))}
              </nav>
            </aside>
          </>
        )}

        <nav className="mobile-bottom-nav" aria-label="Mobile navigation">
          {mobileNavItems.map((item) => (
            <button
              key={item.name}
              type="button"
              className={[
                "mobile-nav-item",
                item.icon === "create" ? "mobile-nav-item-create" : "",
                activeTab === item.name ? "active" : "",
              ].filter(Boolean).join(" ")}
              aria-current={activeTab === item.name ? "page" : undefined}
              onClick={() => {
                setShowNotifications(false);
                setActiveTab(item.name);
              }}
            >
              <span className="mobile-nav-icon">
                {item.name === "My Profile" && profile.profilePic ? (
                  <img src={profile.profilePic} alt="" />
                ) : (
                  <MobileNavIcon type={item.icon} />
                )}
              </span>
              <span>{item.label}</span>
            </button>
          ))}
        </nav>

        <main className="main-dashboard">

          <header className="topbar">

            <button
              type="button"
              className="mobile-menu-trigger"
              aria-label={showMobileMenu ? "Close navigation menu" : "Open navigation menu"}
              aria-expanded={showMobileMenu}
              aria-controls="mobile-menu-drawer"
              onClick={() => setShowMobileMenu((open) => !open)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>

            <div>
              <p className="topbar-small">YOUR CREATIVE COMMUNITY</p>
              <h2>{dashboardMenuItems.find((item) => item.name === activeTab)?.label || activeTab}</h2>
              
            </div>
            <div className="topbar-actions">
              <div className="notification-menu" ref={notificationMenuRef}>
                <button
                  className="notification-trigger"
                  type="button"
                  aria-label={
                    unreadNotificationCount
                      ? `Notifications, ${unreadNotificationCount} unread`
                      : "Notifications"
                  }
                  aria-expanded={showNotifications}
                  aria-haspopup="dialog"
                  onClick={toggleNotifications}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
                    <path d="M10 21h4" />
                  </svg>
                  {unreadNotificationCount > 0 && (
                    <span className="notification-count">
                      {unreadNotificationCount > 9 ? "9+" : unreadNotificationCount}
                    </span>
                  )}
                </button>

                {showNotifications && (
                  <div
                    className="notification-dropdown"
                    role="dialog"
                    aria-label="Notifications"
                  >
                    <div className="notification-dropdown-header">
                      <div>
                        <h3>Notifications</h3>
                        <p>
                          {unreadNotificationCount
                            ? `${unreadNotificationCount} unread update${unreadNotificationCount === 1 ? "" : "s"}`
                            : "Your latest updates"}
                        </p>
                      </div>
                      <button
                        type="button"
                        className="notification-close"
                        aria-label="Close notifications"
                        onClick={() => setShowNotifications(false)}
                      >
                        ×
                      </button>
                    </div>

                    {notificationsError && (
                      <p className="notification-error" role="alert">{notificationsError}</p>
                    )}
                    {notifications.length === 0 && !notificationsError ? (
                      <div className="notification-empty">
                        <span>✓</span>
                        <strong>You’re all caught up</strong>
                        <p>Follows, post likes, comments, and other activity will show here.</p>
                      </div>
                    ) : (
                      <ul className="notification-list">
                        {notifications.map((notification) => {
                          const actor = notification.actor || {};
                          const pendingFollowRequest =
                            notification.type === "follow_request" &&
                            notification.status === "pending";
                          return (
                          <li
                            className={`notification-item ${notification.readAt ? "" : "unread"} notification-item-${notification.type}`}
                            key={notification._id}
                          >
                            <div className="notification-avatar">
                              {actor.profilePic ? (
                                <img src={actor.profilePic} alt="" />
                              ) : (
                                (actor.name || "A").charAt(0).toUpperCase()
                              )}
                            </div>
                            <div className="notification-details">
                              <p className="notification-copy">
                                <strong>{actor.name || "An artist"}</strong>{" "}
                                {notificationDescription(notification)}
                              </p>
                              {["post_liked", "post_commented"].includes(notification.type) &&
                                notification.postPreview && (
                                  <NotificationPostPreview notification={notification} />
                              )}
                              <small className="notification-time">
                                {new Date(notification.createdAt).toLocaleString([], {
                                  dateStyle: "medium",
                                  timeStyle: "short",
                                })}
                              </small>
                              {pendingFollowRequest && (
                                <div className="notification-actions">
                                <button
                                  type="button"
                                  className="notification-accept"
                                  disabled={notificationActionId === notification._id}
                                  onClick={() => respondToFollowRequest(notification, "accept")}
                                >
                                  Accept
                                </button>
                                <button
                                  type="button"
                                  className="notification-decline"
                                  disabled={notificationActionId === notification._id}
                                  onClick={() => respondToFollowRequest(notification, "decline")}
                                >
                                  Decline
                                </button>
                              </div>
                              )}
                            </div>
                          </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            </div>
          </header>

          {followFeedback && (
            <div
              className={`connection-feedback connection-feedback-${followFeedback.type}`}
              role={followFeedback.type === "error" ? "alert" : "status"}
            >
              <span>{followFeedback.message}</span>
              <button
                type="button"
                aria-label="Dismiss follow update"
                onClick={() => setFollowFeedback(null)}
              >
                ×
              </button>
            </div>
          )}

          {/* HOME */}

          {activeTab === "Home" && (

            <section className="dashboard-content">

              <div className="welcome-banner">
                <div>
                  <p className="welcome-eyebrow">
                    <span className="welcome-eyebrow-mark" aria-hidden="true">✦</span>
                    YOUR CREATIVE SPACE
                  </p>
                  <h1 className="welcome-artist-name">
                    <span className="welcome-name">{profile.name || "Artist"}</span>
                  </h1>
                  <h2>Make something meaningful today.</h2>
                  <p className="welcome-description">
                    Discover artists, share your work, and find inspiration in your community.
                  </p>
                  <div className="welcome-actions">
                    <button
                      type="button"
                      className="welcome-primary-action"
                      onClick={() => setActiveTab("Artist Recommendations")}
                    >
                      Discover artists <span aria-hidden="true">→</span>
                    </button>
                    <a className="welcome-secondary-action" href="#home-post-composer">
                      Share a creation <span aria-hidden="true">↓</span>
                    </a>
                  </div>
                </div>

                <div className="banner-art" aria-hidden="true">
                  <span className="banner-art-orbit banner-art-orbit-one" />
                  <span className="banner-art-orbit banner-art-orbit-two" />
                  <span className="banner-art-star">✦</span>
                  <span className="banner-art-label">CREATE · CONNECT · GROW</span>
                </div>
              </div>

              {!profilePostsLoading && nextSetupTask && (
              <section className="creator-onboarding" aria-labelledby="creator-onboarding-title">
                <div className="creator-onboarding-header">
                  <div>
                    <p className="home-section-kicker">A GOOD PLACE TO START</p>
                    <h2 id="creator-onboarding-title">Set up your creative space</h2>
                    <p>Help artists discover your work and know what you create.</p>
                  </div>
                  <span>{completedSetupTasks}/{creatorSetupTasks.length} complete</span>
                </div>
                <div
                  className="creator-onboarding-progress"
                  role="progressbar"
                  aria-label="Profile setup progress"
                  aria-valuemin={0}
                  aria-valuemax={creatorSetupTasks.length}
                  aria-valuenow={completedSetupTasks}
                >
                  <span style={{ width: `${(completedSetupTasks / creatorSetupTasks.length) * 100}%` }} />
                </div>
                <ul>
                  {creatorSetupTasks.map((task) => (
                    <li className={task.complete ? "complete" : ""} key={task.id}>
                      <span aria-hidden="true">{task.complete ? "✓" : "○"}</span>
                      {task.label}
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  onClick={() => {
                    if (nextSetupTask.id === "first-post") {
                      document.getElementById("home-post-composer")?.scrollIntoView({
                        behavior: "smooth",
                        block: "center",
                      });
                    } else {
                      setActiveTab("My Profile");
                    }
                  }}
                >
                  {nextSetupTask.id === "first-post" ? "Share your first creation" : "Complete your profile"}
                  <span aria-hidden="true">→</span>
                </button>
              </section>
              )}

              <div className="section-heading">
                <div>
                  <p className="home-section-kicker">FROM YOUR CREATIVE CIRCLE</p>
                  <h2>Community Feed</h2>
                  <p>Discover what artists are creating.</p>
                </div>
              </div>

              <PostComposer
                id="home-post-composer"
                profile={profile}
                postText={postText}
                setPostText={setPostText}
                postMedia={postMedia}
                onSelectMedia={handlePostMedia}
                onRemoveMedia={() => {
                  setPostMedia(null);
                  setPostError("");
                }}
                onSubmit={createPost}
                posting={posting}
                error={postError}
              />

              {postsError && <p className="post-feed-error" role="alert">{postsError}</p>}
              {postsLoading ? (
                <p className="post-feed-message">Loading community posts...</p>
              ) : posts.length === 0 && !postsError ? (
                <div className="post-feed-empty">
                  <strong>Start the creative conversation.</strong>
                  <p>Share an idea, work in progress, photo, or short video with other artists.</p>
                </div>
              ) : posts.length === 0 ? null : (
                posts.map((post) => (
                  <PostCard
                    key={post._id}
                    post={post}
                    isOwnPost={String(post.author?._id) === String(localStorage.getItem("userId"))}
                    deleting={deletingPostId === post._id}
                    onLike={likePost}
                    onDelete={deletePost}
                    onViewProfile={openArtistProfile}
                    onMessage={(artist) => {
                      openChat(artist);
                      setActiveTab("Messages");
                    }}
                    onConnect={() => setActiveTab("Artist Recommendations")}
                  />
                ))
              )}

            </section>
          )}

          {/* DISCOVER */}

          {activeTab === "Artist Recommendations" && (

            <section className="dashboard-content">

              <div className="section-heading">
                <div>
                  <p className="artist-recommendation-kicker">PERSONALIZED DISCOVERY</p>
                  <h2>Recommended for you</h2>
                  <p>Artists are ranked automatically using your creative field and skills.</p>
                </div>
                <span className="artist-recommendation-badge">✦ Profile match</span>
              </div>

              <div className="artist-discovery-controls">
                <label>
                  <span className="sr-only">Search artists by name, skill, or field</span>
                  <input
                    type="search"
                    value={artistSearch}
                    onChange={(event) => setArtistSearch(event.target.value)}
                    placeholder="Search artists, skills, or creative fields"
                  />
                </label>
                <label>
                  <span className="sr-only">Filter artists by creative field</span>
                  <select
                    value={artistCategory}
                    onChange={(event) => setArtistCategory(event.target.value)}
                  >
                    <option value="">All creative fields</option>
                    {artistCategories.map((category) => (
                      <option key={category} value={category}>{category}</option>
                    ))}
                  </select>
                </label>
                {(artistSearch || artistCategory) && (
                  <button
                    type="button"
                    onClick={() => {
                      setArtistSearch("");
                      setArtistCategory("");
                    }}
                  >
                    Clear filters
                  </button>
                )}
              </div>
              {!loadingArtists && !artistError && artists.length > 0 && (
                <p className="artist-search-count" aria-live="polite">
                  Showing {filteredArtists.length} of {artists.length} artists
                </p>
              )}

              {loadingArtists && (
                <p className="artist-status">Finding artists that fit your creative profile...</p>
              )}

              {artistError && (
                <p className="artist-error">{artistError}</p>
              )}

              {!loadingArtists && !artistError && artists.length === 0 && (
                <div className="artist-recommendation-empty">
                  <span aria-hidden="true">✦</span>
                  <h3>Your recommendations will grow with your profile</h3>
                  <p>
                    Add your creative field and skills to My Profile, or check back as
                    more artists join the community.
                  </p>
                  <button type="button" onClick={() => setActiveTab("My Profile")}>
                    Complete your profile
                  </button>
                </div>
              )}

              {!loadingArtists && !artistError && artists.length > 0 && filteredArtists.length === 0 && (
                <div className="artist-recommendation-empty">
                  <span aria-hidden="true">⌕</span>
                  <h3>No artists match those filters</h3>
                  <p>Try another name, skill, or creative field.</p>
                  <button
                    type="button"
                    onClick={() => {
                      setArtistSearch("");
                      setArtistCategory("");
                    }}
                  >
                    Show all artists
                  </button>
                </div>
              )}

              <div className="artist-grid">

                {filteredArtists.map((artist) => (

                  <div className="artist-card" key={artist._id}>

                    <div className="artist-cover">
                      ✦
                    </div>
<div className="artist-avatar-large">
  {artist.profilePic ? (
    <img
      src={artist.profilePic}
      alt={artist.name}
      className="artist-profile-image"
    />
  ) : (
    (artist.name || "A").charAt(0).toUpperCase()
  )}
</div>

                    <h3>{artist.name}</h3>

                    <p className="artist-category">
                      {artist.category}
                    </p>

                    <p className="artist-skills">
                      {Array.isArray(artist.skills) && artist.skills.length
                        ? artist.skills.slice(0, 3).join(" · ")
                        : "Creative artist"}
                    </p>

                    <p className="artist-recommendation-reason">
                      <span aria-hidden="true">✦</span>
                      {artist.recommendationReason || "Suggested for your creative journey"}
                    </p>

                    <button
                      type="button"
                      className="artist-profile-view-button"
                      onClick={() => openArtistProfile(artist)}
                    >
                      View profile
                    </button>

                    <button
                      type="button"
                      className="connect-button"
                      onClick={() =>
                        artist.requestReceived
                          ? setShowNotifications(true)
                          : requestFollow(artist._id)
                      }
                      disabled={artist.isFollowing || artist.requestSent}
                    >
                      {artist.isFollowing
                        ? "Following"
                        : artist.requestSent
                          ? "Request pending"
                          : artist.requestReceived
                            ? "Review follow request"
                            : "Request to follow"}
                    </button>
                    <button
                      className="message-button"
                     onClick={() => {
  openChat(artist);
  setActiveTab("Messages");
}}
                    >
                      Message
                    </button>

                  </div>

                ))}

              </div>

            </section>
          )}

          {/* MY CONNECTIONS */}

          {/* SKILL EXCHANGE */}

          {activeTab === "Skill Exchange" && (

            <section className="dashboard-content">

              <div className="welcome-banner skill-banner">
                <div>
                  <p>LEARN SOMETHING NEW</p>
                  <h1>Skills have no boundaries.</h1>
                  <span>
                    Teach what you know. Learn what you love.
                  </span>
                </div>

                <div className="banner-art">⇄</div>
              </div>

              <div className="section-heading">
                <div>
                  <h2>Find Your Skill Partner</h2>
                  <p>Connect with artists who can teach you something new.</p>
                </div>
              </div>

              <div className="skill-grid">

                <div className="skill-card">
                  <span>🎸</span>
                  <h3>Music Exchange</h3>
                  <p>Learn guitar, singing, music production and more.</p>
                  <button onClick={() => setActiveTab("Artist Recommendations")}>
                    Find Musicians →
                  </button>
                </div>

                <div className="skill-card">
                  <span>🎨</span>
                  <h3>Art Exchange</h3>
                  <p>Learn painting, sketching and digital illustration.</p>
                  <button onClick={() => setActiveTab("Artist Recommendations")}>
                    Find Artists →
                  </button>
                </div>

                <div className="skill-card">
                  <span>📸</span>
                  <h3>Photography Exchange</h3>
                  <p>Learn camera techniques and photo editing.</p>
                  <button onClick={() => setActiveTab("Artist Recommendations")}>
                    Find Photographers →
                  </button>
                </div>

                <div className="skill-card">
                  <span>💃</span>
                  <h3>Dance Exchange</h3>
                  <p>Explore dance styles and learn new moves.</p>
                  <button onClick={() => setActiveTab("Artist Recommendations")}>
                    Find Dancers →
                  </button>
                </div>

              </div>

              <div className="exchange-info">
                <h2>How Skill Exchange Works</h2>

                <div className="exchange-steps">

                  <div>
                    <span>01</span>
                    <h3>Find an Artist</h3>
                    <p>Discover people with skills you want to learn.</p>
                  </div>

                  <div>
                    <span>02</span>
                    <h3>Connect & Chat</h3>
                    <p>Discuss what you can teach each other.</p>
                  </div>

                  <div>
                    <span>03</span>
                    <h3>Start Learning</h3>
                    <p>Meet through video sessions and exchange skills.</p>
                  </div>

                </div>
              </div>

            </section>
          )}

          {/* VIDEO ROOMS */}

          {activeTab === "Video Rooms" && (

            <section className="dashboard-content">

              <div className="section-heading">
                <div>
                  <h2>Video Learning Rooms</h2>
                  <p>Learn together, create together.</p>
                </div>
              </div>

              <div className="video-feature">

                <div className="video-icon">▶</div>

                <h2>Learn Face to Face</h2>

                <p>
                  Connect with artists through live video sessions
                  and exchange your creative skills.
                </p>

                <button onClick={() => alert(
                  "Video calling will be activated after integrating WebRTC."
                )}>
                  Start Video Session →
                </button>

              </div>

              <div className="video-grid">

                <div className="video-card">
                  <span>🎸</span>
                  <h3>Music Practice Room</h3>
                  <p>Practice music with other musicians.</p>
                </div>

                <div className="video-card">
                  <span>🎨</span>
                  <h3>Creative Art Room</h3>
                  <p>Share drawing and painting techniques.</p>
                </div>

                <div className="video-card">
                  <span>💃</span>
                  <h3>Dance Learning Room</h3>
                  <p>Learn dance through live demonstrations.</p>
                </div>

              </div>

            </section>
          )}

          {activeTab === "AFA Reels" && (
            <VideoFeed
              type="reel"
              onViewCreator={openArtistProfile}
              onOpenStudio={() => setActiveTab("Creator Studio")}
            />
          )}

          {activeTab === "AFA Videos" && (
            <VideoFeed
              type="video"
              onViewCreator={openArtistProfile}
              onOpenStudio={() => setActiveTab("Creator Studio")}
            />
          )}

          {activeTab === "Creator Studio" && (
            <CreatorStudio
              onOpenFeed={(type) => setActiveTab(type === "reel" ? "AFA Reels" : "AFA Videos")}
            />
          )}

          {activeTab === "Projects" && (
            <Projects
              currentUserId={localStorage.getItem("userId")}
              socket={chatSocket}
            />
          )}

          {activeTab === "Moderation" && canModerate && <ModerationCenter />}

          {/* MESSAGES */}

          {activeTab === "Messages" && (

            <section className="dashboard-content">

              <div className="chat-container">

                <aside className="chat-sidebar" aria-label="Conversations">
                  <div className="chat-sidebar-heading">
                    <div>
                      <h3>Chats</h3>
                      <p>Your creative circle</p>
                    </div>
                    <span>{chatContacts.length}</span>
                  </div>

                  <label className="chat-search">
                    <span aria-hidden="true">⌕</span>
                    <input
                      type="search"
                      value={chatSearch}
                      onChange={(event) => setChatSearch(event.target.value)}
                      placeholder="Search artists"
                      aria-label="Search conversations"
                    />
                  </label>

                  <div className="chat-contact-list">
                    {chatContacts.length === 0 ? (
                      <div className="chat-empty">
                        <strong>Your chat circle is ready to grow.</strong>
                        <p>Follow an artist to start a direct conversation.</p>
                        <button
                          type="button"
                          onClick={() => setActiveTab("Artist Recommendations")}
                        >
                          Discover artists
                        </button>
                      </div>
                    ) : filteredChatContacts.length === 0 ? (
                      <p className="chat-empty-search">No artists match your search.</p>
                    ) : filteredChatContacts.map((artist) => {
                      const isOnline = onlineUsers.includes(artist._id);
                      return (
                        <button
                          key={artist._id}
                          className={
                            selectedArtistId === artist._id
                              ? "chat-contact selected-contact"
                              : "chat-contact"
                          }
                          onClick={() => openChat(artist)}
                          aria-current={selectedArtistId === artist._id ? "true" : undefined}
                        >
                          <span className="chat-contact-avatar">
                            {artist.profilePic ? (
                              <img src={artist.profilePic} alt="" />
                            ) : (
                              (artist.name || "A").charAt(0).toUpperCase()
                            )}
                            <span className={isOnline ? "chat-presence online" : "chat-presence"} />
                          </span>
                          <span className="chat-contact-copy">
                            <strong>{artist.name || "Artist"}</strong>
                            <span>{isOnline ? "Online now" : artist.category || "Artist"}</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </aside>

                <div className="chat-window">
                  <div className="chat-header">
                    <span className="chat-header-avatar">
                      {activeChatArtist?.profilePic ? (
                        <img src={activeChatArtist.profilePic} alt="" />
                      ) : (
                        (selectedChat || "✉").charAt(0).toUpperCase()
                      )}
                      {activeChatArtist && (
                        <span
                          className={
                            onlineUsers.includes(activeChatArtist._id)
                              ? "chat-presence online"
                              : "chat-presence"
                          }
                        />
                      )}
                    </span>
                    <div className="chat-header-copy">
                      <h3>{selectedChat || "Your messages"}</h3>
                      <p className="user-status">
                        {activeChatArtist
                          ? onlineUsers.includes(activeChatArtist._id)
                            ? "Online now"
                            : activeChatArtist.category || "Artist"
                          : "Select an artist to start a conversation"}
                      </p>
                    </div>
                    {activeChatArtist && (
                      <button
                        type="button"
                        className="chat-view-profile"
                        onClick={() => openArtistProfile(activeChatArtist)}
                      >
                        View profile
                      </button>
                    )}
                  </div>

                  <div className="chat-messages" aria-label="Conversation messages">
                    {chatLoading ? (
                      <div className="chat-state">
                        <span className="chat-state-mark">✦</span>
                        <p>Loading conversation...</p>
                      </div>
                    ) : !currentConversationId ? (
                      <div className="chat-state">
                        <span className="chat-state-mark">✉</span>
                        <h3>Your creative conversations</h3>
                        <p>Choose an artist from your circle to share ideas and messages.</p>
                      </div>
                    ) : messages.length === 0 ? (
                      <div className="chat-state">
                        <span className="chat-state-mark">✦</span>
                        <h3>Start the conversation</h3>
                        <p>Say hello and begin creating a connection.</p>
                      </div>
                    ) : (
                      messages.map((message, index) => {
                        const senderId =
                          typeof message.sender === "string"
                            ? message.sender
                            : message.sender?._id;
                        const isMyMessage =
                          senderId === localStorage.getItem("userId");

                        return (
                          <div
                            key={message._id || index}
                            className={`message ${
                              isMyMessage ? "my-message" : "other-message"
                            }`}
                          >
                            <div className="message-content">
                              <span>{message.text}</span>
                              <small className="message-time">
                                {message.createdAt
                                  ? new Date(message.createdAt).toLocaleTimeString([], {
                                      hour: "2-digit",
                                      minute: "2-digit",
                                    })
                                  : ""}
                              </small>
                            </div>
                          </div>
                        );
                      })
                    )}

                    {typingUser &&
                      typingUser !== localStorage.getItem("userId") && (
                        <div className="typing-indicator">
                          {chatContacts.find(
                            (artist) => artist._id === typingUser
                          )?.name || selectedChat} is typing…
                        </div>
                      )}

                    {chatError && !chatLoading && (
                      <p className="chat-error" role="alert">{chatError}</p>
                    )}
                    <div ref={chatMessagesEndRef} />
                  </div>

                  <form
                    className="chat-input"
                    onSubmit={(event) => {
                      event.preventDefault();
                      sendMessage();
                    }}
                  >
                    <input
                      value={chatText}
                      onChange={(event) => {
                        const value = event.target.value;
                        setChatText(value);
                        const activeSocket = socketRef.current;
                        if (!activeSocket || !currentConversationId) return;

                        if (typingTimer.current) clearTimeout(typingTimer.current);
                        activeSocket.emit("typing", {
                          conversationId: currentConversationId,
                          isTyping: Boolean(value.trim()),
                        });

                        if (value.trim()) {
                          const conversationId = currentConversationId;
                          typingTimer.current = setTimeout(() => {
                            activeSocket.emit("typing", {
                              conversationId,
                              isTyping: false,
                            });
                            typingTimer.current = null;
                          }, 1000);
                        }
                      }}
                      placeholder={
                        currentConversationId
                          ? `Message ${selectedChat}...`
                          : "Select an artist first"
                      }
                      aria-label="Write a message"
                      disabled={!currentConversationId || chatLoading}
                    />
                    <button
                      type="submit"
                      disabled={
                        !chatText.trim() ||
                        !currentConversationId ||
                        chatLoading ||
                        sendingMessage
                      }
                    >
                      {sendingMessage ? "Sending..." : "Send"}
                      {!sendingMessage && <span aria-hidden="true">→</span>}
                    </button>
                  </form>

                </div>

              </div>

            </section>
          )}

          {/* AI ASSISTANT */}

          {activeTab === "AI Assistant" && (

            <section className="dashboard-content">

              <div className="ai-container">

                <div className="ai-heading">
                  <span>✧</span>
                  <h1>AI Art Assistant</h1>
                  <p>
                    Your creative partner. Ask anything about art.
                  </p>
                </div>

                <div className="ai-chat">

                  {aiMessages.map((message, index) => (

                    <div
                      key={index}
                      className={
                        message.sender === "me"
                          ? "ai-message user-ai-message"
                          : "ai-message"
                      }
                    >
                      {message.sender === "ai" && <b>✧ AI Assistant</b>}
                      <p>{message.text}</p>
                    </div>

                  ))}

                </div>

                <div className="ai-input">

                  <input
                    value={aiQuestion}
                    onChange={(e) => setAiQuestion(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") askAI();
                    }}
                    placeholder="Ask something about music, art, dance..."
                  />

                  <button onClick={askAI} disabled={aiLoading || !aiQuestion.trim()}>
                    {aiLoading ? "Thinking..." : "Ask AI →"}
                  </button>

                </div>

                <p className="ai-note">
                  Powered by Gemini. Avoid sharing sensitive personal information.
                </p>

              </div>

            </section>
          )}

          {activeTab === "Artist Profile" && (
            <section className="dashboard-content artist-profile-page">
              <button
                type="button"
                className="artist-profile-back-button"
                onClick={() => setActiveTab(profileReturnTab)}
              >
                ← Back
              </button>

              {viewedArtistError && (
                <p className="artist-profile-error" role="alert">{viewedArtistError}</p>
              )}
              {viewedArtistLoading ? (
                <p className="artist-profile-placeholder">Loading artist profile...</p>
              ) : viewedArtist && (
                <div className="artist-profile-shell">
                  <div className="artist-profile-cover">
                    <div className="artist-profile-cover-copy">
                      <span>ALL FOR ART · CREATOR PROFILE</span>
                      <strong>{viewedArtist.name}'s creative space</strong>
                    </div>
                    <span className="artist-profile-cover-mark" aria-hidden="true">✦</span>
                  </div>

                  <div className="artist-profile-content">
                    <div className="artist-profile-heading">
                      <div className="artist-profile-avatar">
                        {viewedArtist.profilePic ? (
                          <img src={viewedArtist.profilePic} alt={`${viewedArtist.name} profile`} />
                        ) : (
                          (viewedArtist.name || "A").charAt(0).toUpperCase()
                        )}
                      </div>
                      <div className="artist-profile-identity">
                        <p className="artist-profile-kicker">ARTIST PROFILE</p>
                        <h1>{viewedArtist.name || "Artist"}</h1>
                        <p>{viewedArtist.category || "Creative artist"} <span>·</span> All For Art</p>
                      </div>
                    </div>

                    <div className="artist-safety-actions">
                      <ReportButton targetType="account" targetId={viewedArtist._id} />
                      <BlockButton
                        userId={viewedArtist._id}
                        onBlocked={() => {
                          setViewedArtist(null);
                          setViewedArtistId("");
                          setViewedArtistPosts([]);
                          setActiveTab(profileReturnTab);
                        }}
                      />
                    </div>

                    <div className="profile-follow-stats">
                      <div>
                        <strong>{viewedArtist.followersCount || 0}</strong>
                        <span>Followers</span>
                      </div>
                      <div>
                        <strong>{viewedArtist.followingCount || 0}</strong>
                        <span>Following</span>
                      </div>
                      <div>
                        <strong>{viewedArtistPostCount}</strong>
                        <span>Posts</span>
                      </div>
                    </div>

                    {(viewedArtist.bio?.trim() || viewedArtistSkills.length > 0) && (
                      <div className="artist-profile-social-bio">
                        {viewedArtist.bio?.trim() && (
                          <p className="artist-profile-bio">{viewedArtist.bio}</p>
                        )}
                        {viewedArtistSkills.length > 0 && (
                          <div className="artist-profile-skill-row">
                            <span className="artist-profile-skill-label">CREATIVE SKILLS</span>
                            <div className="artist-profile-skill-list">
                              {viewedArtistSkills.map((skill) => (
                                <span key={skill}>{skill}</span>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    <section className="artist-profile-posts">
                      <div className="artist-profile-section-heading">
                        <div>
                          <p className="artist-profile-kicker">CREATIVE JOURNEY</p>
                          <h2>
                            {viewedArtist.name}'s posts{" "}
                            <span className="artist-profile-post-count">{viewedArtistPostCount}</span>
                          </h2>
                        </div>
                      </div>
                      {viewedArtistPosts.length === 0 ? (
                        <div className="post-feed-empty">
                          <strong>No posts yet.</strong>
                          <p>New photos, videos, and updates from this artist will appear here.</p>
                        </div>
                      ) : (
                        <div className="artist-profile-post-grid">
                          {viewedArtistPosts.map((post) => (
                            <PostCard
                              key={post._id}
                              post={post}
                              isOwnPost={false}
                              onLike={likePost}
                              onDelete={deletePost}
                              onViewProfile={openArtistProfile}
                              onMessage={(artist) => {
                                openChat(artist);
                                setActiveTab("Messages");
                              }}
                            />
                          ))}
                        </div>
                      )}
                    </section>
                  </div>
                </div>
              )}
            </section>
          )}

          {/* MY PROFILE */}
{activeTab === "My Profile" && (
  <section className="dashboard-content artist-profile-page">
    <div className="artist-profile-shell">
      <div className="artist-profile-cover">
        <div className="artist-profile-cover-copy">
          <span>ALL FOR ART · CREATOR PROFILE</span>
          <strong>Your creative space</strong>
        </div>
        <span className="artist-profile-cover-mark" aria-hidden="true">✦</span>
      </div>

      <div className="artist-profile-content">
        <div className="artist-profile-heading">
          <div className="artist-profile-avatar">
            {profile.profilePic ? (
              <img src={profile.profilePic} alt={`${profile.name || "Artist"} profile`} />
            ) : (
              (profile.name || "A").charAt(0).toUpperCase()
            )}
          </div>
          <div className="artist-profile-identity">
            <p className="artist-profile-kicker">ARTIST PROFILE</p>
            <h1>{profile.name || "Your artist name"}</h1>
            <p>{profile.category || "Creative artist"} <span>·</span> All For Art</p>
          </div>
          {!isEditingProfile && (
            <button
              type="button"
              className="artist-profile-edit-button"
              onClick={() => {
                setProfileDraft(profile);
                setProfileFeedback(null);
                setIsEditingProfile(true);
              }}
            >
              Edit profile
            </button>
          )}
        </div>

        {profileFeedback && (
          <div
            className={`artist-profile-feedback ${profileFeedback.type}`}
            role={profileFeedback.type === "error" ? "alert" : "status"}
          >
            <span>{profileFeedback.message}</span>
            <button
              type="button"
              aria-label="Dismiss profile message"
              onClick={() => setProfileFeedback(null)}
            >
              ×
            </button>
          </div>
        )}

        {!isEditingProfile ? (
          <>
            {((profile.bio || "").trim() || profileSkills.length > 0) && (
              <div className="artist-profile-social-bio">
                {(profile.bio || "").trim() && (
                  <p className="artist-profile-bio">{profile.bio}</p>
                )}
                {profileSkills.length > 0 && (
                  <div className="artist-profile-skill-row">
                    <span className="artist-profile-skill-label">CREATIVE SKILLS</span>
                    <div className="artist-profile-skill-list">
                      {profileSkills.map((skill) => (
                        <span key={skill}>{skill}</span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="profile-follow-stats">
              <button type="button" onClick={fetchFollowers}>
                <strong>{followersCount}</strong>
                <span>Followers</span>
              </button>
              <button type="button" onClick={fetchFollowing}>
                <strong>{followingCount}</strong>
                <span>Following</span>
              </button>
              <button
                type="button"
                onClick={() => profilePostsSectionRef.current?.scrollIntoView({ behavior: "smooth" })}
              >
                <strong>{profilePostCount}</strong>
                <span>Posts</span>
              </button>
            </div>

            <BlockedAccounts />

            {showFollowList && (
              <div className="follow-list-container">
                <div className="follow-list-header">
                  <h3>{showFollowList}</h3>
                  <button
                    type="button"
                    aria-label={`Close ${showFollowList.toLowerCase()} list`}
                    onClick={() => setShowFollowList("")}
                  >
                    ×
                  </button>
                </div>
                {selectedProfileList.length === 0 ? (
                  <p>No {showFollowList.toLowerCase()} yet.</p>
                ) : (
                  selectedProfileList.map((artist) => (
                    <div className="follow-list-item" key={artist._id}>
                      <div className="artist-avatar-large">
                        {artist.profilePic ? (
                          <img src={artist.profilePic} alt={artist.name} className="artist-profile-image" />
                        ) : (
                          (artist.name || "A").charAt(0).toUpperCase()
                        )}
                      </div>
                      <div>
                        <button
                          type="button"
                          className="follow-list-profile-link"
                          onClick={() => openArtistProfile(artist)}
                        >
                          {artist.name}
                        </button>
                        <p>{artist.category || "Artist"}</p>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            <section className="artist-profile-posts" ref={profilePostsSectionRef}>
              <div className="artist-profile-section-heading">
                <div>
                  <p className="artist-profile-kicker">SHARE YOUR CREATIVE JOURNEY</p>
                  <h2>Your posts <span className="artist-profile-post-count">{profilePostCount}</span></h2>
                  <p>Publish updates, works in progress, photos, and short videos.</p>
                </div>
              </div>

              <PostComposer
                profile={profile}
                postText={postText}
                setPostText={setPostText}
                postMedia={postMedia}
                onSelectMedia={handlePostMedia}
                onRemoveMedia={() => {
                  setPostMedia(null);
                  setPostError("");
                }}
                onSubmit={createPost}
                posting={posting}
                error={postError}
              />

              {profilePostsError && <p className="post-feed-error" role="alert">{profilePostsError}</p>}
              {profilePostsLoading ? (
                <p className="post-feed-message">Loading your posts...</p>
              ) : profilePosts.length === 0 && !profilePostsError ? (
                <div className="post-feed-empty">
                  <strong>Your profile is ready for its first post.</strong>
                  <p>Add a photo, video, or a few words to show the community what you are creating.</p>
                </div>
              ) : profilePosts.length === 0 ? null : (
                <div className="artist-profile-post-grid">
                  {profilePosts.map((post) => (
                    <PostCard
                      key={post._id}
                      post={post}
                      isOwnPost
                      deleting={deletingPostId === post._id}
                      onLike={likePost}
                      onDelete={deletePost}
                      onViewProfile={openArtistProfile}
                    />
                  ))}
                </div>
              )}
            </section>
          </>
        ) : (
          <form className="artist-profile-editor" onSubmit={saveProfile}>
            <div className="artist-profile-section-heading">
              <div>
                <p className="artist-profile-kicker">PROFILE SETTINGS</p>
                <h2>Tell your creative story</h2>
                <p>Help artists understand your creative work and skills.</p>
              </div>
            </div>

            <div className="artist-profile-editor-grid">
              <div className="artist-profile-photo-editor">
                <div className="artist-profile-avatar editor-avatar">
                  {profileDraft.profilePic ? (
                    <img src={profileDraft.profilePic} alt="Profile preview" />
                  ) : (
                    (profileDraft.name || "A").charAt(0).toUpperCase()
                  )}
                </div>
                <label htmlFor="artist-profile-photo">Profile photo</label>
                <input
                  id="artist-profile-photo"
                  type="file"
                  accept="image/*"
                  onChange={handleProfileImage}
                />
                <small>JPG or PNG, up to 1 MB.</small>
              </div>

              <div className="artist-profile-form-fields">
                <label>
                  Artist name
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={profileDraft.name}
                    onChange={(event) =>
                      setProfileDraft((previous) => ({
                        ...previous,
                        name: event.target.value,
                      }))
                    }
                    placeholder="Your name or artist name"
                  />
                </label>
                <label>
                  Art form or category
                  <input
                    type="text"
                    required
                    maxLength={60}
                    value={profileDraft.category}
                    onChange={(event) =>
                      setProfileDraft((previous) => ({
                        ...previous,
                        category: event.target.value,
                      }))
                    }
                    placeholder="Painter, musician, dancer..."
                  />
                </label>
                <label>
                  Skills
                  <input
                    type="text"
                    maxLength={300}
                    value={profileDraft.skills}
                    onChange={(event) =>
                      setProfileDraft((previous) => ({
                        ...previous,
                        skills: event.target.value,
                      }))
                    }
                    placeholder="Separate skills with commas"
                  />
                </label>
              </div>
            </div>

            <label className="artist-profile-bio-field">
              About your creative journey
              <textarea
                maxLength={500}
                rows={5}
                value={profileDraft.bio}
                onChange={(event) =>
                  setProfileDraft((previous) => ({
                    ...previous,
                    bio: event.target.value,
                  }))
                }
                placeholder="What do you create or want to learn?"
              />
              <small>{profileDraft.bio.length}/500 characters</small>
            </label>

            <div className="artist-profile-editor-actions">
              <button
                type="button"
                className="profile-connections-view-all"
                onClick={() => {
                  setProfileDraft(profile);
                  setIsEditingProfile(false);
                  setProfileFeedback(null);
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="artist-profile-edit-button"
                disabled={savingProfile}
              >
                {savingProfile ? "Saving profile..." : "Save profile"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  </section>
)}
        </main>
      </div>
    );
  }

  // LOGIN AND SIGNUP PAGE - ORIGINAL DESIGN
  

  return (
    <div className="main-container">

      <section className="left-section">

        <div className="brand">
          ALL FOR ART<span>.</span>
        </div>

        <div className="hero-content">

          <p className="eyebrow">A COMMUNITY FOR CREATORS</p>

          <h1>
            Create.
            <br />
            Connect.
            <br />
            Collaborate.
          </h1>

          <p className="hero-description">
            Your talent deserves a stage.
            Discover artists, share your skills and create
            something extraordinary together.
          </p>

          <p className="artist-tags-label">CREATIVE DISCIPLINES</p>
          <div className="artist-tags" aria-label="Creative disciplines">
            <span>
              <span className="artist-tag-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none">
                  <path d="M9 18V5l12-2v13" />
                  <circle cx="6" cy="18" r="3" />
                  <circle cx="18" cy="16" r="3" />
                </svg>
              </span>
              <span className="artist-tag-label">Music &amp; sound</span>
            </span>
            <span>
              <span className="artist-tag-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none">
                  <path d="M12 3a9 9 0 1 0 0 18h1.2a1.8 1.8 0 0 0 1.3-3.1 1.7 1.7 0 0 1 1.2-2.9H17a4 4 0 0 0 4-4c0-4.4-4-8-9-8Z" />
                  <circle cx="7.5" cy="11" r="1" />
                  <circle cx="10" cy="7.5" r="1" />
                  <circle cx="14" cy="7.5" r="1" />
                </svg>
              </span>
              <span className="artist-tag-label">Visual arts</span>
            </span>
            <span>
              <span className="artist-tag-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none">
                  <path d="M4 8h3l1.5-2h7L17 8h3v11H4V8Z" />
                  <circle cx="12" cy="13.5" r="3.5" />
                  <path d="M17.5 10.5h.01" />
                </svg>
              </span>
              <span className="artist-tag-label">Photography</span>
            </span>
            <span>
              <span className="artist-tag-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none">
                  <circle cx="12" cy="5" r="2" />
                  <path d="m10.5 9 3 1 2.5 3m-6-4-2 4-3 2m5-2 2 4-1 4m1-8 4 1 2 3" />
                </svg>
              </span>
              <span className="artist-tag-label">Dance &amp; movement</span>
            </span>
          </div>

        </div>

        <p className="footer-text">
          WHERE EVERY ARTIST BELONGS.
        </p>

      </section>

      <section className="right-section">

        <div className="auth-card">

          <div className="mobile-brand">
            ALL FOR ART<span>.</span>
          </div>

          <p className="small-heading">YOUR CREATIVE COMMUNITY</p>

          <h2>
            {mode === "signup" ? "Join the community." : "Welcome back."}
          </h2>

          <p className="subheading">
            {mode === "signup"
              ? "Create an account with email and password, or continue with Google or Apple."
              : "Sign in to continue your creative journey."}
          </p>

          <div className="auth-tabs">

            <button
              className={mode === "login" ? "selected" : ""}
              type="button"
              onClick={() => changeAuthMode("login")}
            >
              Login
            </button>

            <button
              className={mode === "signup" ? "selected" : ""}
              type="button"
              onClick={() => changeAuthMode("signup")}
            >
              Sign Up
            </button>

          </div>

          <form onSubmit={handleLogin}>

            {mode === "signup" && (
              <>
                <label>Full Name</label>
                <input
                  name="name"
                  type="text"
                  placeholder="Your full name"
                  value={form.name}
                  onChange={handleChange}
                  required
                  disabled={Boolean(authBusy)}
                />
                <label>Choose Your Art Category</label>
                <select
                  name="category"
                  value={form.category}
                  onChange={handleChange}
                  required
                  disabled={Boolean(authBusy)}
                >
                  <option value="">Select your category</option>
                  <option>Singer / Musician</option>
                  <option>Dancer</option>
                  <option>Painter / Visual Artist</option>
                  <option>Photographer</option>
                  <option>Actor</option>
                  <option>Writer</option>
                  <option>Filmmaker</option>
                  <option>Music Producer</option>
                  <option>Other</option>
                </select>
              </>
            )}

            <label>Email Address</label>

            <input
              name="email"
              type="email"
              placeholder="you@example.com"
              value={form.email}
              onChange={handleChange}
              autoComplete="email"
              required
              disabled={Boolean(authBusy)}
            />

            <label>Password</label>

            <div className="password-field">
              <input
                name="password"
                type={showPassword ? "text" : "password"}
                placeholder={mode === "signup" ? "Create a password" : "Enter your password"}
                value={form.password}
                onChange={handleChange}
                minLength={mode === "signup" ? 8 : undefined}
                autoComplete={mode === "signup" ? "new-password" : "current-password"}
                required
                disabled={Boolean(authBusy)}
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
              >
                {showPassword ? "Hide" : "Show"}
              </button>
            </div>

            {mode === "login" && (
              <div className="forgot">
                <a href="#forgot">Forgot password?</a>
              </div>
            )}

            <button className="primary-btn" type="submit" disabled={Boolean(authBusy)}>
              {authBusy === "signup"
                ? "Creating account..."
                : authBusy === "login"
                  ? "Signing in..."
                  : mode === "signup" ? "Create Account →" : "Login →"}
            </button>

          </form>

          {authFeedback && (
            <p
              className={`auth-feedback ${authFeedback.type}`}
              role={authFeedback.type === "error" ? "alert" : "status"}
            >
              {authFeedback.message}
            </p>
          )}

          <div className="separator">
            <span>OR</span>
          </div>

          <div className="social-auth-buttons">
            <GoogleSignInButton
              mode={mode}
              disabled={Boolean(authBusy)}
              onCredential={(credential) => completeSocialAuthentication("google", credential)}
              onUnavailable={(message) => setAuthFeedback({ type: "error", message })}
            />
            <button
              className="apple-btn"
              type="button"
              disabled={Boolean(authBusy)}
              onClick={handleAppleSignIn}
            >
              {authBusy === "apple" ? "Connecting to Apple..." : "Continue with Apple"}
            </button>
          </div>

          {mode === "signup" && (
            <p className="social-auth-hint">
              New Google or Apple accounts also need your artist category above.
            </p>
          )}

          {authBusy === "google" && (
            <p className="auth-feedback" role="status">Connecting to Google...</p>
          )}

          {authBusy === "apple" && (
            <p className="auth-feedback" role="status">Connecting to Apple...</p>
          )}

          <p className="switch-text">

            {mode === "signup"
              ? "Already have an account?"
              : "Don't have an account?"}

            <button
              type="button"
              onClick={() => changeAuthMode(mode === "signup" ? "login" : "signup")}
            >
              {mode === "signup" ? " Login" : " Sign Up"}
            </button>

          </p>

          <p className="terms">
            By continuing, you agree to our Terms & Privacy Policy.
          </p>

        </div>
      </section>

    </div>
  );
}

export default App;