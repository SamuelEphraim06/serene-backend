/**
 * ============================================================
 *  Assessment Routes — PHQ-9 and GAD-7
 *
 *  POST /api/assessments          — Submit a PHQ-9 or GAD-7
 *  GET  /api/assessments          — Get all assessments (history)
 *  GET  /api/assessments/latest   — Get latest of each type
 *  GET  /api/assessments/trend    — Get score trend over time
 * ============================================================
 */

const express = require('express');
const router  = express.Router();
const { authenticate } = require('../middleware/auth');

router.use(authenticate);

// ── PHQ-9 QUESTION DEFINITIONS ────────────────────────────────
const PHQ9_QUESTIONS = [
  'Little interest or pleasure in doing things',
  'Feeling down, depressed, or hopeless',
  'Trouble falling or staying asleep, or sleeping too much',
  'Feeling tired or having little energy',
  'Poor appetite or overeating',
  'Feeling bad about yourself — or that you are a failure or have let yourself or your family down',
  'Trouble concentrating on things, such as reading the newspaper or watching television',
  'Moving or speaking so slowly that other people could have noticed — or the opposite, being so fidgety or restless that you have been moving around a lot more than usual',
  'Thoughts that you would be better off dead, or of hurting yourself in some way'
];

// ── GAD-7 QUESTION DEFINITIONS ────────────────────────────────
const GAD7_QUESTIONS = [
  'Feeling nervous, anxious, or on edge',
  'Not being able to stop or control worrying',
  'Worrying too much about different things',
  'Trouble relaxing',
  'Being so restless that it is hard to sit still',
  'Becoming easily annoyed or irritable',
  'Feeling afraid, as if something awful might happen'
];

// ── SEVERITY CALCULATORS ──────────────────────────────────────
function getPHQ9Severity(score) {
  if (score <= 4)  return { severity: 'None',               color: 'green', action: 'Monitor' };
  if (score <= 9)  return { severity: 'Mild',               color: 'yellow', action: 'Watchful waiting' };
  if (score <= 14) return { severity: 'Moderate',           color: 'orange', action: 'Treatment plan recommended' };
  if (score <= 19) return { severity: 'Moderately Severe',  color: 'red',    action: 'Active treatment recommended' };
  return             { severity: 'Severe',                  color: 'red',    action: 'Immediate treatment required' };
}

function getGAD7Severity(score) {
  if (score <= 4)  return { severity: 'Minimal',  color: 'green',  action: 'Monitor' };
  if (score <= 9)  return { severity: 'Mild',     color: 'yellow', action: 'Watchful waiting' };
  if (score <= 14) return { severity: 'Moderate', color: 'orange', action: 'Treatment plan recommended' };
  return             { severity: 'Severe',        color: 'red',    action: 'Active treatment required' };
}

// ── NEXT DUE DATE (14 days) ───────────────────────────────────
function getNextDue() {
  const date = new Date();
  date.setDate(date.getDate() + 14);
  return date.toISOString().split('T')[0];
}

// ── VALIDATE RESPONSES ────────────────────────────────────────
function validateResponses(responses, expectedCount) {
  if (!Array.isArray(responses)) return 'Responses must be an array';
  if (responses.length !== expectedCount) return `Expected ${expectedCount} responses, got ${responses.length}`;
  for (let i = 0; i < responses.length; i++) {
    const val = Number(responses[i]);
    if (isNaN(val) || val < 0 || val > 3) return `Response ${i + 1} must be between 0 and 3`;
  }
  return null;
}

// ── SUBMIT ASSESSMENT ─────────────────────────────────────────
router.post('/', async (req, res) => {
  const { type, responses } = req.body;

  if (!type || !['PHQ9', 'GAD7'].includes(type)) {
    return res.status(400).json({ error: 'Type must be PHQ9 or GAD7.' });
  }

  const expectedCount = type === 'PHQ9' ? 9 : 7;
  const validationError = validateResponses(responses, expectedCount);
  if (validationError) return res.status(400).json({ error: validationError });

  // Calculate total score
  const totalScore = responses.reduce((sum, val) => sum + Number(val), 0);

  // Get severity
  const severityInfo = type === 'PHQ9'
    ? getPHQ9Severity(totalScore)
    : getGAD7Severity(totalScore);

  // Build detailed response breakdown
  const questions = type === 'PHQ9' ? PHQ9_QUESTIONS : GAD7_QUESTIONS;
  const breakdown = questions.map((q, i) => ({
    question: q,
    score:    Number(responses[i]),
    label:    ['Not at all', 'Several days', 'More than half the days', 'Nearly every day'][Number(responses[i])]
  }));

  // Check for PHQ-9 question 9 (suicidal ideation) — flag if score > 0
  let crisisFlag = false;
  if (type === 'PHQ9' && Number(responses[8]) > 0) {
    crisisFlag = true;
    console.warn(`[ASSESSMENT CRISIS FLAG] user=${req.user.id.slice(0, 8)} PHQ9 Q9 score=${responses[8]} at ${new Date().toISOString()}`);
  }

  // Save to database
  const { data, error } = await req.supabase
    .from('assessments')
    .insert({
      user_id:     req.user.id,
      type,
      responses:   { answers: responses, breakdown },
      total_score: totalScore,
      severity:    severityInfo.severity,
      next_due:    getNextDue(),
      completed_at: new Date().toISOString()
    })
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });

  res.status(201).json({
    data,
    score:        totalScore,
    severity:     severityInfo.severity,
    color:        severityInfo.color,
    action:       severityInfo.action,
    next_due:     getNextDue(),
    crisis_flag:  crisisFlag,
    // If crisis flag — always surface resources
    crisis_resources: crisisFlag ? {
      message: 'You indicated thoughts of self-harm. Please reach out for support immediately.',
      resources: [
        { name: '988 Suicide & Crisis Lifeline', contact: 'Call or text 988', available: '24/7' },
        { name: 'Crisis Text Line', contact: 'Text HOME to 741741', available: '24/7' },
        { name: 'International', contact: 'findahelpline.com', available: '24/7' }
      ]
    } : null
  });
});

// ── GET ALL ASSESSMENTS (history) ─────────────────────────────
router.get('/', async (req, res) => {
  const { type, limit = 20 } = req.query;

  let query = req.supabase
    .from('assessments')
    .select('id, type, total_score, severity, completed_at, next_due')
    .eq('user_id', req.user.id)
    .order('completed_at', { ascending: false })
    .limit(Number(limit));

  if (type && ['PHQ9', 'GAD7'].includes(type)) {
    query = query.eq('type', type);
  }

  const { data, error } = await query;
  if (error) return res.status(500).json({ error: error.message });
  res.json({ data });
});

// ── GET LATEST OF EACH TYPE ────────────────────────────────────
router.get('/latest', async (req, res) => {
  const [phq9Result, gad7Result] = await Promise.all([
    req.supabase
      .from('assessments')
      .select('id, total_score, severity, completed_at, next_due, responses')
      .eq('user_id', req.user.id)
      .eq('type', 'PHQ9')
      .order('completed_at', { ascending: false })
      .limit(1)
      .single(),
    req.supabase
      .from('assessments')
      .select('id, total_score, severity, completed_at, next_due, responses')
      .eq('user_id', req.user.id)
      .eq('type', 'GAD7')
      .order('completed_at', { ascending: false })
      .limit(1)
      .single()
  ]);

  // Check if assessments are due
  const today = new Date().toISOString().split('T')[0];

  const phq9 = phq9Result.data || null;
  const gad7 = gad7Result.data || null;

  res.json({
    PHQ9: phq9 ? {
      ...phq9,
      is_due: !phq9.next_due || phq9.next_due <= today
    } : { is_due: true, message: 'No PHQ-9 completed yet — baseline assessment recommended' },

    GAD7: gad7 ? {
      ...gad7,
      is_due: !gad7.next_due || gad7.next_due <= today
    } : { is_due: true, message: 'No GAD-7 completed yet — baseline assessment recommended' }
  });
});

// ── GET SCORE TREND (for outcome tracking) ────────────────────
router.get('/trend', async (req, res) => {
  const { type = 'PHQ9', limit = 10 } = req.query;

  if (!['PHQ9', 'GAD7'].includes(type)) {
    return res.status(400).json({ error: 'Type must be PHQ9 or GAD7.' });
  }

  const { data, error } = await req.supabase
    .from('assessments')
    .select('total_score, severity, completed_at')
    .eq('user_id', req.user.id)
    .eq('type', type)
    .order('completed_at', { ascending: true })
    .limit(Number(limit));

  if (error) return res.status(500).json({ error: error.message });
  if (!data || data.length < 2) {
    return res.json({
      data,
      trend: null,
      message: 'Complete at least 2 assessments to see your trend.'
    });
  }

  // Calculate trend
  const first = data[0].total_score;
  const last  = data[data.length - 1].total_score;
  const change = last - first;
  const changePct = Math.round(Math.abs(change) / first * 100);

  // Minimum clinically significant change
  // PHQ-9: 5 points, GAD-7: 4 points
  const significantThreshold = type === 'PHQ9' ? 5 : 4;
  const isSignificant = Math.abs(change) >= significantThreshold;

  res.json({
    data,
    trend: {
      direction:    change < 0 ? 'improving' : change > 0 ? 'worsening' : 'stable',
      change:       change,
      change_pct:   `${changePct}%`,
      is_clinically_significant: isSignificant,
      first_score:  first,
      latest_score: last,
      assessments:  data.length,
      interpretation: change < 0 && isSignificant
        ? `Clinically significant improvement — ${type} score reduced by ${Math.abs(change)} points (${changePct}%)`
        : change > 0 && isSignificant
        ? `Score has increased by ${change} points — consider additional support`
        : 'Score is relatively stable'
    }
  });
});

module.exports = router;
