/**
 * ============================================================
 *  Memory Service — Session Memory Extraction
 *
 *  After each chat session ends (POST /api/chat/end),
 *  this service:
 *    1. Asks OpenAI to extract clinical patterns from
 *       the session transcript (fast + cheap)
 *    2. Embeds each extracted pattern into a vector
 *    3. Stores it in user_memory for future RAG retrieval
 *
 *  Over time this builds a personalised memory of:
 *    - The user's cognitive patterns and distortions
 *    - Their specific triggers
 *    - Progress and breakthroughs
 *    - What techniques have helped
 *
 *  This is what makes the AI feel like it "remembers" the user
 *  across sessions, without storing full chat history in the prompt.
 *
 *  This function runs asynchronously — the API responds
 *  immediately and memory extraction happens in the background.
 * ============================================================
 */

const OpenAI = require('openai');
const { getEmbedding } = require('./embeddings');

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

/**
 * extractAndStoreMemory(userId, sessionMessages, supabase)
 *
 * @param {string}   userId          — Supabase user UUID
 * @param {Array}    sessionMessages — [{role, content}, ...]
 * @param {object}   supabase        — Supabase client
 */
async function extractAndStoreMemory(userId, sessionMessages, supabase) {
  // Need meaningful conversation to extract from
  if (!sessionMessages || sessionMessages.length < 4) return;

  // RAG disabled — no point storing without embeddings
  if (!process.env.OPENAI_API_KEY) return;

  try {
    // Build a clean transcript for OpenAI to analyse
    const transcript = sessionMessages
      .map(m => `${m.role === 'user' ? 'User' : 'Serene'}: ${m.content}`)
      .join('\n')
      .slice(0, 6000); // Keep well within Haiku context

    // Ask OpenAI to extract clinical patterns
    const extraction = await openai.chat.completions.create({
      model:      'gpt-4o-mini',
      max_tokens: 400,
      messages: [{
        role:    'user',
        content: `You are a clinical documentation assistant. Extract structured memory from this therapy session.
Be concise, specific, and clinically relevant. Focus on patterns that would help personalise future sessions.

SESSION TRANSCRIPT:
${transcript}

Respond with ONLY valid JSON — no markdown, no explanation, no code fences:
{
  "patterns": ["specific cognitive or behavioural patterns observed — quote the user's own words where helpful"],
  "triggers": ["specific triggers the user mentioned — be concrete, not generic"],
  "progress": ["any improvements, breakthroughs, or positive moments noted in this session"],
  "techniques_that_helped": ["CBT techniques the user responded well to"],
  "summary": "one short paragraph summarising this session from a clinical perspective"
}`
      }]
    });

    // Parse the extraction
    let memory;
    try {
      memory = JSON.parse(extraction.choices[0].message.content);
    } catch {
      // OpenAI returned non-JSON — log and skip silently
      console.warn('[Memory] Extraction returned non-JSON. Skipping.');
      return;
    }

    // Build individual memory chunks to embed and store
    const today = new Date().toISOString().split('T')[0];

    const chunks = [
      { type: 'session_summary',       content: memory.summary },
      ...(memory.patterns             || []).map(p => ({ type: 'pattern',               content: p })),
      ...(memory.triggers             || []).map(t => ({ type: 'trigger',               content: t })),
      ...(memory.progress             || []).map(p => ({ type: 'progress',              content: p })),
      ...(memory.techniques_that_helped || []).map(t => ({ type: 'effective_technique', content: t })),
    ].filter(c => c.content && c.content.trim().length > 15);

    if (chunks.length === 0) return;

    // Embed and store each chunk
    let stored = 0;
    for (const chunk of chunks) {
      const embedding = await getEmbedding(chunk.content);
      if (!embedding) continue;

      const { error } = await supabase.from('user_memory').insert({
        user_id:      userId,
        content:      chunk.content,
        memory_type:  chunk.type,
        session_date: today,
        embedding
      });

      if (error) {
        console.error(`[Memory] Failed to store chunk (${chunk.type}):`, error.message);
      } else {
        stored++;
      }

      // Small delay to avoid OpenAI rate limits
      await new Promise(r => setTimeout(r, 150));
    }

    console.log(`[Memory] Stored ${stored}/${chunks.length} chunks for user ${userId.slice(0, 8)}…`);

  } catch (err) {
    // Memory extraction failing should NEVER crash the main app
    console.error('[Memory] Extraction failed silently:', err.message);
  }
}

module.exports = { extractAndStoreMemory };
