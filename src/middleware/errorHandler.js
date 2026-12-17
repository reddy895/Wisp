'use strict';

const logger = require('../utils/logger');

class AppError extends Error {
  /**
   * @param {string} message
   * @param {number} [statusCode]
   * @param {string} [code]
   */
  constructor(message, statusCode = 500, code = 'INTERNAL_ERROR') {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

/**
 * Catch-all 404 middleware for unmatched routes.
 */
function notFoundHandler(req, res) {
  res.status(404).json({
    success: false,
    error: 'Not Found',
    message: `Route ${req.method} ${req.originalUrl} does not exist`,
  });
}

/**
 * Centralized Express error handler.
 * Ensures clean JSON error responses without exposing stack traces or credentials.
 */
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({
      success: false,
      error: 'Bad Request',
      message: 'Malformed JSON request body',
    });
  }

  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({
      success: false,
      error: 'Payload Too Large',
      message: 'Request body exceeds allowed size limit',
    });
  }

  const statusCode = Number.isInteger(err?.statusCode) && err.statusCode >= 400 && err.statusCode < 600
    ? err.statusCode
    : 500;

  const isServerError = statusCode >= 500;
  if (isServerError) {
    logger.error('Unhandled request error', {
      method: req.method,
      path: req.originalUrl,
      statusCode,
      error: err,
    });
  } else {
    logger.warn('Request validation or client error', {
      method: req.method,
      path: req.originalUrl,
      statusCode,
      message: err?.message,
    });
  }

  return res.status(statusCode).json({
    success: false,
    error: statusCode >= 500 ? 'Internal Server Error' : (err?.name || 'Bad Request'),
    message: isServerError && statusCode === 500 && !err?.expose
      ? (err?.statusCode ? err.message : 'An unexpected internal error occurred')
      : (err?.message || 'Request failed'),
  });
}

module.exports = {
  AppError,
  notFoundHandler,
  errorHandler,
};
