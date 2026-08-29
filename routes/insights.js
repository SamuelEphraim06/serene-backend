/**
 * ============================================================
 *  Insights Routes — AI Pattern Analysis
 *
 *  GET /api/insights          — Full AI-generated insights (14-day window)
 *  GET /api/insights/summary  — Quick stats, no AI call (fast, cheap)
 * ============================================================
 */

const express   = require('express');
const router    = express.Router();
const OpenAI = require('openai');
const { authenticate } = require('../middleware/auth');

router.use(authenticate);

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

// ── FULL AI INSIGHTS ───────────────────────────────────────────
router.get('/', async (req, res) => {
  const twoWeeksAgo = new Date();
  twoWeeksAgo.setDate(twoWeeksAgo.getDate() - 14);
  const sinceStr = twoWeeksAgo.toISOString().split('T')[0];

  const [{ data: checkins }, { data: thoughts }] = await Promise.all([
    req.supabase
      .from('checkins')
      .select('date, mood_score, anxiety_level, triggers, emotions, journal_text')
      .eq('user_id', req.user.id)
      .gte('date', sinceStr)
      .order('date', { ascending: true }),
    req.supabase
      .from('thought_records')
      .select('automatic_thoughts, ai_analysis, created_at')
      .eq('user_id', req.user.id)
      .gte('created_at', twoWeeksAgo.toISOString())
      .order('created_at', { ascending: false })
      .limit(10)
  ]);

  // Require minimum data before generating insights —
  // prevents the AI from confabulating patterns out of nothing
  if (!checkins || checkins.length < 3) {
    return res.json({
      insights: null,
      message: 'Complete at least 3 check-ins to unlock AI insights.',
      checkins_needed: Math.max(0, 3 - (checkins?.length || 0))
    });
  }

  // ── COMPUTE REAL STATS (no AI needed for this part) ───────────
  const avgMood = (checkins.reduce((s, c) => s + c.mood_score, 0) / checkins.length).toFixed(1);

  const anxietyCheckins = checkins.filter(c => c.anxiety_level !== null);
  const avgAnxiety = anxietyCheckins.length
    ? (anxietyCheckins.reduce((s, c) => s + c.anxiety_level, 0) / anxietyCheckins.length).toFixed(1)
    : null;

  const triggerCounts = {};
  checkins.forEach(c => (c.triggers || []).forEach(t => {
    triggerCounts[t] = (triggerCounts[t] || 0) + 1;
  }));
  const topTriggers = Object.entries(triggerCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([trigger]) => trigger);

  // ── AI-GENERATED QUALITATIVE INSIGHTS ──────────────────────────
  try {
    const journalExcerpts = checkins
      .filter(c => c.journal_text)
      .slice(0, 3)
      .map(c => `"${c.journal_text.slice(0, 80)}"`)
      .join(' | ') || 'None';

    const thoughtExcerpts = thoughts
      ?.slice(0, 3)
      .map(t => `"${t.automatic_thoughts?.slice(0, 60)}"`)
      .join(' | ') || 'None';

    const response = await openai.chat.completions.create({
      model:      'gpt-4o-mini',
      max_tokens: 400,
      messages: [{
        role: 'user',
        content: `Based on this user's 14-day wellbeing data, generate therapeutic insights.
Respond with ONLY valid JSON — no markdown, no code fences, no explanation.

DATA:
- Check-ins completed: ${checkins.length}
- Average mood: ${avgMood}/10
- Average anxiety: ${avgAnxiety || 'Not tracked'}/10
- Top triggers: ${topTriggers.join(', ') || 'None identified'}
- Journal excerpts: ${journalExcerpts}
- Recent automatic thought patterns: ${thoughtExcerpts}

Required JSON structure:
{
  "pattern_analysis": "2-3 sentences identifying mood/anxiety trends and what might be driving them",
  "whats_working": "1-2 sentences on positive behaviours, progress, or resilience shown",
  "main_concern": "the single primary area to focus on right now",
  "recommendation": "one specific, actionable CBT technique recommendation",
  "goal_for_week": "one specific, measurable goal for the coming week",
  "encouragement": "one short, genuine, non-generic sentence of encouragement"
}`
      }]
    });

    let insights;
    try {
      insights = JSON.parse(response.choices[0].message.content);
    } catch {
      // Fallback if OpenAI doesn't return clean JSON
      insights = { pattern_analysis: response.choices[0].message.content };
    }

    res.json({
      insights,
      stats: {
        avg_mood:      avgMood,
        avg_anxiety:   avgAnxiety,
        top_triggers:  topTriggers,
        checkin_count: checkins.length
      }
    });

  } catch (err) {
    console.error('[Insights] AI generation error:', err.message);
    // Graceful degradation — still return the real computed stats
    res.json({
      insights: null,
      stats: {
        avg_mood:      avgMood,
        avg_anxiety:   avgAnxiety,
        top_triggers:  topTriggers,
        checkin_count: checkins.length
      },
      error: 'AI insights are temporarily unavailable, but your stats are shown above.'
    });
  }
});

// ── QUICK SUMMARY (no AI — fast, used by dashboard) ────────────
router.get('/summary', async (req, res) => {
  const weekAgo = new Date();
  weekAgo.setDate(weekAgo.getDate() - 7);
  const weekAgoStr = weekAgo.toISOString().split('T')[0];

  const [
    { data: checkins },
    { data: profile },
    { count: sessionCount },
    { count: thoughtCount }
  ] = await Promise.all([
    req.supabase
      .from('checkins')
      .select('date, mood_score')
      .eq('user_id', req.user.id)
      .gte('date', weekAgoStr),
    req.supabase
      .from('users')
      .select('streak_days, full_name, plan')
      .eq('id', req.user.id)
      .single(),
    req.supabase
      .from('chat_sessions')
      .select('*', { count: 'exact', head: true })
      .eq('user_id', req.user.id)
      .gte('started_at', weekAgo.toISOString()),
    req.supabase
      .from('thought_records')
      .select('*', { count: 'exact', head: true })
      .eq('user_id', req.user.id)
      .gte('created_at', weekAgo.toISOString())
  ]);

  res.json({
    checkins_this_week: checkins?.length || 0,
    avg_mood: checkins?.length
      ? (checkins.reduce((s, c) => s + c.mood_score, 0) / checkins.length).toFixed(1)
      : null,
    ai_sessions:     sessionCount  || 0,
    thought_records: thoughtCount  || 0,
    streak:          profile?.streak_days || 0,
    user: {
      name: profile?.full_name,
      plan: profile?.plan
    }
  });
});

module.exports = router;
