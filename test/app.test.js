'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startServer } = require('../src/server');

class StubClient extends EventEmitter {
  async initialize() {}
  async sendMessage() {
    return { id: { _serialized: 'id-1' }, timestamp: 1700000000 };
  }
  async destroy() {}
}

class StubLocalAuth {}

describe('WISP server lifecycle', () => {
  let tempDir;
  let runtime;
  let baseUrl;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wisp-server-test-'));
    const mediaDir = path.join(tempDir, 'media');
    fs.mkdirSync(mediaDir, { recursive: true });

    const config = {
      port: 0,
      host: '127.0.0.1',
      nodeEnv: 'test',
      apiKey: 'server_lifecycle_test_key',
      defaultTargetNumber: '919876543210',
      allowedTargetNumbers: [],
      whatsappSessionName: 'wisp-e2e',
      whatsappAuthPath: path.join(tempDir, '.wisp_auth'),
      messagePrefix: '[WISP]',
      maxStoredMessages: 50,
      mediaAllowedDir: mediaDir,
      mediaMaxBytes: 1024 * 1024,
      webhookUrl: null,
      webhookTimeout: 2000,
      webhookRetries: 1,
      logLevel: 'warn',
    };

    runtime = await startServer({
      config,
      whatsappDeps: {
        Client: StubClient,
        LocalAuth: StubLocalAuth,
        qrcode: { generate: () => {} },
        executablePath: '/usr/bin/google-chrome',
      },
    });

    const { port } = runtime.server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterEach(async () => {
    if (runtime) {
      await runtime.shutdown('test');
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('starts on 127.0.0.1, serves /api/status, and returns 404 on unknown routes', async () => {
    const statusRes = await fetch(`${baseUrl}/api/status`);
    assert.equal(statusRes.status, 200);
    const statusBody = await statusRes.json();
    assert.equal(statusBody.service, 'wisp');
    assert.equal(statusBody.connectionStatus, 'Initializing');
    assert.equal(statusRes.headers.get('x-powered-by'), null);

    const notFoundRoot = await fetch(`${baseUrl}/nonexistent`);
    assert.equal(notFoundRoot.status, 404);

    const notFoundApi = await fetch(`${baseUrl}/api/does-not-exist`, {
      headers: { 'x-api-key': 'server_lifecycle_test_key' },
    });
    assert.equal(notFoundApi.status, 404);
  });

  it('allows localhost CORS origin and blocks external browser origins', async () => {
    const okRes = await fetch(`${baseUrl}/api/status`, {
      headers: { Origin: 'http://localhost:5173' },
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get('access-control-allow-origin'), 'http://localhost:5173');

    const blockedRes = await fetch(`${baseUrl}/api/status`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.equal(blockedRes.status, 403);
  });

  it('returns 400 JSON on malformed JSON and array payloads', async () => {
    const malformed = await fetch(`${baseUrl}/api/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': 'server_lifecycle_test_key',
      },
      body: '{"message": "unclosed',
    });
    assert.equal(malformed.status, 400);
    const malformedBody = await malformed.json();
    assert.equal(malformedBody.message, 'Malformed JSON request body');

    const arrayBody = await fetch(`${baseUrl}/api/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': 'server_lifecycle_test_key',
      },
      body: JSON.stringify(['not', 'an', 'object']),
    });
    assert.equal(arrayBody.status, 400);
    const arrayParsed = await arrayBody.json();
    assert.equal(arrayParsed.message, 'Request body must be a JSON object');
  });
});
