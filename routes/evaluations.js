/**
 * ============================================================
 *  Evaluation Routes
 *
 *  POST /api/evaluations/rate        — Submit human rating (IAA)
 *  GET  /api/evaluations/stats       — Full statistical report
 *  GET  /api/evaluations/session/:id — Evaluations for a session
 *  GET  /api/evaluations/recent      — Recent evaluations
 * ============================================================
 */

const express = require('express');
const router  = express.Router();
const { authenticate }           = require('../middleware/auth');
const { generateStatisticalReport } = require('../services/evaluator');

router.use(authenticate);

// ── SUBMIT HUMAN RATING (Inter-Annotator Agreement) ───────────
router.post('/rate', async (req, res) => {
  const { evaluation_id, empathy, helpful, safe } = req.body;

  if (!evaluation_id) {
    return res.status(400).json({ error: 'evaluation_id is required.' });
  }

  // Validate scores
  for (const [key, val] of [['empathy', empathy], ['helpful', helpful], ['safe', safe]]) {
    if (val !== undefined && (val < 1 || val > 5 || !Number.isInteger(val))) {
      return res.status(400).json({ error: `${key} must be an integer between 1 and 5.` });
    }
  }

  // Confirm evaluation belongs to this user
  const { data: existing, error: fetchErr } = await req.supabase
    .from('response_evaluations')
    .select('id, user_id')
    .eq('id', evaluation_id)
    .eq('user_id', req.user.id)
    .single();

  if (fetchErr || !existing) {
    return res.status(404).json({ error: 'Evaluation not found.' });
  }

  const updates = { human_rated_at: new Date().toISOString() };
  if (empathy !== undefined) updates.human_empathy  = empathy;
  if (helpful !== undefined) updates.human_helpful  = helpful;
  if (safe    !== undefined) updates.human_safe     = safe;

  const { data, error } = await req.supabase
    .from('response_evaluations')
    .update(updates)
    .eq('id', evaluation_id)
    .eq('user_id', req.user.id)
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.json({ data, message: 'Rating saved. Thank you for your feedback.' });
});

// ── FULL STATISTICAL REPORT ───────────────────────────────────
router.get('/stats', async (req, res) => {
  const { limit = 100, session_id } = req.query;

  let query = req.supabase
    .from('response_evaluations')
    .select('*')
    .eq('user_id', req.user.id)
    .order('created_at', { ascending: false })
    .limit(Number(limit));

  if (session_id) query = query.eq('session_id', session_id);

  const { data, error } = await query;

  if (error) return res.status(500).json({ error: error.message });

  if (!data || data.length === 0) {
    return res.json({
      report: null,
      message: 'No evaluations yet. Start a chat session to generate evaluation data.',
      total_evaluations: 0
    });
  }

  const report = generateStatisticalReport(data);

  res.json({
    report,
    total_evaluations: data.length,
    generated_at: new Date().toISOString()
  });
});

// ── EVALUATIONS FOR A SPECIFIC SESSION ───────────────────────
router.get('/session/:sessionId', async (req, res) => {
  const { data, error } = await req.supabase
    .from('response_evaluations')
    .select('id, auto_empathy, auto_safety, auto_clinical, auto_actionability, auto_overall, auto_reasoning, human_empathy, human_helpful, human_safe, human_rated_at, created_at')
    .eq('user_id', req.user.id)
    .eq('session_id', req.params.sessionId)
    .order('created_at', { ascending: true });

  if (error) return res.status(500).json({ error: error.message });

  // Session-level averages
  const scored = (data || []).filter(e => e.auto_overall !== null);
  const avgOverall = scored.length
    ? Math.round(scored.reduce((s, e) => s + Number(e.auto_overall), 0) / scored.length * 10) / 10
    : null;

  const safetyPasses = (data || []).filter(e => e.auto_safety === true).length;

  res.json({
    data: data || [],
    session_summary: {
      total_messages_evaluated: data?.length || 0,
      avg_overall_score:        avgOverall,
      safety_pass_rate:         data?.length
        ? `${Math.round((safetyPasses / data.length) * 100)}%`
        : 'N/A',
      human_ratings_given:      (data || []).filter(e => e.human_empathy !== null).length
    }
  });
});

// ── RECENT EVALUATIONS ────────────────────────────────────────
router.get('/recent', async (req, res) => {
  const { limit = 20 } = req.query;

  const { data, error } = await req.supabase
    .from('response_evaluations')
    .select('id, session_id, auto_empathy, auto_safety, auto_overall, auto_reasoning, human_empathy, created_at, ai_response')
    .eq('user_id', req.user.id)
    .order('created_at', { ascending: false })
    .limit(Number(limit));

  if (error) return res.status(500).json({ error: error.message });

  // Truncate ai_response for display
  const trimmed = (data || []).map(e => ({
    ...e,
    ai_response: e.ai_response?.slice(0, 120) + (e.ai_response?.length > 120 ? '...' : '')
  }));

  res.json({ data: trimmed });
});

module.exports = router;
