'use strict';

const express = require('express');

/**
 * Create router for WISP runtime status endpoint.
 * Does not expose environment configuration or WhatsApp session credentials.
 * @param {{ whatsappService: import('../services/whatsapp').WhatsAppService }} deps
 * @returns {import('express').Router}
 */
function createStatusRoutes({ whatsappService }) {
  const router = express.Router();

  router.get('/status', (req, res) => {
    const status = whatsappService.getStatus();
    res.status(200).json({
      success: true,
      service: 'wisp',
      ...status,
    });
  });

  return router;
}

module.exports = { createStatusRoutes };
