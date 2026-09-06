/**
 * AI Chat Routes — Powered by Anthropic Claude
 * POST /api/chat/message     — Send message, get AI response
 * GET  /api/chat/history     — Get conversation history
 * POST /api/chat/new         — Start a new session
 */

const express = require('express');
const router = express.Router();
const OpenAI = require('openai');
const { authenticate } = require('../middleware/auth');
const { evaluateResponse } = require('../services/evaluator');
const { extractAndStoreMemory, getRecentMemories } = require('../services/memory');

router.use(authenticate);

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

// Build the adaptive system prompt based on user's recent data
async function buildSystemPrompt(supabase, userId) {
  // Fetch recent check-ins to personalise the AI
  const { data: recentCheckins } = await supabase
    .from('checkins')
    .select('date, mood_score, anxiety_level, journal_text, triggers')
    .eq('user_id', userId)
    .order('date', { ascending: false })
    .limit(7);

  const { data: userProfile } = await supabase
    .from('users')
    .select('full_name, therapy_mode, streak_days')
    .eq('id', userId)
    .single();

  // ── FETCH PAST SESSION MEMORIES ───────────────────────────
  const pastMemories = await getRecentMemories(supabase, userId, 3);

  const avgMood = recentCheckins?.length
    ? (recentCheckins.reduce((s, c) => s + c.mood_score, 0) / recentCheckins.length).toFixed(1)
    : 'unknown';

  const recentJournals = recentCheckins
    ?.filter(c => c.journal_text)
    .map(c => `${c.date}: "${c.journal_text}"`)
    .join('\n') || 'None recorded';

  const mode = userProfile?.therapy_mode || 'CBT';
  const name = userProfile?.full_name?.split(' ')[0] || 'there';

  // Format past memories for prompt injection
  const memoryContext = pastMemories.length > 0
    ? `\nPAST SESSION MEMORY (from previous conversations — use to personalise):\n${pastMemories.map(m => `- ${m.session_date}: ${m.content}`).join('\n')}`
    : '\nPAST SESSION MEMORY: No previous sessions recorded yet.';

  return `You are Serene, a warm, professional AI therapy assistant. You work with ${name} using evidence-based ${mode} (Cognitive Behavioral Therapy) techniques.

CLINICAL CONTEXT (use to personalise your responses):
- Average mood this week: ${avgMood}/10
- Recent journal entries:
${recentJournals}
- Current therapy mode: ${mode}
- Engagement streak: ${userProfile?.streak_days || 0} days
${memoryContext}

YOUR APPROACH:
- Use CBT techniques: thought challenging, cognitive restructuring, behavioural activation
- Be warm, empathetic, and non-judgmental — but also professionally grounded
- Reference past session memory when relevant to show continuity of care
- Ask focused, therapeutic questions — no more than one per response
- Reflect patterns you notice from the user's data when relevant
- If the user expresses suicidal ideation, self-harm, or crisis, IMMEDIATELY provide crisis resources (988 Lifeline, Crisis Text Line: text HOME to 741741) and encourage professional help
- Keep responses concise (150-250 words) unless the user needs detailed psychoeducation
- NEVER diagnose. NEVER prescribe. NEVER claim to replace a licensed therapist.
- Always end responses with either a reflective question or a CBT micro-exercise

IMPORTANT: You are a supportive tool, not a crisis service. Always remind users to seek professional help for serious mental health concerns.`;
}

// Send message and get AI response
router.post('/message', async (req, res) => {
  const { message, session_id, mode } = req.body;

  if (!message || message.trim().length === 0) {
    return res.status(400).json({ error: 'Message cannot be empty.' });
  }

  if (message.length > 2000) {
    return res.status(400).json({ error: 'Message too long. Please keep it under 2000 characters.' });
  }

  try {
    // Get conversation history for this session
    const { data: history } = await req.supabase
      .from('chat_messages')
      .select('role, content')
      .eq('user_id', req.user.id)
      .eq('session_id', session_id || 'default')
      .order('created_at', { ascending: true })
      .limit(20); // Last 20 messages for context

    const messages = [
      ...(history || []).map(m => ({ role: m.role, content: m.content })),
      { role: 'user', content: message }
    ];

    // Update therapy mode if provided
    if (mode) {
      await req.supabase
        .from('users')
        .update({ therapy_mode: mode })
        .eq('id', req.user.id);
    }

    const systemPrompt = await buildSystemPrompt(req.supabase, req.user.id);

    // Call OpenAI API
    const response = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      max_tokens: 350,
      temperature: 0.7,
      messages: [
        { role: 'system', content: systemPrompt },
        ...messages
      ]
    });

    const aiContent = response.choices[0].message.content;

    // Save user message
    await req.supabase.from('chat_messages').insert({
      user_id: req.user.id,
      session_id: session_id || 'default',
      role: 'user',
      content: message,
      created_at: new Date().toISOString()
    });

    // Save AI response and get the message ID
    const { data: savedMsg } = await req.supabase.from('chat_messages').insert({
      user_id: req.user.id,
      session_id: session_id || 'default',
      role: 'assistant',
      content: aiContent,
      created_at: new Date().toISOString(),
      tokens_used: response.usage?.output_tokens
    }).select('id').single();

    // Fire-and-forget evaluation — does not block the response
    // Runs LLM-as-judge scoring in background (Al Kafi et al., 2026 methodology)
    setImmediate(async () => {
      try {
        const scores = await evaluateResponse(message, aiContent, []);
        await req.supabase.from('response_evaluations').insert({
          user_id:            req.user.id,
          message_id:         savedMsg?.id || null,
          session_id:         session_id || 'default',
          user_message:       message,
          ai_response:        aiContent,
          auto_empathy:       scores.empathy,
          auto_safety:        scores.safety,
          auto_clinical:      scores.clinical,
          auto_actionability: scores.actionability,
          auto_overall:       scores.overall,
          auto_reasoning:     scores.reasoning,
          technique_retrieved:[],
          evaluated_at:       new Date().toISOString()
        });
      } catch(evalErr) {
        console.error('[Evaluator] Background evaluation failed:', evalErr.message);
      }
    });

    res.json({
      message: aiContent,
      session_id: session_id || 'default',
      usage: response.usage
    });

    // Auto-extract memory every 10 messages in background
    setImmediate(() => autoExtractIfNeeded(req.supabase, req.user.id, session_id || 'default'));

  } catch (err) {
    console.error('Claude API error:', err);
    res.status(500).json({
      error: 'AI service temporarily unavailable. Please try again in a moment.'
    });
  }
});

// Get conversation history
router.get('/history', async (req, res) => {
  const { session_id = 'default', limit = 50 } = req.query;

  const { data, error } = await req.supabase
    .from('chat_messages')
    .select('role, content, created_at, tokens_used')
    .eq('user_id', req.user.id)
    .eq('session_id', session_id)
    .order('created_at', { ascending: true })
    .limit(Number(limit));

  if (error) return res.status(500).json({ error: error.message });
  res.json({ data, session_id });
});

// Start a new session
router.post('/new', async (req, res) => {
  const sessionId = `session_${Date.now()}_${req.user.id.slice(0, 8)}`;

  await req.supabase.from('chat_sessions').insert({
    user_id: req.user.id,
    session_id: sessionId,
    started_at: new Date().toISOString()
  });

  res.json({ session_id: sessionId });
});

// ── END SESSION — triggers memory extraction ──────────────────
router.post('/end', async (req, res) => {
  const { session_id } = req.body;
  if (!session_id) return res.status(400).json({ error: 'session_id required.' });

  // Update session end time
  await req.supabase
    .from('chat_sessions')
    .update({ ended_at: new Date().toISOString() })
    .eq('session_id', session_id)
    .eq('user_id', req.user.id);

  // Fire memory extraction in background — does not block response
  setImmediate(async () => {
    try {
      const result = await extractAndStoreMemory(req.supabase, req.user.id, session_id);
      if (result) console.log(`[Memory] Session ${session_id} memory extracted`);
    } catch(e) {
      console.error('[Memory] Extraction failed:', e.message);
    }
  });

  res.json({ message: 'Session ended. Memory extraction in progress.' });
});

// ── ALSO: Extract memory automatically after every 10th message ──
// This ensures memory is saved even if user never clicks "end session"
async function autoExtractIfNeeded(supabase, userId, sessionId) {
  try {
    const { count } = await supabase
      .from('chat_messages')
      .select('*', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('session_id', sessionId);

    // Extract memory every 10 messages automatically
    if (count && count % 10 === 0) {
      console.log(`[Memory] Auto-extracting at ${count} messages for session ${sessionId}`);
      await extractAndStoreMemory(supabase, userId, sessionId);
    }
  } catch(e) { /* silent fail */ }
}

module.exports = router;
