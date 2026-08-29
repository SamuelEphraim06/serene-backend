/**
 * SERENE — AI Adaptive Therapy Platform
 * Main Server Entry Point
 */

require('dotenv').config();

// OpenAI is now the only LLM provider used by Serene.
// Fail fast with a clear message if the API key is missing.
if (!process.env.OPENAI_API_KEY) {
  console.error('❌ OPENAI_API_KEY is missing. Add it to your .env file.');
  process.exit(1);
}
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { createClient } = require('@supabase/supabase-js');

const authRoutes = require('./routes/auth');
const userRoutes = require('./routes/users');
const checkinRoutes = require('./routes/checkins');
const chatRoutes = require('./routes/chat');
const thoughtRoutes = require('./routes/thoughts');
const insightsRoutes     = require('./routes/insights');
const assessmentRoutes   = require('./routes/assessments');

const app = express();
const PORT = process.env.PORT || 3001;

// Trust Railway's reverse proxy
app.set('trust proxy', 1);

// ─── SECURITY MIDDLEWARE ─────────────────────────────────────────────────────
app.use(helmet());
app.use(cors({
  origin: process.env.FRONTEND_URL || 'http://localhost:3001',
  credentials: true
}));
app.use(express.json({ limit: '10kb' })); // Limit payload size

// Rate limiting — important for AI endpoints
const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100,
  message: { error: 'Too many requests. Please try again later.' }
});

const aiLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 30, // 30 AI messages per hour per IP
  message: { error: 'AI message limit reached. Please wait before sending more.' }
});

app.use('/api/', generalLimiter);
app.use('/api/chat', aiLimiter);

// ─── SUPABASE CLIENT ─────────────────────────────────────────────────────────
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY // Service role for backend use only
);

// Make supabase available to all routes
app.use((req, res, next) => {
  req.supabase = supabase;
  next();
});

// ─── ROUTES ──────────────────────────────────────────────────────────────────
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/checkins', checkinRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/thoughts', thoughtRoutes);
app.use('/api/insights',     insightsRoutes);
app.use('/api/assessments', assessmentRoutes);

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// ─── ERROR HANDLER ───────────────────────────────────────────────────────────
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(err.status || 500).json({
    error: process.env.NODE_ENV === 'production'
      ? 'Something went wrong.'
      : err.message
  });
});

app.listen(PORT, () => {
  console.log(`✅ Serene API running on port ${PORT}`);
});

module.exports = app;
