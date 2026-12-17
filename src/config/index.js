'use strict';

const path = require('node:path');
const dotenv = require('dotenv');
const logger = require('../utils/logger');
const { normalizePhoneNumber } = require('../utils/phoneValidator');

const PLACEHOLDER_API_KEYS = new Set([
  'change_this_to_a_secure_random_key',
  'your_api_key',
  'changeme',
]);

class ConfigValidationError extends Error {
  /**
   * @param {string[]} errors
   */
  constructor(errors) {
    super(`Invalid WISP configuration:\n - ${errors.join('\n - ')}`);
    this.name = 'ConfigValidationError';
    this.errors = errors;
  }
}

/**
 * Parse an integer env var within inclusive bounds.
 * @param {string|undefined} raw
 * @param {number} defaultValue
 * @param {string} name
 * @param {number} min
 * @param {number} max
 * @param {string[]} errors
 * @returns {number}
 */
function parseIntBounded(raw, defaultValue, name, min, max, errors) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return defaultValue;
  }
  const trimmed = String(raw).trim();
  if (!/^-?\d+$/.test(trimmed)) {
    errors.push(`${name} must be an integer (received "${trimmed}")`);
    return defaultValue;
  }
  const num = Number.parseInt(trimmed, 10);
  if (num < min || num > max) {
    errors.push(`${name} must be between ${min} and ${max} (received ${num})`);
    return defaultValue;
  }
  return num;
}

/**
 * Build and validate configuration from a raw environment map.
 * @param {Record<string, string | undefined>} env
 * @param {{ baseDir?: string }} [options]
 */
function buildConfig(env, options = {}) {
  const baseDir = options.baseDir || process.cwd();
  const errors = [];

  const host = (env.HOST !== undefined && String(env.HOST).trim() !== '')
    ? String(env.HOST).trim()
    : '127.0.0.1';

  const port = parseIntBounded(env.PORT, 3000, 'PORT', 1, 65535, errors);
  const nodeEnv = (env.NODE_ENV || 'development').trim();

  const apiKey = typeof env.WISP_API_KEY === 'string' ? env.WISP_API_KEY.trim() : '';
  if (!apiKey) {
    errors.push('WISP_API_KEY is required');
  } else if (PLACEHOLDER_API_KEYS.has(apiKey.toLowerCase())) {
    errors.push('WISP_API_KEY must be changed from the example placeholder value');
  } else if (apiKey.length < 8) {
    errors.push('WISP_API_KEY must be at least 8 characters long');
  }

  let defaultTargetNumber = null;
  if (env.DEFAULT_TARGET_NUMBER !== undefined && String(env.DEFAULT_TARGET_NUMBER).trim() !== '') {
    const normalized = normalizePhoneNumber(env.DEFAULT_TARGET_NUMBER);
    if (!normalized) {
      errors.push('DEFAULT_TARGET_NUMBER must be a valid international number without spaces (e.g. 919876543210), or left empty');
    } else {
      defaultTargetNumber = normalized;
    }
  }

  const allowedTargetNumbers = [];
  if (env.ALLOWED_TARGET_NUMBERS !== undefined && String(env.ALLOWED_TARGET_NUMBERS).trim() !== '') {
    const parts = String(env.ALLOWED_TARGET_NUMBERS).split(',');
    for (const part of parts) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const normalized = normalizePhoneNumber(trimmed);
      if (!normalized) {
        errors.push(`ALLOWED_TARGET_NUMBERS contains an invalid international number: "${trimmed}"`);
      } else if (!allowedTargetNumbers.includes(normalized)) {
        allowedTargetNumbers.push(normalized);
      }
    }
  }

  const sessionName = (env.WHATSAPP_SESSION_NAME !== undefined && String(env.WHATSAPP_SESSION_NAME).trim() !== '')
    ? String(env.WHATSAPP_SESSION_NAME).trim()
    : 'wisp-session';
  if (!/^[a-zA-Z0-9_-]+$/.test(sessionName)) {
    errors.push('WHATSAPP_SESSION_NAME may only contain letters, numbers, hyphens, and underscores');
  }

  const rawAuthPath = (env.WHATSAPP_AUTH_PATH !== undefined && String(env.WHATSAPP_AUTH_PATH).trim() !== '')
    ? String(env.WHATSAPP_AUTH_PATH).trim()
    : '.wisp_auth';
  const authPath = path.resolve(baseDir, rawAuthPath);

  const puppeteerExecutablePath = (
    env.PUPPETEER_EXECUTABLE_PATH !== undefined &&
    String(env.PUPPETEER_EXECUTABLE_PATH).trim() !== ''
  )
    ? String(env.PUPPETEER_EXECUTABLE_PATH).trim()
    : undefined;

  const messagePrefix = env.MESSAGE_PREFIX !== undefined
    ? String(env.MESSAGE_PREFIX).trim()
    : '[WISP]';

  const maxStoredMessages = parseIntBounded(
    env.MAX_STORED_MESSAGES,
    100,
    'MAX_STORED_MESSAGES',
    1,
    10000,
    errors
  );

  const rawMediaDir = (env.MEDIA_ALLOWED_DIR !== undefined && String(env.MEDIA_ALLOWED_DIR).trim() !== '')
    ? String(env.MEDIA_ALLOWED_DIR).trim()
    : 'media';
  const mediaAllowedDir = path.resolve(baseDir, rawMediaDir);

  const mediaMaxSizeMb = parseIntBounded(
    env.MEDIA_MAX_SIZE_MB,
    16,
    'MEDIA_MAX_SIZE_MB',
    1,
    100,
    errors
  );
  const mediaMaxBytes = mediaMaxSizeMb * 1024 * 1024;

  let webhookUrl = null;
  if (env.WEBHOOK_URL !== undefined && String(env.WEBHOOK_URL).trim() !== '') {
    const rawUrl = String(env.WEBHOOK_URL).trim();
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        errors.push('WEBHOOK_URL must use http:// or https:// protocol');
      } else {
        webhookUrl = parsed.toString();
      }
    } catch {
      errors.push(`WEBHOOK_URL is not a valid URL: "${rawUrl}"`);
    }
  }

  const webhookTimeout = parseIntBounded(
    env.WEBHOOK_TIMEOUT,
    5000,
    'WEBHOOK_TIMEOUT',
    500,
    60000,
    errors
  );

  const webhookRetries = parseIntBounded(
    env.WEBHOOK_RETRIES,
    3,
    'WEBHOOK_RETRIES',
    0,
    10,
    errors
  );

  const logLevel = (env.LOG_LEVEL || 'info').trim().toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(logger.LEVELS, logLevel)) {
    errors.push(`LOG_LEVEL must be one of: ${Object.keys(logger.LEVELS).join(', ')}`);
  }

  if (errors.length > 0) {
    throw new ConfigValidationError(errors);
  }

  return Object.freeze({
    port,
    host,
    nodeEnv,
    apiKey,
    defaultTargetNumber,
    allowedTargetNumbers: Object.freeze(allowedTargetNumbers),
    whatsappSessionName: sessionName,
    whatsappAuthPath: authPath,
    puppeteerExecutablePath,
    messagePrefix,
    maxStoredMessages,
    mediaAllowedDir,
    mediaMaxBytes,
    webhookUrl,
    webhookTimeout,
    webhookRetries,
    logLevel,
  });
}

/**
 * Load .env into process.env and return validated config.
 * Registers secrets and log level with the logger.
 * @param {{ env?: Record<string, string | undefined>, loadEnvFile?: boolean, baseDir?: string }} [options]
 */
function loadConfig(options = {}) {
  const shouldLoadEnvFile = options.loadEnvFile !== false;
  if (shouldLoadEnvFile) {
    dotenv.config({ quiet: true });
  }

  const config = buildConfig(options.env || process.env, { baseDir: options.baseDir });
  logger.setLevel(config.logLevel);
  logger.registerSecrets([config.apiKey]);
  return config;
}

module.exports = {
  ConfigValidationError,
  buildConfig,
  loadConfig,
};
