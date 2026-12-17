'use strict';

const express = require('express');
const { AppError } = require('../middleware/errorHandler');
const { normalizePhoneNumber, isNumberAllowed } = require('../utils/phoneValidator');

/**
 * Resolve and validate target phone number against request payload, default target, and allowlist.
 * @param {unknown} requestedNumber
 * @param {object} config
 * @returns {string}
 */
function resolveTargetNumber(requestedNumber, config) {
  const hasRequested = requestedNumber !== undefined && requestedNumber !== null && String(requestedNumber).trim() !== '';
  const raw = hasRequested ? requestedNumber : config.defaultTargetNumber;

  if (!raw) {
    throw new AppError(
      'Recipient number is required (no number provided and DEFAULT_TARGET_NUMBER is not set)',
      400,
      'MISSING_NUMBER'
    );
  }

  const normalized = normalizePhoneNumber(raw);
  if (!normalized) {
    throw new AppError(
      'Invalid phone number format. Use international digits without spaces (e.g. 919876543210)',
      400,
      'INVALID_NUMBER'
    );
  }

  if (!isNumberAllowed(normalized, config.allowedTargetNumbers)) {
    throw new AppError(
      'Recipient number is not permitted by ALLOWED_TARGET_NUMBERS',
      403,
      'NUMBER_NOT_ALLOWED'
    );
  }

  return normalized;
}

/**
 * Create router for WhatsApp message sending and retrieval endpoints.
 * @param {{
 *   config: object,
 *   whatsappService: import('../services/whatsapp').WhatsAppService,
 *   messageService: import('../services/messageService').MessageService
 * }} deps
 * @returns {import('express').Router}
 */
function createMessageRoutes({ config, whatsappService, messageService }) {
  const router = express.Router();

  router.post('/send', async (req, res, next) => {
    try {
      const { number, message } = req.body || {};

      if (typeof message !== 'string' || !message.trim()) {
        throw new AppError('message must be a non-empty string', 400, 'INVALID_MESSAGE');
      }

      const targetNumber = resolveTargetNumber(number, config);
      const result = await whatsappService.sendTextMessage(targetNumber, message);

      res.status(200).json({
        success: true,
        status: 'sent',
        data: result,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = {
  resolveTargetNumber,
  createMessageRoutes,
};
