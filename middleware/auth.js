/**
 * ============================================================
 *  Authentication Middleware
 *  Verifies Supabase JWT on every protected route.
 *
 *  Usage in any route file:
 *    const { authenticate } = require('../middleware/auth');
 *    router.use(authenticate);   ← protects all routes below
 *    router.get('/me', authenticate, handler);  ← single route
 * ============================================================
 */

const { createClient } = require('@supabase/supabase-js');

// We use the ANON key here — it is safe for token verification
// The SERVICE ROLE key is only used in server.js for DB operations
const supabaseAuth = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_ANON_KEY
);

async function authenticate(req, res, next) {
  // Check for Authorization header
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({
      error: 'Authorization header missing or malformed. Expected: Bearer <token>'
    });
  }

  const token = authHeader.split(' ')[1];

  if (!token || token.trim() === '') {
    return res.status(401).json({ error: 'Token is empty.' });
  }

  // Verify the token with Supabase
  const { data: { user }, error } = await supabaseAuth.auth.getUser(token);

  if (error || !user) {
    return res.status(401).json({
      error: 'Invalid or expired session. Please log in again.'
    });
  }

  // Attach user to request — available in all subsequent handlers
  req.user = user;
  next();
}

module.exports = { authenticate };
