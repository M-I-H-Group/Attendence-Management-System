const {
  getSessionByToken,
  getSessionTokenFromCookieHeader,
} = require('../services/authService');

function authenticationError() {
  const error = new Error('Authentication required.');
  error.data = { code: 'AUTH_REQUIRED' };
  return error;
}

function authenticate(req, res, next) {
  try {
    const token = getSessionTokenFromCookieHeader(req.headers.cookie);
    const session = token ? getSessionByToken(token) : null;

    if (!session) {
      return res.status(401).json({
        error: 'Authentication required.',
        code: 'AUTH_REQUIRED',
      });
    }

    req.user = session.user;
    req.auth = {
      sessionId: session.sessionId,
      expiresAt: session.expiresAt,
      token,
    };
    return next();
  } catch (error) {
    return next(error);
  }
}

function authenticateSocket(socket, next) {
  try {
    const token = getSessionTokenFromCookieHeader(socket.request?.headers?.cookie);
    const session = token ? getSessionByToken(token) : null;

    if (!session) return next(authenticationError());

    socket.data.user = session.user;
    socket.data.auth = {
      sessionId: session.sessionId,
      expiresAt: session.expiresAt,
    };
    return next();
  } catch (error) {
    return next(error);
  }
}

function allowedOrigins() {
  return String(process.env.FRONTEND_URL || 'http://localhost:5174')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

function enforceTrustedOrigin(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();

  const origin = req.get('origin');
  if (!origin) return next();

  if (!allowedOrigins().includes(origin)) {
    return res.status(403).json({
      error: 'Request origin is not allowed.',
      code: 'ORIGIN_NOT_ALLOWED',
    });
  }

  return next();
}

// Compatibility aliases for older imports. This project intentionally has no
// RBAC layer; every authenticated user has the same application access.
function authenticatedOnly(req, res, next) {
  if (req.user) return next();
  return authenticate(req, res, next);
}
function authorize() { return authenticatedOnly; }
function requirePermission() { return authenticatedOnly; }
function resolveTenant(req, res, next) { return authenticatedOnly(req, res, next); }
function requireOrg(req, res, next) { return authenticatedOnly(req, res, next); }

module.exports = {
  authenticate,
  authenticateSocket,
  enforceTrustedOrigin,
  authorize,
  requirePermission,
  resolveTenant,
  requireOrg,
};
