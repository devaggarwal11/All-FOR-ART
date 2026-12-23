const express = require("express");
const { GoogleGenAI } = require("@google/genai");
const auth = require("../middleware/authMiddleware");

const router = express.Router();
const maxHistoryLength = 8;
const maxMessageLength = 4000;

router.post("/chat", auth, async (req, res) => {
  const { messages } = req.body;

  if (!Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({ message: "Send at least one chat message." });
  }

  const history = messages.slice(-maxHistoryLength);
  const validMessages = history.every(
    (message) =>
      message &&
      ["user", "model"].includes(message.role) &&
      typeof message.text === "string" &&
      message.text.trim().length > 0 &&
      message.text.length <= maxMessageLength
  );

  if (!validMessages || history[history.length - 1].role !== "user") {
    return res.status(400).json({ message: "The chat history is invalid." });
  }

  if (!process.env.GEMINI_API_KEY) {
    return res.status(503).json({
      message: "Gemini is not configured. Add GEMINI_API_KEY to backend/.env and restart the backend.",
    });
  }

  try {
    const ai = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: { apiVersion: "v1beta" },
    });
    const interaction = await ai.interactions.create({
      model: process.env.GEMINI_MODEL || "gemini-flash-lite-latest",
      system_instruction:
        "You are All For Art's creative assistant. Help artists with music, visual art, dance, photography, writing, filmmaking, creative practice, portfolios, and collaboration. Be warm, clear, and practical. Reply in the language the user uses. Do not claim to have seen the user's work unless they provide it.",
      input: history.map((message) => ({
        type: message.role === "user" ? "user_input" : "model_output",
        content: [{ type: "text", text: message.text.trim() }],
      })),
      generation_config: { max_output_tokens: 256, thinking_level: "minimal" },
      store: false,
    });

    const reply = interaction.output_text?.trim();
    if (!reply) {
      return res.status(502).json({ message: "Gemini returned an empty response. Please try again." });
    }

    res.json({ reply });
  } catch (error) {
    console.error("Gemini request failed:", error.message);
    res.status(502).json({
      message: "Gemini could not answer. Check your API key, model access, or Google AI usage limits.",
    });
  }
});

module.exports = router;
