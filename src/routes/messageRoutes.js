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

  /**
   * Ensure POST request bodies are JSON objects rather than arrays or primitives.
   */
  function requireJsonObjectBody(req, res, next) {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return next(new AppError('Request body must be a JSON object', 400, 'INVALID_BODY'));
    }
    return next();
  }

  router.post('/send', requireJsonObjectBody, async (req, res, next) => {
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

  router.post('/send-media', requireJsonObjectBody, async (req, res, next) => {
    try {
      const { number, filePath, url, caption } = req.body || {};

      if (caption !== undefined && caption !== null && typeof caption !== 'string') {
        throw new AppError('caption must be a string when provided', 400, 'INVALID_CAPTION');
      }

      const hasFilePath = typeof filePath === 'string' && filePath.trim() !== '';
      const hasUrl = typeof url === 'string' && url.trim() !== '';
      if (hasFilePath === hasUrl) {
        throw new AppError(
          'Provide exactly one of filePath or url',
          400,
          'INVALID_MEDIA_SOURCE'
        );
      }

      const targetNumber = resolveTargetNumber(number, config);
      const result = await whatsappService.sendMediaMessage({
        number: targetNumber,
        filePath,
        url,
        caption,
      });

      res.status(200).json({
        success: true,
        status: 'sent',
        data: result,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/messages', (req, res, next) => {
    try {
      let limit;
      if (req.query.limit !== undefined) {
        const rawLimit = String(req.query.limit).trim();
        if (!/^\d+$/.test(rawLimit)) {
          throw new AppError('limit query parameter must be a positive integer', 400, 'INVALID_LIMIT');
        }
        limit = Number.parseInt(rawLimit, 10);
        if (limit < 1 || limit > 1000) {
          throw new AppError('limit must be between 1 and 1000', 400, 'INVALID_LIMIT');
        }
      }

      const sender = typeof req.query.sender === 'string' && req.query.sender.trim()
        ? (normalizePhoneNumber(req.query.sender) || req.query.sender.trim())
        : undefined;

      const messages = messageService.getMessages({ limit, sender });
      res.status(200).json({
        success: true,
        count: messages.length,
        messages,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/messages/latest', (req, res) => {
    const latest = messageService.getLatestMessage();
    res.status(200).json({
      success: true,
      hasMessage: Boolean(latest),
      message: latest,
    });
  });

  return router;
}

module.exports = {
  resolveTargetNumber,
  createMessageRoutes,
};
