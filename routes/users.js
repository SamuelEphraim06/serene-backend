/**
 * ============================================================
 *  User Routes
 *
 *  GET /api/users/me    — Get current user profile
 *  PUT /api/users/me    — Update profile (name, therapy mode)
 * ============================================================
 */

const express = require('express');
const router  = express.Router();
const { authenticate } = require('../middleware/auth');

// All routes below require a valid JWT
router.use(authenticate);

// ── GET PROFILE ───────────────────────────────────────────────
router.get('/me', async (req, res) => {
  const { data, error } = await req.supabase
    .from('users')
    .select('id, email, full_name, plan, therapy_mode, streak_days, preferences, created_at')
    .eq('id', req.user.id)
    .single();

  if (error || !data) {
    // Profile row might not exist yet if trigger didn't fire — create it
    const { data: created, error: createErr } = await req.supabase
      .from('users')
      .upsert({
        id:           req.user.id,
        email:        req.user.email,
        full_name:    req.user.user_metadata?.full_name || 'User',
        streak_days:  0,
        plan:         'free',
        therapy_mode: 'CBT',
        created_at:   new Date().toISOString()
      }, { onConflict: 'id' })
      .select()
      .single();

    if (createErr) return res.status(500).json({ error: 'Could not load profile.' });
    return res.json({ data: created });
  }

  res.json({ data });
});

// ── UPDATE PROFILE ────────────────────────────────────────────
router.put('/me', async (req, res) => {
  const { full_name, therapy_mode, preferences } = req.body;

  // Only allow known fields to be updated
  const updates = {};
  if (full_name    && typeof full_name    === 'string') updates.full_name    = full_name.trim();
  if (therapy_mode && typeof therapy_mode === 'string') {
    const allowed = ['CBT', 'DBT', 'ACT', 'Supportive', 'Mindful'];
    if (!allowed.includes(therapy_mode)) {
      return res.status(400).json({ error: `therapy_mode must be one of: ${allowed.join(', ')}` });
    }
    updates.therapy_mode = therapy_mode;
  }
  if (preferences && typeof preferences === 'object') updates.preferences = preferences;

  if (Object.keys(updates).length === 0) {
    return res.status(400).json({ error: 'No valid fields provided to update.' });
  }

  updates.updated_at = new Date().toISOString();

  const { data, error } = await req.supabase
    .from('users')
    .update(updates)
    .eq('id', req.user.id)
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });

  res.json({ data, message: 'Profile updated.' });
});

module.exports = router;
