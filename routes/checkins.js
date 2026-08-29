/**
 * ============================================================
 *  Check-In Routes — Daily Mood Tracking
 *
 *  POST /api/checkins          — Save today's check-in (upsert)
 *  GET  /api/checkins/today    — Get today's check-in
 *  GET  /api/checkins/week     — Get last 7 days + average mood
 *  GET  /api/checkins          — Paginated full history
 * ============================================================
 */

const express = require('express');
const router  = express.Router();
const { authenticate } = require('../middleware/auth');

router.use(authenticate);

// ── SAVE TODAY'S CHECK-IN ────────────────────────────────────
router.post('/', async (req, res) => {
  const {
    mood_score,
    anxiety_level,
    journal_text,
    triggers,
    emotions
  } = req.body;

  // Validate mood score — this is the only required field
  if (mood_score === undefined || mood_score === null) {
    return res.status(400).json({ error: 'mood_score is required.' });
  }

  const score = Number(mood_score);
  if (isNaN(score) || score < 1 || score > 10) {
    return res.status(400).json({ error: 'mood_score must be a number between 1 and 10.' });
  }

  // Validate anxiety_level if provided
  if (anxiety_level !== undefined && anxiety_level !== null) {
    const anxiety = Number(anxiety_level);
    if (isNaN(anxiety) || anxiety < 1 || anxiety > 10) {
      return res.status(400).json({ error: 'anxiety_level must be a number between 1 and 10.' });
    }
  }

  // Use today's date in the user's local timezone (sent from client)
  const today = new Date().toISOString().split('T')[0];

  // Check if a check-in already exists for today
  const { data: existing } = await req.supabase
    .from('checkins')
    .select('id')
    .eq('user_id', req.user.id)
    .eq('date', today)
    .maybeSingle();

  if (existing) {
    // UPDATE existing check-in
    const { data, error } = await req.supabase
      .from('checkins')
      .update({
        mood_score:    score,
        anxiety_level: anxiety_level ?? null,
        journal_text:  journal_text  ?? null,
        triggers:      Array.isArray(triggers) ? triggers : [],
        emotions:      Array.isArray(emotions) ? emotions : [],
        updated_at:    new Date().toISOString()
      })
      .eq('id', existing.id)
      .select()
      .single();

    if (error) return res.status(500).json({ error: error.message });
    return res.json({ data, updated: true, message: "Today's check-in updated." });
  }

  // INSERT new check-in
  const { data, error } = await req.supabase
    .from('checkins')
    .insert({
      user_id:       req.user.id,
      date:          today,
      mood_score:    score,
      anxiety_level: anxiety_level ?? null,
      journal_text:  journal_text  ?? null,
      triggers:      Array.isArray(triggers) ? triggers : [],
      emotions:      Array.isArray(emotions) ? emotions : [],
      created_at:    new Date().toISOString()
    })
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });

  // Update streak count
  await updateStreak(req.supabase, req.user.id);

  res.status(201).json({ data, updated: false, message: 'Check-in saved.' });
});

// ── GET TODAY ─────────────────────────────────────────────────
router.get('/today', async (req, res) => {
  const today = new Date().toISOString().split('T')[0];

  const { data, error } = await req.supabase
    .from('checkins')
    .select('*')
    .eq('user_id', req.user.id)
    .eq('date', today)
    .maybeSingle();

  if (error) return res.status(500).json({ error: error.message });

  // data will be null if no check-in today — that is expected
  res.json({ data: data || null, checked_in_today: !!data });
});

// ── GET LAST 7 DAYS ───────────────────────────────────────────
router.get('/week', async (req, res) => {
  const weekAgo = new Date();
  weekAgo.setDate(weekAgo.getDate() - 7);
  const weekAgoStr = weekAgo.toISOString().split('T')[0];

  const { data, error } = await req.supabase
    .from('checkins')
    .select('date, mood_score, anxiety_level, triggers, emotions, journal_text')
    .eq('user_id', req.user.id)
    .gte('date', weekAgoStr)
    .order('date', { ascending: true });

  if (error) return res.status(500).json({ error: error.message });

  const checkins = data || [];

  // Calculate averages
  const avgMood = checkins.length
    ? (checkins.reduce((sum, c) => sum + c.mood_score, 0) / checkins.length).toFixed(1)
    : null;

  const anxietyCheckins = checkins.filter(c => c.anxiety_level !== null);
  const avgAnxiety = anxietyCheckins.length
    ? (anxietyCheckins.reduce((sum, c) => sum + c.anxiety_level, 0) / anxietyCheckins.length).toFixed(1)
    : null;

  res.json({
    data:        checkins,
    count:       checkins.length,
    avg_mood:    avgMood,
    avg_anxiety: avgAnxiety
  });
});

// ── GET FULL HISTORY (paginated) ──────────────────────────────
router.get('/', async (req, res) => {
  const page  = Math.max(1, parseInt(req.query.page)  || 1);
  const limit = Math.min(100, parseInt(req.query.limit) || 20);
  const offset = (page - 1) * limit;

  const { data, error, count } = await req.supabase
    .from('checkins')
    .select('*', { count: 'exact' })
    .eq('user_id', req.user.id)
    .order('date', { ascending: false })
    .range(offset, offset + limit - 1);

  if (error) return res.status(500).json({ error: error.message });

  res.json({
    data,
    pagination: {
      page,
      limit,
      total: count,
      pages: Math.ceil(count / limit)
    }
  });
});

// ── HELPER: UPDATE STREAK ─────────────────────────────────────
async function updateStreak(supabase, userId) {
  try {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const yesterdayStr = yesterday.toISOString().split('T')[0];

    // Did the user check in yesterday?
    const { data: yday } = await supabase
      .from('checkins')
      .select('id')
      .eq('user_id', userId)
      .eq('date', yesterdayStr)
      .maybeSingle();

    if (yday) {
      // Consecutive day — increment streak
      const { data: user } = await supabase
        .from('users')
        .select('streak_days')
        .eq('id', userId)
        .single();

      await supabase
        .from('users')
        .update({ streak_days: (user?.streak_days || 0) + 1 })
        .eq('id', userId);
    } else {
      // Streak broken — reset to 1 (today counts)
      await supabase
        .from('users')
        .update({ streak_days: 1 })
        .eq('id', userId);
    }
  } catch (err) {
    // Never let streak logic crash the main check-in save
    console.error('[Streak] Update failed:', err.message);
  }
}

module.exports = router;
