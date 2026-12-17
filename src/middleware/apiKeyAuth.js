'use strict';

const crypto = require('node:crypto');
const logger = require('../utils/logger');

/**
 * Constant-time string comparison via SHA-256 digests so lengths are never leaked.
 * @param {string} expected
 * @param {string} provided
 * @returns {boolean}
 */
function safeCompareKeys(expected, provided) {
  if (typeof expected !== 'string' || typeof provided !== 'string') {
    return false;
  }
  const expectedDigest = crypto.createHash('sha256').update(expected, 'utf8').digest();
  const providedDigest = crypto.createHash('sha256').update(provided, 'utf8').digest();
  return crypto.timingSafeEqual(expectedDigest, providedDigest);
}

/**
 * Create Express middleware enforcing x-api-key header authentication.
 * @param {string} expectedApiKey
 * @returns {import('express').RequestHandler}
 */
function createApiKeyAuth(expectedApiKey) {
  if (typeof expectedApiKey !== 'string' || !expectedApiKey) {
    throw new Error('createApiKeyAuth requires a non-empty expectedApiKey');
  }

  return function apiKeyAuth(req, res, next) {
    const provided = req.get('x-api-key');

    if (!provided || !String(provided).trim()) {
      logger.warn('API request rejected: missing x-api-key header', {
        method: req.method,
        path: req.originalUrl,
        ip: req.ip,
      });
      return res.status(401).json({
        success: false,
        error: 'Unauthorized',
        message: 'Missing x-api-key header',
      });
    }

    if (!safeCompareKeys(expectedApiKey, String(provided).trim())) {
      logger.warn('API request rejected: invalid x-api-key', {
        method: req.method,
        path: req.originalUrl,
        ip: req.ip,
      });
      return res.status(403).json({
        success: false,
        error: 'Forbidden',
        message: 'Invalid API key',
      });
    }

    return next();
  };
}

module.exports = {
  safeCompareKeys,
  createApiKeyAuth,
};
