'use strict';

const http = require('node:http');
const { loadConfig, ConfigValidationError } = require('./config');
const { createApp } = require('./app');
const { MessageService } = require('./services/messageService');
const { WebhookService } = require('./services/webhookService');
const { WhatsAppService, CONNECTION_STATES } = require('./services/whatsapp');
const logger = require('./utils/logger');

/**
 * Boot WISP HTTP API server and WhatsApp client with graceful shutdown hooks.
 * @param {{ config?: object, whatsappDeps?: object }} [options]
 * @returns {Promise<{ server: http.Server, app: import('express').Express, whatsappService: WhatsAppService, shutdown: () => Promise<void> }>}
 */
async function startServer(options = {}) {
  const config = options.config || loadConfig();

  const messageService = new MessageService({
    maxStoredMessages: config.maxStoredMessages,
  });

  const webhookService = new WebhookService({
    webhookUrl: config.webhookUrl,
    timeoutMs: config.webhookTimeout,
    maxRetries: config.webhookRetries,
  });

  const whatsappService = new WhatsAppService({
    config,
    messageService,
    webhookService,
    deps: options.whatsappDeps,
  });

  const app = createApp({ config, whatsappService, messageService });
  const server = http.createServer(app);

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, config.host, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : config.port;
  logger.info(`WISP API server listening on http://${config.host}:${actualPort}`, {
    env: config.nodeEnv,
    webhookEnabled: webhookService.isEnabled(),
    allowlistCount: config.allowedTargetNumbers.length,
  });

  // Start WhatsApp client asynchronously without blocking HTTP /api/status availability
  whatsappService.initialize().catch((err) => {
    whatsappService.setState(CONNECTION_STATES.DISCONNECTED, {
      reason: err?.message || 'Initialization failed',
    });
    logger.error('Failed to initialize WhatsApp client', { error: err });
  });

  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info('Graceful shutdown initiated', { signal: signal || 'manual' });

    await new Promise((resolve) => {
      server.close(() => resolve());
      // Force close idle keep-alive sockets after 2 seconds
      setTimeout(() => {
        if (typeof server.closeAllConnections === 'function') {
          server.closeAllConnections();
        }
        resolve();
      }, 2000).unref();
    });

    await whatsappService.destroy();
    logger.info('WISP shutdown complete');
  }

  return {
    server,
    app,
    whatsappService,
    messageService,
    webhookService,
    shutdown,
  };
}

if (require.main === module) {
  let runtime = null;

  startServer()
    .then((ctx) => {
      runtime = ctx;

      const onSignal = (signal) => {
        runtime
          .shutdown(signal)
          .then(() => process.exit(0))
          .catch((err) => {
            logger.error('Error during shutdown', { error: err });
            process.exit(1);
          });
      };

      process.once('SIGINT', () => onSignal('SIGINT'));
      process.once('SIGTERM', () => onSignal('SIGTERM'));

      process.on('unhandledRejection', (reason) => {
        logger.error('Unhandled promise rejection', {
          error: reason instanceof Error ? reason : String(reason),
        });
      });

      process.on('uncaughtException', (err) => {
        logger.error('Uncaught exception', { error: err });
        runtime
          .shutdown('uncaughtException')
          .finally(() => process.exit(1));
      });
    })
    .catch((err) => {
      if (err instanceof ConfigValidationError) {
        console.error(`\n[WISP Configuration Error]\n${err.message}\n`);
      } else {
        logger.error('Failed to start WISP server', { error: err });
      }
      process.exit(1);
    });
}

module.exports = { startServer };
