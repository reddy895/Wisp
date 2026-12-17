'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../src/app');
const { MessageService } = require('../src/services/messageService');
const { WhatsAppService } = require('../src/services/whatsapp');

class StubClient extends EventEmitter {
  async initialize() {}
  async sendMessage(chatId, content, options = {}) {
    return {
      id: { _serialized: `mock-${Date.now()}` },
      timestamp: 1700001000,
      chatId,
      content,
      options,
    };
  }
  async destroy() {}
}

class StubLocalAuth {}

const StubMessageMedia = {
  fromFilePath(p) {
    return { mimetype: 'image/png', filename: path.basename(p) };
  },
  async fromUrl(u) {
    return { mimetype: 'application/pdf', filename: 'doc.pdf', url: u };
  },
};

function startTestApp(configOverrides = {}) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wisp-routes-test-'));
  const mediaDir = path.join(tempDir, 'media');
  fs.mkdirSync(mediaDir, { recursive: true });
  fs.writeFileSync(path.join(mediaDir, 'sample.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));

  const config = {
    apiKey: 'test_api_key_987654',
    defaultTargetNumber: '919876543210',
    allowedTargetNumbers: ['919876543210', '14155552671'],
    whatsappSessionName: 'wisp-route-test',
    whatsappAuthPath: path.join(tempDir, '.wisp_auth'),
    messagePrefix: '[WISP]',
    maxStoredMessages: 50,
    mediaAllowedDir: mediaDir,
    mediaMaxBytes: 1024 * 1024,
    ...configOverrides,
  };

  const messageService = new MessageService({ maxStoredMessages: config.maxStoredMessages });
  const webhookService = { isEnabled: () => false, dispatch: async () => ({ delivered: false }) };
  const whatsappService = new WhatsAppService({
    config,
    messageService,
    webhookService,
    deps: {
      Client: StubClient,
      LocalAuth: StubLocalAuth,
      MessageMedia: StubMessageMedia,
      qrcode: { generate: () => {} },
      executablePath: '/usr/bin/google-chrome',
    },
  });

  const app = createApp({ config, whatsappService, messageService });
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        config,
        tempDir,
        mediaDir,
        messageService,
        whatsappService,
        close: () =>
          new Promise((res) => {
            server.close(() => {
              fs.rmSync(tempDir, { recursive: true, force: true });
              res();
            });
          }),
      });
    });
  });
}

describe('POST /api/send', () => {
  let ctx;

  beforeEach(async () => {
    ctx = await startTestApp();
    await ctx.whatsappService.initialize();
  });

  afterEach(async () => {
    await ctx.whatsappService.destroy();
    await ctx.close();
  });

  it('requires valid x-api-key header', async () => {
    const resMissing = await fetch(`${ctx.baseUrl}/api/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Hello' }),
    });
    assert.equal(resMissing.status, 401);

    const resWrong = await fetch(`${ctx.baseUrl}/api/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': 'bad-key' },
      body: JSON.stringify({ message: 'Hello' }),
    });
    assert.equal(resWrong.status, 403);
  });

  it('returns 503 when WhatsApp client is not ready yet', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': ctx.config.apiKey },
      body: JSON.stringify({ message: 'Early bird' }),
    });
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.success, false);
    assert.match(body.message, /not ready/);
  });

  it('sends text to explicit number or falls back to DEFAULT_TARGET_NUMBER', async () => {
    ctx.whatsappService.client.emit('ready');

    const resDefault = await fetch(`${ctx.baseUrl}/api/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': ctx.config.apiKey },
      body: JSON.stringify({ message: 'NexGuard: Accident detected!' }),
    });
    assert.equal(resDefault.status, 200);
    const defaultBody = await resDefault.json();
    assert.equal(defaultBody.success, true);
    assert.equal(defaultBody.data.to, '919876543210');
    assert.equal(defaultBody.data.body, '[WISP] NexGuard: Accident detected!');

    const resExplicit = await fetch(`${ctx.baseUrl}/api/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': ctx.config.apiKey },
      body: JSON.stringify({ number: '14155552671', message: 'Direct ping' }),
    });
    assert.equal(resExplicit.status, 200);
    const explicitBody = await resExplicit.json();
    assert.equal(explicitBody.data.to, '14155552671');
  });

  it('rejects numbers outside ALLOWED_TARGET_NUMBERS and invalid payloads', async () => {
    ctx.whatsappService.client.emit('ready');

    const resDisallowed = await fetch(`${ctx.baseUrl}/api/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': ctx.config.apiKey },
      body: JSON.stringify({ number: '919999999999', message: 'Blocked' }),
    });
    assert.equal(resDisallowed.status, 403);

    const resInvalidNum = await fetch(`${ctx.baseUrl}/api/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': ctx.config.apiKey },
      body: JSON.stringify({ number: 'not-a-number', message: 'Hi' }),
    });
    assert.equal(resInvalidNum.status, 400);

    const resEmptyMsg = await fetch(`${ctx.baseUrl}/api/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': ctx.config.apiKey },
      body: JSON.stringify({ message: '   ' }),
    });
    assert.equal(resEmptyMsg.status, 400);
  });
});

describe('POST /api/send-media', () => {
  let ctx;

  beforeEach(async () => {
    ctx = await startTestApp();
    await ctx.whatsappService.initialize();
    ctx.whatsappService.client.emit('ready');
  });

  afterEach(async () => {
    await ctx.whatsappService.destroy();
    await ctx.close();
  });

  it('sends local media from allowed directory with optional caption', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/send-media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': ctx.config.apiKey },
      body: JSON.stringify({
        filePath: 'sample.png',
        caption: 'Camera frame #4',
      }),
    });

    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.equal(body.data.source, 'local');
    assert.equal(body.data.to, '919876543210');
    assert.equal(body.data.caption, '[WISP] Camera frame #4');
  });

  it('blocks path traversal and conflicting/missing media sources', async () => {
    const resTraversal = await fetch(`${ctx.baseUrl}/api/send-media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': ctx.config.apiKey },
      body: JSON.stringify({ filePath: '../../etc/passwd' }),
    });
    assert.equal(resTraversal.status, 403);

    const resBoth = await fetch(`${ctx.baseUrl}/api/send-media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': ctx.config.apiKey },
      body: JSON.stringify({
        filePath: 'sample.png',
        url: 'https://example.com/doc.pdf',
      }),
    });
    assert.equal(resBoth.status, 400);

    const resPrivateUrl = await fetch(`${ctx.baseUrl}/api/send-media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': ctx.config.apiKey },
      body: JSON.stringify({ url: 'http://127.0.0.1:8080/secret.png' }),
    });
    assert.equal(resPrivateUrl.status, 403);
  });
});

describe('GET /api/messages and GET /api/messages/latest', () => {
  let ctx;

  beforeEach(async () => {
    ctx = await startTestApp();
    await ctx.whatsappService.initialize();
  });

  afterEach(async () => {
    await ctx.whatsappService.destroy();
    await ctx.close();
  });

  it('requires API key and returns empty collection when no messages exist', async () => {
    const unauth = await fetch(`${ctx.baseUrl}/api/messages`);
    assert.equal(unauth.status, 401);

    const listRes = await fetch(`${ctx.baseUrl}/api/messages`, {
      headers: { 'x-api-key': ctx.config.apiKey },
    });
    assert.equal(listRes.status, 200);
    const listBody = await listRes.json();
    assert.equal(listBody.count, 0);
    assert.deepEqual(listBody.messages, []);

    const latestRes = await fetch(`${ctx.baseUrl}/api/messages/latest`, {
      headers: { 'x-api-key': ctx.config.apiKey },
    });
    assert.equal(latestRes.status, 200);
    const latestBody = await latestRes.json();
    assert.equal(latestBody.hasMessage, false);
    assert.equal(latestBody.message, null);
  });

  it('retrieves stored messages with limit/sender filters and latest message', async () => {
    ctx.messageService.addIncomingMessage({
      id: 'm1',
      from: '919111111111',
      body: 'First',
      timestamp: 100,
      type: 'chat',
    });
    ctx.messageService.addIncomingMessage({
      id: 'm2',
      from: '919222222222',
      body: 'Second',
      timestamp: 200,
      type: 'chat',
    });
    ctx.messageService.addIncomingMessage({
      id: 'm3',
      from: '919111111111',
      body: 'Third',
      timestamp: 300,
      type: 'chat',
    });

    const filteredRes = await fetch(`${ctx.baseUrl}/api/messages?sender=919111111111&limit=1`, {
      headers: { 'x-api-key': ctx.config.apiKey },
    });
    assert.equal(filteredRes.status, 200);
    const filteredBody = await filteredRes.json();
    assert.equal(filteredBody.count, 1);
    assert.equal(filteredBody.messages[0].id, 'm3');

    const latestRes = await fetch(`${ctx.baseUrl}/api/messages/latest`, {
      headers: { 'x-api-key': ctx.config.apiKey },
    });
    assert.equal(latestRes.status, 200);
    const latestBody = await latestRes.json();
    assert.equal(latestBody.hasMessage, true);
    assert.equal(latestBody.message.id, 'm3');

    const badLimit = await fetch(`${ctx.baseUrl}/api/messages?limit=abc`, {
      headers: { 'x-api-key': ctx.config.apiKey },
    });
    assert.equal(badLimit.status, 400);
  });
});
