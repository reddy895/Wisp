'use strict';

const E164_DIGITS_REGEX = /^[1-9]\d{6,14}$/;

/**
 * Normalize a phone number string by trimming and stripping a single optional leading '+'.
 * Returns null if the input is not a valid international phone number (7-15 digits, no leading 0).
 * @param {string|number} input
 * @returns {string|null}
 */
function normalizePhoneNumber(input) {
  if (typeof input !== 'string' && typeof input !== 'number') {
    return null;
  }

  let value = String(input).trim();
  if (!value) {
    return null;
  }

  if (value.startsWith('+')) {
    value = value.slice(1);
  }

  if (!E164_DIGITS_REGEX.test(value)) {
    return null;
  }

  return value;
}

/**
 * Check whether an input represents a valid international phone number.
 * @param {string|number} input
 * @returns {boolean}
 */
function isValidPhoneNumber(input) {
  return normalizePhoneNumber(input) !== null;
}

/**
 * Check if a normalized phone number is allowed by the configured allowlist.
 * If allowlist is empty, all valid numbers are permitted.
 * @param {string} normalizedNumber
 * @param {string[]} allowlist
 * @returns {boolean}
 */
function isNumberAllowed(normalizedNumber, allowlist) {
  if (!Array.isArray(allowlist) || allowlist.length === 0) {
    return true;
  }
  return allowlist.includes(normalizedNumber);
}

/**
 * Convert a normalized international number to a WhatsApp user JID.
 * @param {string} normalizedNumber
 * @returns {string}
 */
function toWhatsAppId(normalizedNumber) {
  const clean = normalizePhoneNumber(normalizedNumber);
  if (!clean) {
    throw new Error('Invalid phone number for WhatsApp JID conversion');
  }
  return `${clean}@c.us`;
}

/**
 * Extract the sender identifier (digits when standard user JID) from a WhatsApp JID.
 * @param {string} jid
 * @returns {string}
 */
function fromWhatsAppId(jid) {
  if (typeof jid !== 'string') {
    return '';
  }
  const [localPart] = jid.split('@');
  if (!localPart) {
    return '';
  }
  const [base] = localPart.split(':');
  return base || '';
}

module.exports = {
  E164_DIGITS_REGEX,
  normalizePhoneNumber,
  isValidPhoneNumber,
  isNumberAllowed,
  toWhatsAppId,
  fromWhatsAppId,
};
