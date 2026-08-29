/**
 * ============================================================
 *  Thought Record Routes — CBT Cognitive Restructuring
 *
 *  POST /api/thoughts              — Save a new thought record
 *  GET  /api/thoughts              — Get all thought records (paginated)
 *  GET  /api/thoughts/:id          — Get one thought record
 *  POST /api/thoughts/:id/analyze  — Get AI analysis of cognitive distortions
 * ============================================================
 */

const express   = require('express');
const router    = express.Router();
const OpenAI = require('openai');
const { authenticate } = require('../middleware/auth');

router.use(authenticate);

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

// ── SAVE THOUGHT RECORD ───────────────────────────────────────
router.post('/', async (req, res) => {
  const {
    situation,
    automatic_thoughts,
    emotions,
    emotion_intensity,
    evidence_for,
    evidence_against,
    balanced_response
  } = req.body;

  if (!situation || !situation.trim()) {
    return res.status(400).json({ error: 'Situation is required.' });
  }
  if (!automatic_thoughts || !automatic_thoughts.trim()) {
    return res.status(400).json({ error: 'Automatic thoughts are required.' });
  }

  if (emotion_intensity !== undefined && emotion_intensity !== null) {
    const intensity = Number(emotion_intensity);
    if (isNaN(intensity) || intensity < 1 || intensity > 10) {
      return res.status(400).json({ error: 'emotion_intensity must be between 1 and 10.' });
    }
  }

  const { data, error } = await req.supabase
    .from('thought_records')
    .insert({
      user_id:            req.user.id,
      situation:          situation.trim(),
      automatic_thoughts: automatic_thoughts.trim(),
      emotions:           Array.isArray(emotions) ? emotions : [],
      emotion_intensity:  emotion_intensity ?? null,
      evidence_for:       evidence_for      ?? null,
      evidence_against:   evidence_against  ?? null,
      balanced_response:  balanced_response ?? null,
      created_at:         new Date().toISOString()
    })
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json({ data, message: 'Thought record saved.' });
});

// ── GET ALL (paginated) ───────────────────────────────────────
router.get('/', async (req, res) => {
  const page  = Math.max(1, parseInt(req.query.page)  || 1);
  const limit = Math.min(100, parseInt(req.query.limit) || 20);
  const offset = (page - 1) * limit;

  const { data, error, count } = await req.supabase
    .from('thought_records')
    .select('*', { count: 'exact' })
    .eq('user_id', req.user.id)
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1);

  if (error) return res.status(500).json({ error: error.message });

  res.json({
    data,
    pagination: { page, limit, total: count, pages: Math.ceil(count / limit) }
  });
});

// ── GET ONE ────────────────────────────────────────────────────
router.get('/:id', async (req, res) => {
  const { data, error } = await req.supabase
    .from('thought_records')
    .select('*')
    .eq('id', req.params.id)
    .eq('user_id', req.user.id)
    .single();

  if (error || !data) return res.status(404).json({ error: 'Thought record not found.' });
  res.json({ data });
});

// ── AI ANALYSIS ────────────────────────────────────────────────
router.post('/:id/analyze', async (req, res) => {
  const { data: record, error } = await req.supabase
    .from('thought_records')
    .select('*')
    .eq('id', req.params.id)
    .eq('user_id', req.user.id)
    .single();

  if (error || !record) {
    return res.status(404).json({ error: 'Thought record not found.' });
  }

  try {
    const response = await openai.chat.completions.create({
      model:      'gpt-4o-mini',
      max_tokens: 400,
      messages: [{
        role: 'user',
        content: `You are a CBT assistant analysing a thought record. Be compassionate, specific, and clinically grounded — never dismissive or generic.

THOUGHT RECORD:
Situation: ${record.situation}
Automatic Thought: ${record.automatic_thoughts}
Emotions: ${record.emotions?.join(', ') || 'Not specified'}
Intensity: ${record.emotion_intensity || 'Not specified'}/10
Evidence For: ${record.evidence_for || 'Not provided'}
Evidence Against: ${record.evidence_against || 'Not provided'}
Balanced Response: ${record.balanced_response || 'Not yet written'}

Provide, in this order:
1. Name the specific cognitive distortion(s) present (e.g. catastrophizing, all-or-nothing thinking, mind reading) — be precise, not vague
2. One brief, warm, non-judgmental reflection on the pattern
3. One specific, actionable technique to work on it
4. If no balanced response was written, suggest one

Keep the entire response under 220 words. Write like a thoughtful clinician, not a textbook.`
      }]
    });

    const analysis = response.choices[0].message.content;

    await req.supabase
      .from('thought_records')
      .update({ ai_analysis: analysis, analyzed_at: new Date().toISOString() })
      .eq('id', record.id);

    res.json({ analysis });

  } catch (err) {
    console.error('[Thoughts] Analysis error:', err.message);
    res.status(500).json({ error: 'AI analysis is temporarily unavailable. Please try again shortly.' });
  }
});

module.exports = router;
