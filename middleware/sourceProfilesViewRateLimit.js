const logger = require('../utils/logger');

const hits = new Map();

function sourceProfilesViewRateLimit(req, res, next) {
  const windowMs = Number(process.env.SOURCE_PROFILES_VIEW_RATE_LIMIT_WINDOW_MS) || 60000;
  const max = Number(process.env.SOURCE_PROFILES_VIEW_RATE_LIMIT_MAX) || 60;
  const now = Date.now();

  if (hits.size > 5000) {
    for (const [key, bucket] of hits) {
      if (now - bucket.start >= windowMs) hits.delete(key);
    }
  }

  const key = String(req.user?.id || req.ip || 'anonymous');
  const bucket = hits.get(key);
  if (!bucket || now - bucket.start >= windowMs) {
    hits.set(key, { start: now, count: 1 });
    return next();
  }

  bucket.count += 1;
  if (bucket.count > max) {
    const retryAfterSeconds = Math.max(1, Math.ceil((windowMs - (now - bucket.start)) / 1000));
    logger.warn('Source profiles view rate limit exceeded', {
      actorId: req.user?.id || null,
      role: req.user?.role || null,
    });
    res.set('Retry-After', String(retryAfterSeconds));
    return res.status(429).json({
      status: 'Error',
      msg: 'Too many profile requests. Please wait and try again.',
    });
  }

  return next();
}

module.exports = sourceProfilesViewRateLimit;
