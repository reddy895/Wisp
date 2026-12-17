'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startServer } = require('../src/server');
const { buildConfig } = require('../src/config');
const logger = require('../src/utils/logger');

class StubClient extends EventEmitter {
  async initialize() {}
  async sendMessage() {
    throw new Error('Simulated failure with key super_secret_wisp_key_999');
  }
  async destroy() {}
}

class StubLocalAuth {}

describe('Security regression checks', () => {
  let tempDir;
  let runtime;
  let baseUrl;
  const secretKey = 'super_secret_wisp_key_999';

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wisp-sec-test-'));
    const mediaDir = path.join(tempDir, 'media');
    fs.mkdirSync(mediaDir, { recursive: true });

    const built = buildConfig(
      {
        PORT: '3000',
        HOST: '127.0.0.1',
        NODE_ENV: 'production',
        WISP_API_KEY: secretKey,
        WHATSAPP_AUTH_PATH: path.join(tempDir, '.wisp_auth'),
        MEDIA_ALLOWED_DIR: mediaDir,
        WEBHOOK_URL: 'http://127.0.0.1:5999/private-hook',
        LOG_LEVEL: 'info',
      },
      { baseDir: tempDir }
    );
    const config = { ...built, port: 0 };

    logger.registerSecrets([config.apiKey]);

    runtime = await startServer({
      config,
      whatsappDeps: {
        Client: StubClient,
        LocalAuth: StubLocalAuth,
        qrcode: { generate: () => {} },
        executablePath: '/usr/bin/google-chrome',
      },
    });

    baseUrl = `http://127.0.0.1:${runtime.server.address().port}`;
  });

  afterEach(async () => {
    if (runtime) await runtime.shutdown('test');
    logger.clearRegisteredSecrets();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('never leaks API key, auth path, or webhook URL in /api/status', async () => {
    const res = await fetch(`${baseUrl}/api/status`);
    assert.equal(res.status, 200);
    const raw = await res.text();

    assert.equal(raw.includes(secretKey), false);
    assert.equal(raw.includes('.wisp_auth'), false);
    assert.equal(raw.includes('private-hook'), false);
  });

  it('enforces x-api-key on every messaging and retrieval route', async () => {
    const endpoints = [
      { method: 'POST', path: '/api/send', body: { number: '919876543210', message: 'hi' } },
      { method: 'POST', path: '/api/send-media', body: { number: '919876543210', filePath: 'a.png' } },
      { method: 'GET', path: '/api/messages' },
      { method: 'GET', path: '/api/messages/latest' },
    ];

    for (const ep of endpoints) {
      const res = await fetch(`${baseUrl}${ep.path}`, {
        method: ep.method,
        headers: ep.body ? { 'Content-Type': 'application/json' } : {},
        body: ep.body ? JSON.stringify(ep.body) : undefined,
      });
      assert.equal(res.status, 401, `Expected 401 for ${ep.method} ${ep.path}`);
    }
  });

  it('redacts registered secrets from logs and hides 500 error details from HTTP responses', async () => {
    runtime.whatsappService.client.emit('ready');

    const capturedLogs = [];
    const originalError = console.error;
    console.error = (line) => capturedLogs.push(line);

    try {
      const res = await fetch(`${baseUrl}/api/send`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': secretKey,
        },
        body: JSON.stringify({ number: '919876543210', message: 'Trigger error' }),
      });

      assert.equal(res.status, 500);
      const bodyText = await res.text();
      assert.equal(bodyText.includes(secretKey), false);
      assert.equal(capturedLogs.some((l) => l.includes(secretKey)), false);
      assert.equal(capturedLogs.some((l) => l.includes('[REDACTED]')), true);
    } finally {
      console.error = originalError;
    }
  });
});
