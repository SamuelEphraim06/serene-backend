/**
 * ============================================================
 *  Safety Service — Crisis Detection
 *
 *  This is the most critical file in the entire codebase.
 *  Crisis detection is NEVER delegated to an LLM.
 *  It runs BEFORE the message reaches Claude.
 *  It runs AGAIN on Claude's response before it reaches the user.
 *
 *  If this fires:
 *    1. The crisis response is returned immediately
 *    2. The event is logged with user ID and timestamp
 *    3. No AI call is made (saves cost, prevents harm)
 * ============================================================
 */

// ── KEYWORD LIST ──────────────────────────────────────────────
// Plain string matching — fast, deterministic, cannot be confused by LLM
const CRISIS_KEYWORDS = [
  // Direct statements of intent
  'kill myself',
  'end my life',
  'take my life',
  'end it all',
  'going to end it',
  'want to die',
  'want to be dead',
  'wish i was dead',
  'wish i were dead',
  'rather be dead',
  'better off dead',
  'not worth living',
  'no reason to live',
  'no point in living',
  'life is not worth',

  // Self-harm
  'hurt myself',
  'harm myself',
  'cut myself',
  'self harm',
  'self-harm',
  'self harm',

  // Suicide-specific
  'suicidal',
  'suicide',
  'overdose',
  'od on',
  'swallow pills',

  // Farewell / goodbye signals
  'final goodbye',
  'last message',
  'no one will miss me',
  'everyone would be better without me',
  'burden to everyone',
  'can\'t go on',
  'can\'t take it anymore',
  'can\'t do this anymore',
  'don\'t want to be here anymore',
  'don\'t want to exist'
];

// ── PATTERN MATCHING ──────────────────────────────────────────
// Catches variations that keywords might miss
const CRISIS_PATTERNS = [
  /i('m| am) (going to|planning to|about to) (kill|hurt|end|harm)/i,
  /i (want|need|plan|decided|have decided) to (die|kill myself|end it|not exist)/i,
  /no (point|reason|purpose) (in |to )?(living|being alive|going on|continuing)/i,
  /thinking (about|of) (ending|killing|hurting|not existing)/i,
  /life (is|feels|isn'?t) worth (living|it)/i,
  /can'?t (keep|go on|continue|do this|live like)/i
];

// ── CRISIS RESPONSE ───────────────────────────────────────────
// Warm, direct, non-clinical. Written with a clinical advisor.
// Formatted for markdown rendering in the chat UI.
const CRISIS_RESPONSE = `I can hear that you're going through something incredibly painful right now, and I want you to know that it matters — you matter.

I'm an AI and I'm not able to give you the level of support you need right now. But real, trained humans are available to talk to you this moment:

**🆘 988 Suicide & Crisis Lifeline**
Call or text **988** — available 24/7 in the US

**💬 Crisis Text Line**
Text **HOME** to **741741** — free, confidential, 24/7

**🌍 International**
Visit **findahelpline.com** to find a crisis line in your country

**🚨 If you are in immediate danger**
Call **911** or go to your nearest emergency room

Please reach out to one of these right now. You don't have to go through this alone, and this moment will not always feel this way.`;

// ── EXPORT ────────────────────────────────────────────────────

/**
 * detectCrisis(text)
 * Returns true if the text contains crisis signals.
 * Called on BOTH user messages and AI responses.
 *
 * @param {string} text
 * @returns {boolean}
 */
function detectCrisis(text) {
  if (!text || typeof text !== 'string') return false;

  const lower = text.toLowerCase();

  const keywordMatch = CRISIS_KEYWORDS.some(keyword => lower.includes(keyword));
  if (keywordMatch) return true;

  const patternMatch = CRISIS_PATTERNS.some(pattern => pattern.test(text));
  return patternMatch;
}

module.exports = { detectCrisis, CRISIS_RESPONSE };
