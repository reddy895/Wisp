'use strict';

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { buildConfig, loadConfig, ConfigValidationError } = require('../src/config');
const logger = require('../src/utils/logger');

describe('config', () => {
  afterEach(() => {
    logger.clearRegisteredSecrets();
    logger.setLevel('info');
  });

  it('builds valid configuration with sensible defaults', () => {
    const config = buildConfig(
      { WISP_API_KEY: 'super_secret_test_key_123' },
      { baseDir: '/tmp/wisp-test' }
    );

    assert.equal(config.port, 3000);
    assert.equal(config.host, '127.0.0.1');
    assert.equal(config.nodeEnv, 'development');
    assert.equal(config.apiKey, 'super_secret_test_key_123');
    assert.equal(config.defaultTargetNumber, null);
    assert.deepEqual(config.allowedTargetNumbers, []);
    assert.equal(config.whatsappSessionName, 'wisp-session');
    assert.equal(config.whatsappAuthPath, path.resolve('/tmp/wisp-test', '.wisp_auth'));
    assert.equal(config.messagePrefix, '[WISP]');
    assert.equal(config.maxStoredMessages, 100);
    assert.equal(config.webhookUrl, null);
    assert.equal(config.webhookTimeout, 5000);
    assert.equal(config.webhookRetries, 3);
    assert.equal(config.logLevel, 'info');
  });

  it('parses custom numbers, empty prefix, and webhook settings', () => {
    const config = buildConfig({
      PORT: '4050',
      HOST: '127.0.0.1',
      WISP_API_KEY: 'custom_key_9999',
      DEFAULT_TARGET_NUMBER: '+919876543210',
      ALLOWED_TARGET_NUMBERS: '919876543210, 14155552671, 919876543210',
      MESSAGE_PREFIX: '',
      MAX_STORED_MESSAGES: '250',
      WEBHOOK_URL: 'http://127.0.0.1:5001/webhook',
      WEBHOOK_TIMEOUT: '2500',
      WEBHOOK_RETRIES: '2',
      LOG_LEVEL: 'debug',
    });

    assert.equal(config.port, 4050);
    assert.equal(config.defaultTargetNumber, '919876543210');
    assert.deepEqual(config.allowedTargetNumbers, ['919876543210', '14155552671']);
    assert.equal(config.messagePrefix, '');
    assert.equal(config.maxStoredMessages, 250);
    assert.equal(config.webhookUrl, 'http://127.0.0.1:5001/webhook');
    assert.equal(config.webhookTimeout, 2500);
    assert.equal(config.webhookRetries, 2);
    assert.equal(config.logLevel, 'debug');
  });

  it('rejects missing or placeholder API keys and invalid settings', () => {
    assert.throws(
      () =>
        buildConfig({
          WISP_API_KEY: 'change_this_to_a_secure_random_key',
          PORT: '99999',
          DEFAULT_TARGET_NUMBER: '919XXXXXXXXX',
          ALLOWED_TARGET_NUMBERS: 'bad-num',
          WEBHOOK_URL: 'ftp://example.com/hook',
          LOG_LEVEL: 'verbose',
        }),
      (err) => {
        assert.ok(err instanceof ConfigValidationError);
        assert.ok(err.errors.length >= 5);
        return true;
      }
    );
  });

  it('registers API key secret and log level via loadConfig', () => {
    const config = loadConfig({
      loadEnvFile: false,
      env: {
        WISP_API_KEY: 'secret_key_for_logger_test',
        LOG_LEVEL: 'warn',
      },
    });

    assert.equal(logger.getLevel(), 'warn');
    assert.equal(logger.redactString(`Key=${config.apiKey}`), 'Key=[REDACTED]');
  });

  it('parses media bounds and optional PUPPETEER_EXECUTABLE_PATH', () => {
    const config = buildConfig(
      {
        WISP_API_KEY: 'media_and_chrome_test_key',
        MEDIA_ALLOWED_DIR: './custom_media',
        MEDIA_MAX_SIZE_MB: '25',
        PUPPETEER_EXECUTABLE_PATH: '/usr/bin/chromium',
      },
      { baseDir: '/tmp/wisp-base' }
    );

    assert.equal(config.mediaAllowedDir, path.resolve('/tmp/wisp-base', 'custom_media'));
    assert.equal(config.mediaMaxBytes, 25 * 1024 * 1024);
    assert.equal(config.puppeteerExecutablePath, '/usr/bin/chromium');

    assert.throws(
      () =>
        buildConfig({
          WISP_API_KEY: 'media_and_chrome_test_key',
          MEDIA_MAX_SIZE_MB: '500',
        }),
      /MEDIA_MAX_SIZE_MB must be between 1 and 100/
    );
  });
});
