'use strict';

const express = require('express');
const cors = require('cors');
const logger = require('./utils/logger');
const { createApiKeyAuth } = require('./middleware/apiKeyAuth');
const { notFoundHandler, errorHandler } = require('./middleware/errorHandler');
const { createStatusRoutes } = require('./routes/statusRoutes');
const { createMessageRoutes } = require('./routes/messageRoutes');

const LOCALHOST_ORIGIN_REGEX = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

/**
 * Create and configure the Express application without binding a network port.
 * @param {{
 *   config: object,
 *   whatsappService: import('./services/whatsapp').WhatsAppService,
 *   messageService: import('./services/messageService').MessageService
 * }} deps
 * @returns {import('express').Express}
 */
function createApp({ config, whatsappService, messageService }) {
  const app = express();

  app.disable('x-powered-by');

  app.use(
    cors({
      origin(origin, callback) {
        // Allow non-browser clients (Python requests, curl, local scripts) with no Origin header
        if (!origin || LOCALHOST_ORIGIN_REGEX.test(origin)) {
          return callback(null, true);
        }
        logger.warn('Blocked cross-origin request from non-localhost origin', { origin });
        const err = new Error('Cross-origin request blocked by WISP localhost CORS policy');
        err.statusCode = 403;
        return callback(err);
      },
      methods: ['GET', 'POST', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'x-api-key'],
    })
  );

  app.use(express.json({ limit: '1mb' }));

  // Lightweight request logging
  app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      logger.debug('HTTP request completed', {
        method: req.method,
        path: req.originalUrl,
        status: res.statusCode,
        durationMs: Date.now() - start,
      });
    });
    next();
  });

  // Public local health/status endpoint (no secrets or message contents exposed)
  app.use('/api', createStatusRoutes({ whatsappService }));

  // Protected message sending & retrieval endpoints
  const apiKeyAuth = createApiKeyAuth(config.apiKey);
  app.use('/api', apiKeyAuth, createMessageRoutes({ config, whatsappService, messageService }));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

module.exports = {
  LOCALHOST_ORIGIN_REGEX,
  createApp,
};
