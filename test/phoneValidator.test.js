'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizePhoneNumber,
  isValidPhoneNumber,
  isNumberAllowed,
  toWhatsAppId,
  fromWhatsAppId,
} = require('../src/utils/phoneValidator');

describe('phoneValidator', () => {
  it('normalizes valid international numbers with or without leading +', () => {
    assert.equal(normalizePhoneNumber('919876543210'), '919876543210');
    assert.equal(normalizePhoneNumber('+919876543210'), '919876543210');
    assert.equal(normalizePhoneNumber(' 14155552671 '), '14155552671');
    assert.equal(normalizePhoneNumber(919876543210), '919876543210');
  });

  it('rejects invalid phone formats, placeholders, and out-of-range lengths', () => {
    assert.equal(normalizePhoneNumber(''), null);
    assert.equal(normalizePhoneNumber('919XXXXXXXXX'), null);
    assert.equal(normalizePhoneNumber('0987654321'), null);
    assert.equal(normalizePhoneNumber('12345'), null);
    assert.equal(normalizePhoneNumber('1234567890123456'), null);
    assert.equal(normalizePhoneNumber('+91 9876543210'), null);
    assert.equal(normalizePhoneNumber(null), null);
    assert.equal(isValidPhoneNumber('abc12345'), false);
    assert.equal(isValidPhoneNumber('919876543210'), true);
  });

  it('enforces allowlist when populated and permits all when empty', () => {
    assert.equal(isNumberAllowed('919876543210', []), true);
    assert.equal(isNumberAllowed('919876543210', ['919876543210', '14155552671']), true);
    assert.equal(isNumberAllowed('919000000000', ['919876543210']), false);
  });

  it('converts between normalized numbers and WhatsApp JIDs', () => {
    assert.equal(toWhatsAppId('+919876543210'), '919876543210@c.us');
    assert.throws(() => toWhatsAppId('invalid'), /Invalid phone number/);
    assert.equal(fromWhatsAppId('919876543210@c.us'), '919876543210');
    assert.equal(fromWhatsAppId('919876543210:12@s.whatsapp.net'), '919876543210');
    assert.equal(fromWhatsAppId(''), '');
  });
});
