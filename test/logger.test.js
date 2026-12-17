'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const logger = require('../src/utils/logger');

describe('logger', () => {
  const originalLevel = logger.getLevel();

  beforeEach(() => {
    logger.clearRegisteredSecrets();
    logger.setLevel('info');
  });

  afterEach(() => {
    logger.clearRegisteredSecrets();
    logger.setLevel(originalLevel);
  });

  it('switches log levels safely and ignores unknown levels', () => {
    logger.setLevel('debug');
    assert.equal(logger.getLevel(), 'debug');

    logger.setLevel('nonexistent');
    assert.equal(logger.getLevel(), 'debug');
  });

  it('redacts sensitive object keys recursively', () => {
    const input = {
      recipient: '919000000000',
      apiKey: 'secret-1234',
      headers: {
        'x-api-key': 'secret-5678',
        authorization: 'Bearer abcdef',
      },
      nested: [{ token: 'tok-999', ok: true }],
    };

    const sanitized = logger.redactValue(input);
    assert.equal(sanitized.recipient, '919000000000');
    assert.equal(sanitized.apiKey, '[REDACTED]');
    assert.equal(sanitized.headers['x-api-key'], '[REDACTED]');
    assert.equal(sanitized.headers.authorization, '[REDACTED]');
    assert.equal(sanitized.nested[0].token, '[REDACTED]');
    assert.equal(sanitized.nested[0].ok, true);
  });

  it('redacts registered secret substrings in messages and Error objects', () => {
    logger.registerSecrets(['my_super_secret_api_key']);

    assert.equal(
      logger.redactString('Failed with key my_super_secret_api_key in request'),
      'Failed with key [REDACTED] in request'
    );

    const err = new Error('Unauthorized key: my_super_secret_api_key');
    const redactedErr = logger.redactValue(err);
    assert.equal(redactedErr.message, 'Unauthorized key: [REDACTED]');
  });

  it('handles circular references without throwing', () => {
    const obj = { name: 'wisp' };
    obj.self = obj;
    const result = logger.redactValue(obj);
    assert.equal(result.name, 'wisp');
    assert.equal(result.self, '[Circular]');
  });

  it('respects log level filtering when emitting logs', () => {
    const originalLog = console.log;
    const originalError = console.error;
    const captured = [];

    console.log = (msg) => captured.push(msg);
    console.error = (msg) => captured.push(msg);

    try {
      logger.setLevel('error');
      logger.info('should not appear');
      logger.error('should appear');
      assert.equal(captured.length, 1);
      assert.match(captured[0], /\[ERROR\] should appear/);
    } finally {
      console.log = originalLog;
      console.error = originalError;
    }
  });
});
