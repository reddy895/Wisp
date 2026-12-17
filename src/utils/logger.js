'use strict';

const LEVELS = {
  error: 0,
  warn: 1,
  info: 2,
  debug: 3,
};

const SENSITIVE_KEY_PATTERN = /(api[-_]?key|authorization|token|secret|password|credential|session[-_]?data|wisp_api_key)/i;

let currentLevel = LEVELS[(process.env.LOG_LEVEL || 'info').toLowerCase()] ?? LEVELS.info;
const registeredSecrets = new Set();

/**
 * Set active log level. Falls back to 'info' if unrecognized.
 * @param {string} level
 */
function setLevel(level) {
  if (typeof level !== 'string') return;
  const normalized = level.trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(LEVELS, normalized)) {
    currentLevel = LEVELS[normalized];
  }
}

/**
 * Get current active log level name.
 * @returns {string}
 */
function getLevel() {
  return Object.keys(LEVELS).find((key) => LEVELS[key] === currentLevel) || 'info';
}

/**
 * Register secret strings that must always be masked in log output.
 * @param {string[]} secrets
 */
function registerSecrets(secrets) {
  if (!Array.isArray(secrets)) return;
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.trim().length >= 4) {
      registeredSecrets.add(secret.trim());
    }
  }
}

/**
 * Clear registered secrets (primarily for test isolation).
 */
function clearRegisteredSecrets() {
  registeredSecrets.clear();
}

/**
 * Replace any registered secret substrings in text.
 * @param {string} text
 * @returns {string}
 */
function redactString(text) {
  if (typeof text !== 'string') return text;
  let output = text;
  for (const secret of registeredSecrets) {
    if (output.includes(secret)) {
      output = output.split(secret).join('[REDACTED]');
    }
  }
  return output;
}

/**
 * Recursively redact sensitive fields from metadata objects.
 * @param {unknown} value
 * @param {WeakSet<object>} [seen]
 * @returns {unknown}
 */
function redactValue(value, seen = new WeakSet()) {
  if (value === null || value === undefined) {
    return value;
  }

  if (typeof value === 'string') {
    return redactString(value);
  }

  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactString(value.message),
      ...(value.code ? { code: value.code } : {}),
    };
  }

  if (typeof value !== 'object') {
    return value;
  }

  if (seen.has(value)) {
    return '[Circular]';
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, seen));
  }

  const sanitized = {};
  for (const [key, val] of Object.entries(value)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      sanitized[key] = '[REDACTED]';
    } else {
      sanitized[key] = redactValue(val, seen);
    }
  }
  return sanitized;
}

/**
 * Format and emit a log entry if level is enabled.
 * @param {'error'|'warn'|'info'|'debug'} level
 * @param {string} message
 * @param {Record<string, unknown>} [meta]
 */
function log(level, message, meta) {
  const numericLevel = LEVELS[level];
  if (numericLevel === undefined || numericLevel > currentLevel) {
    return;
  }

  const timestamp = new Date().toISOString();
  const safeMessage = redactString(String(message));
  let line = `[${timestamp}] [${level.toUpperCase()}] ${safeMessage}`;

  if (meta !== undefined) {
    const safeMeta = redactValue(meta);
    try {
      line += ` ${JSON.stringify(safeMeta)}`;
    } catch {
      line += ' [Unserializable metadata]';
    }
  }

  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

module.exports = {
  LEVELS,
  setLevel,
  getLevel,
  registerSecrets,
  clearRegisteredSecrets,
  redactString,
  redactValue,
  error: (message, meta) => log('error', message, meta),
  warn: (message, meta) => log('warn', message, meta),
  info: (message, meta) => log('info', message, meta),
  debug: (message, meta) => log('debug', message, meta),
};
