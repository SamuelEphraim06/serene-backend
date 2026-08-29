/**
 * ============================================================
 *  Auth Routes
 *
 *  POST /api/auth/register   — Create new account
 *  POST /api/auth/login      — Sign in, receive JWT
 *  POST /api/auth/logout     — Invalidate session
 *  POST /api/auth/refresh    — Get new access token
 * ============================================================
 */

const express = require('express');
const router  = express.Router();
const { createClient } = require('@supabase/supabase-js');

// Anon key for auth operations
const supabaseAuth = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_ANON_KEY
);

// ── REGISTER ──────────────────────────────────────────────────
router.post('/register', async (req, res) => {
  const { email, password, full_name } = req.body;

  // Validate inputs
  if (!email || !password || !full_name) {
    return res.status(400).json({
      error: 'Email, password, and full name are all required.'
    });
  }

  if (typeof email !== 'string' || !email.includes('@')) {
    return res.status(400).json({ error: 'Please enter a valid email address.' });
  }

  if (password.length < 8) {
    return res.status(400).json({
      error: 'Password must be at least 8 characters long.'
    });
  }

  if (full_name.trim().length < 2) {
    return res.status(400).json({ error: 'Please enter your full name.' });
  }

  // Create auth user in Supabase
  const { data, error } = await supabaseAuth.auth.signUp({
    email:    email.toLowerCase().trim(),
    password,
    options:  { data: { full_name: full_name.trim() } }
  });

  if (error) {
    // Give user-friendly messages for common errors
    if (error.message.includes('already registered')) {
      return res.status(400).json({ error: 'An account with this email already exists. Please log in.' });
    }
    return res.status(400).json({ error: error.message });
  }

  // Create profile row in public.users
  // (The DB trigger also does this — this is a belt-and-suspenders backup)
  if (data.user) {
    await req.supabase.from('users').upsert({
      id:         data.user.id,
      email:      email.toLowerCase().trim(),
      full_name:  full_name.trim(),
      streak_days: 0,
      plan:       'free',
      therapy_mode: 'CBT',
      created_at: new Date().toISOString()
    }, { onConflict: 'id' });
  }

  // If email confirmation is disabled in Supabase dashboard,
  // a session is returned immediately — log the user straight in
  if (data.session) {
    return res.status(201).json({
      message:       'Account created successfully.',
      access_token:  data.session.access_token,
      refresh_token: data.session.refresh_token,
      user: {
        id:        data.user.id,
        email:     data.user.email,
        full_name: full_name.trim(),
        plan:      'free',
        therapy_mode: 'CBT',
        streak_days: 0
      }
    });
  }

  // Email confirmation is enabled — tell the user to check their inbox
  res.status(201).json({
    message:              'Account created! Please check your email to verify your account, then log in.',
    requires_verification: true
  });
});

// ── LOGIN ─────────────────────────────────────────────────────
router.post('/login', async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required.' });
  }

  const { data, error } = await supabaseAuth.auth.signInWithPassword({
    email:    email.toLowerCase().trim(),
    password
  });

  if (error) {
    // Never reveal whether email or password was wrong — security best practice
    return res.status(401).json({
      error: 'Incorrect email or password. Please try again.'
    });
  }

  // Fetch the user's profile from public.users
  const { data: profile } = await req.supabase
    .from('users')
    .select('full_name, streak_days, plan, therapy_mode')
    .eq('id', data.user.id)
    .single();

  res.json({
    access_token:  data.session.access_token,
    refresh_token: data.session.refresh_token,
    user: {
      id:           data.user.id,
      email:        data.user.email,
      full_name:    profile?.full_name    || data.user.user_metadata?.full_name || 'User',
      streak_days:  profile?.streak_days  || 0,
      plan:         profile?.plan         || 'free',
      therapy_mode: profile?.therapy_mode || 'CBT'
    }
  });
});

// ── LOGOUT ────────────────────────────────────────────────────
router.post('/logout', async (req, res) => {
  // Best-effort signout — don't fail if token is already expired
  await supabaseAuth.auth.signOut().catch(() => {});
  res.json({ message: 'Logged out successfully.' });
});

// ── REFRESH TOKEN ─────────────────────────────────────────────
router.post('/refresh', async (req, res) => {
  const { refresh_token } = req.body;

  if (!refresh_token) {
    return res.status(400).json({ error: 'refresh_token is required.' });
  }

  const { data, error } = await supabaseAuth.auth.refreshSession({ refresh_token });

  if (error) {
    return res.status(401).json({
      error: 'Session has expired. Please log in again.'
    });
  }

  res.json({
    access_token:  data.session.access_token,
    refresh_token: data.session.refresh_token
  });
});

module.exports = router;
