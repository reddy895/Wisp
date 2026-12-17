'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startServer } = require('../src/server');

class IntegrationStubClient extends EventEmitter {
  constructor() {
    super();
    this.sentMessages = [];
  }
  async initialize() {}
  async sendMessage(chatId, content, options = {}) {
    this.sentMessages.push({ chatId, content, options });
    return {
      id: { _serialized: `wisp-out-${this.sentMessages.length}` },
      timestamp: Math.floor(Date.now() / 1000),
    };
  }
  async destroy() {}
}

class StubLocalAuth {}

const StubMessageMedia = {
  fromFilePath(filePath) {
    return { mimetype: 'application/pdf', filename: path.basename(filePath) };
  },
};

describe('Full WISP incoming -> webhook -> reply flow', () => {
  let tempDir;
  let webhookServer;
  let webhookUrl;
  let receivedWebhooks;
  let runtime;
  let baseUrl;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wisp-int-test-'));
    const mediaDir = path.join(tempDir, 'media');
    fs.mkdirSync(mediaDir, { recursive: true });
    fs.writeFileSync(path.join(mediaDir, 'report.pdf'), '%PDF-1.4\n%WISP test');

    receivedWebhooks = [];
    webhookServer = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        receivedWebhooks.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ received: true }));
      });
    });

    await new Promise((resolve) => webhookServer.listen(0, '127.0.0.1', resolve));
    const webhookPort = webhookServer.address().port;
    webhookUrl = `http://127.0.0.1:${webhookPort}/incoming`;

    const config = {
      port: 0,
      host: '127.0.0.1',
      nodeEnv: 'test',
      apiKey: 'integration_test_secret_key',
      defaultTargetNumber: '919876543210',
      allowedTargetNumbers: ['919876543210'],
      whatsappSessionName: 'wisp-int',
      whatsappAuthPath: path.join(tempDir, '.wisp_auth'),
      messagePrefix: '[WISP]',
      maxStoredMessages: 50,
      mediaAllowedDir: mediaDir,
      mediaMaxBytes: 5 * 1024 * 1024,
      webhookUrl,
      webhookTimeout: 2000,
      webhookRetries: 1,
      logLevel: 'warn',
    };

    runtime = await startServer({
      config,
      whatsappDeps: {
        Client: IntegrationStubClient,
        LocalAuth: StubLocalAuth,
        MessageMedia: StubMessageMedia,
        qrcode: { generate: () => {} },
        executablePath: '/usr/bin/google-chrome',
      },
    });

    baseUrl = `http://127.0.0.1:${runtime.server.address().port}`;
  });

  afterEach(async () => {
    if (runtime) await runtime.shutdown('test');
    if (webhookServer) await new Promise((res) => webhookServer.close(res));
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('handles incoming webhook delivery, message retrieval, text/media reply, and disconnect guard', async () => {
    runtime.whatsappService.client.emit('authenticated');
    runtime.whatsappService.client.emit('ready');

    // Simulate incoming WhatsApp message
    runtime.whatsappService.client.emit('message', {
      id: { _serialized: 'false_919876543210@c.us_INT1' },
      from: '919876543210@c.us',
      body: 'STATUS?',
      timestamp: 1700002000,
      type: 'chat',
      hasMedia: false,
      fromMe: false,
    });

    // Wait briefly for async webhook delivery
    await new Promise((res) => setTimeout(res, 60));

    assert.equal(receivedWebhooks.length, 1);
    assert.equal(receivedWebhooks[0].event, 'message.received');
    assert.equal(receivedWebhooks[0].data.body, 'STATUS?');
    assert.equal(receivedWebhooks[0].data.from, '919876543210');

    // Verify /api/messages/latest
    const latestRes = await fetch(`${baseUrl}/api/messages/latest`, {
      headers: { 'x-api-key': 'integration_test_secret_key' },
    });
    const latestBody = await latestRes.json();
    assert.equal(latestBody.message.id, 'false_919876543210@c.us_INT1');

    // Reply via /api/send using DEFAULT_TARGET_NUMBER
    const sendRes = await fetch(`${baseUrl}/api/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': 'integration_test_secret_key',
      },
      body: JSON.stringify({ message: 'All systems nominal' }),
    });
    assert.equal(sendRes.status, 200);

    // Send PDF via /api/send-media
    const mediaRes = await fetch(`${baseUrl}/api/send-media`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': 'integration_test_secret_key',
      },
      body: JSON.stringify({ filePath: 'report.pdf', caption: 'Latest report' }),
    });
    assert.equal(mediaRes.status, 200);

    // Check /api/status counters
    const statusRes = await fetch(`${baseUrl}/api/status`);
    const statusBody = await statusRes.json();
    assert.equal(statusBody.connectionStatus, 'Connected');
    assert.equal(statusBody.ready, true);
    assert.equal(statusBody.messagesReceived, 1);
    assert.equal(statusBody.messagesSent, 2);

    // Simulate disconnect and verify 503 guard
    runtime.whatsappService.client.emit('disconnected', 'LOGOUT');
    const afterDisconnect = await fetch(`${baseUrl}/api/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': 'integration_test_secret_key',
      },
      body: JSON.stringify({ message: 'Should fail' }),
    });
    assert.equal(afterDisconnect.status, 503);
  });
});
