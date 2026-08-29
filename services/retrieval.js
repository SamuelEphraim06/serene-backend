/**
 * ============================================================
 *  Retrieval Service — RAG Pipeline
 *
 *  Given a user message, this service:
 *    1. Embeds the message into a vector
 *    2. Searches clinical_knowledge for relevant CBT techniques
 *    3. Searches user_memory for relevant personal history
 *    4. Returns both for injection into the Claude system prompt
 *
 *  If OpenAI key is not set, returns empty arrays.
 *  The chat route handles this gracefully with a fallback prompt.
 *
 *  Tables used (defined in schema.sql):
 *    - public.clinical_knowledge  (populated by ingest script)
 *    - public.user_memory         (populated after each session)
 * ============================================================
 */

const { getEmbedding } = require('./embeddings');

/**
 * retrieveContext(userMessage, userId, supabase)
 *
 * @param {string} userMessage    — the user's latest message
 * @param {string} userId         — UUID from Supabase auth
 * @param {object} supabase       — Supabase client (from req.supabase)
 * @returns {{ clinicalContext: [], userMemory: [] }}
 */
async function retrieveContext(userMessage, userId, supabase) {
  // Generate embedding for the message
  const embedding = await getEmbedding(userMessage);

  // RAG disabled — return empty context, chat still works
  if (!embedding) {
    return { clinicalContext: [], userMemory: [] };
  }

  // Run both retrievals in parallel for speed
  const [clinicalResult, memoryResult] = await Promise.allSettled([
    supabase.rpc('match_clinical_knowledge', {
      query_embedding: embedding,
      match_threshold: 0.70,  // Minimum similarity score (0–1)
      match_count:     3      // Max 3 clinical chunks per message
    }),
    supabase.rpc('match_user_memory', {
      query_embedding:  embedding,
      user_id_input:    userId,
      match_threshold:  0.68, // Slightly lower — personal context is often vaguer
      match_count:      4     // Max 4 memory chunks per message
    })
  ]);

  // Extract results safely — log errors but don't crash
  const clinicalContext = clinicalResult.status === 'fulfilled'
    ? (clinicalResult.value.data || [])
    : (console.error('[RAG] Clinical retrieval failed:', clinicalResult.reason?.message), []);

  const userMemory = memoryResult.status === 'fulfilled'
    ? (memoryResult.value.data || [])
    : (console.error('[RAG] Memory retrieval failed:', memoryResult.reason?.message), []);

  return { clinicalContext, userMemory };
}

module.exports = { retrieveContext };
