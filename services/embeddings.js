/**
 * ============================================================
 *  Embeddings Service
 *
 *  Converts text into a 1536-dimension vector using
 *  OpenAI text-embedding-3-small.
 *
 *  Cost: ~$0.02 per 1 million tokens (essentially free)
 *  Speed: ~200ms per call
 *
 *  If OPENAI_API_KEY is not set, returns null and the
 *  calling service degrades gracefully (RAG disabled,
 *  chat still works via standard system prompt).
 * ============================================================
 */

const OpenAI = require('openai');

// Only initialise if key exists
const openai = process.env.OPENAI_API_KEY
  ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
  : null;

/**
 * getEmbedding(text)
 * Converts a string into a vector for semantic search.
 *
 * @param {string} text — the text to embed
 * @returns {number[]|null} — 1536-dim vector or null if RAG disabled
 */
async function getEmbedding(text) {
  // RAG disabled — no key set
  if (!openai) return null;

  // Sanitise: collapse newlines, hard cap at 8000 chars
  const cleaned = text
    .replace(/\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 8000);

  if (!cleaned) return null;

  const response = await openai.embeddings.create({
    model: 'text-embedding-3-small',
    input: cleaned
  });

  return response.data[0].embedding;
}

module.exports = { getEmbedding };
