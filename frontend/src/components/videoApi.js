export const VIDEO_API_URL =
  `${import.meta.env.VITE_API_URL || "http://localhost:5000/api"}/videos`;

export const videoRequest = async (path, { method = "GET", body, signal } = {}) => {
  const response = await fetch(`${VIDEO_API_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${localStorage.getItem("token")}`,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    ...(signal ? { signal } : {}),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || "The video request failed.");
  return data;
};
