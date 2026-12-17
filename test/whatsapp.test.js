'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { WhatsAppService, CONNECTION_STATES } = require('../src/services/whatsapp');
const { MessageService } = require('../src/services/messageService');

class MockClient extends EventEmitter {
  constructor(options) {
    super();
    this.options = options;
    this.sentPayloads = [];
    this.initialized = false;
    this.destroyed = false;
  }

  async initialize() {
    this.initialized = true;
  }

  async sendMessage(chatId, content, options = {}) {
    this.sentPayloads.push({ chatId, content, options });
    return {
      id: { _serialized: `sent-${this.sentPayloads.length}` },
      timestamp: 1700000500,
    };
  }

  async destroy() {
    this.destroyed = true;
  }
}

class MockLocalAuth {
  constructor(opts) {
    this.opts = opts;
  }
}

const MockMessageMedia = {
  fromFilePath(filePath) {
    return { mimetype: 'image/png', filename: path.basename(filePath), data: 'base64' };
  },
  async fromUrl(url) {
    return { mimetype: 'application/pdf', filename: 'remote.pdf', url };
  },
};

describe('WhatsAppService', () => {
  let tempDir;
  let sampleImage;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wisp-wa-test-'));
    sampleImage = path.join(tempDir, 'alert.png');
    fs.writeFileSync(sampleImage, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  function createService({ webhookService } = {}) {
    const qrCalls = [];
    const messageService = new MessageService({ maxStoredMessages: 50 });
    const mockWebhook = webhookService || {
      isEnabled: () => false,
      dispatch: async () => ({ delivered: false, skipped: true, attempts: 0 }),
    };

    const service = new WhatsAppService({
      config: {
        whatsappSessionName: 'wisp-test',
        whatsappAuthPath: path.join(tempDir, '.wisp_auth'),
        messagePrefix: '[WISP]',
        mediaAllowedDir: tempDir,
        mediaMaxBytes: 1024 * 1024,
      },
      messageService,
      webhookService: mockWebhook,
      deps: {
        Client: MockClient,
        LocalAuth: MockLocalAuth,
        MessageMedia: MockMessageMedia,
        qrcode: {
          generate(qr, opts) {
            qrCalls.push({ qr, opts });
          },
        },
        executablePath: '/usr/bin/google-chrome',
      },
    });

    return { service, messageService, qrCalls };
  }

  it('tracks full lifecycle states: Initializing -> QR -> Authenticated -> Connected -> Disconnected', async () => {
    const { service, qrCalls } = createService();
    const originalLog = console.log;
    console.log = () => {};

    try {
      assert.equal(service.getStatus().connectionStatus, CONNECTION_STATES.INITIALIZING);
      await service.initialize();
      assert.equal(service.client.initialized, true);

      service.client.emit('qr', 'mock-qr-payload');
      assert.equal(service.getStatus().connectionStatus, CONNECTION_STATES.WAITING_FOR_QR);
      assert.equal(qrCalls.length, 1);
      assert.equal(qrCalls[0].qr, 'mock-qr-payload');

      service.client.emit('authenticated');
      assert.equal(service.getStatus().connectionStatus, CONNECTION_STATES.AUTHENTICATED);
      assert.equal(service.getStatus().authenticated, true);
      assert.equal(service.getStatus().ready, false);

      service.client.emit('ready');
      assert.equal(service.getStatus().connectionStatus, CONNECTION_STATES.CONNECTED);
      assert.equal(service.getStatus().ready, true);

      service.client.emit('disconnected', 'NAVIGATION');
      assert.equal(service.getStatus().connectionStatus, CONNECTION_STATES.DISCONNECTED);
      assert.equal(service.getStatus().ready, false);
      assert.equal(service.getStatus().lastDisconnectReason, 'NAVIGATION');

      service.client.emit('auth_failure', 'Invalid session');
      assert.equal(service.getStatus().connectionStatus, CONNECTION_STATES.AUTH_FAILURE);
    } finally {
      console.log = originalLog;
    }
  });

  it('rejects sends when not ready and prefixes outgoing text when ready', async () => {
    const { service, messageService } = createService();
    await service.initialize();

    await assert.rejects(
      () => service.sendTextMessage('919876543210', 'Test'),
      (err) => err.statusCode === 503 && err.code === 'WHATSAPP_NOT_READY'
    );

    service.client.emit('ready');
    const result = await service.sendTextMessage('919876543210', 'Drone detected');
    assert.equal(result.to, '919876543210');
    assert.equal(result.body, '[WISP] Drone detected');
    assert.equal(service.client.sentPayloads[0].chatId, '919876543210@c.us');
    assert.equal(messageService.getStats().sentCount, 1);

    const noDupPrefix = await service.sendTextMessage('919876543210', '[WISP] Already prefixed');
    assert.equal(noDupPrefix.body, '[WISP] Already prefixed');
  });

  it('sends validated local media with optional caption', async () => {
    const { service } = createService();
    await service.initialize();
    service.client.emit('ready');

    const sent = await service.sendMediaMessage({
      number: '919876543210',
      filePath: 'alert.png',
      caption: 'Snapshot',
    });

    assert.equal(sent.source, 'local');
    assert.equal(sent.mimetype, 'image/png');
    assert.equal(sent.caption, '[WISP] Snapshot');
    assert.equal(service.client.sentPayloads[0].options.caption, '[WISP] Snapshot');
  });

  it('processes incoming messages once and dispatches to webhook', async () => {
    const dispatched = [];
    const { service, messageService } = createService({
      webhookService: {
        isEnabled: () => true,
        dispatch: async (msg) => {
          dispatched.push(msg);
          return { delivered: true, attempts: 1 };
        },
      },
    });

    await service.initialize();

    await service.handleIncomingMessage({
      id: { _serialized: 'false_919876543210@c.us_ABC' },
      from: '919876543210@c.us',
      body: 'Status check',
      timestamp: 1700000900,
      type: 'chat',
      hasMedia: false,
      fromMe: false,
    });

    // Duplicate message ID should be ignored
    await service.handleIncomingMessage({
      id: { _serialized: 'false_919876543210@c.us_ABC' },
      from: '919876543210@c.us',
      body: 'Status check',
      timestamp: 1700000900,
      type: 'chat',
      hasMedia: false,
      fromMe: false,
    });

    assert.equal(messageService.getStats().receivedCount, 1);
    assert.equal(dispatched.length, 1);
    assert.equal(dispatched[0].from, '919876543210');

    await service.destroy();
    assert.equal(service.getStatus().connectionStatus, CONNECTION_STATES.DISCONNECTED);
  });

  it('ignores status broadcasts, newsletter messages, and self-sent messages', async () => {
    const { service, messageService } = createService();
    await service.initialize();

    const r1 = await service.handleIncomingMessage({
      id: { _serialized: 'st-1' },
      from: 'status@broadcast',
      body: 'Status',
      isStatus: true,
    });
    const r2 = await service.handleIncomingMessage({
      id: { _serialized: 'nl-1' },
      from: '12345@newsletter',
      body: 'News',
    });
    const r3 = await service.handleIncomingMessage({
      id: { _serialized: 'me-1' },
      from: '919876543210@c.us',
      body: 'Outgoing',
      fromMe: true,
    });
    const r4 = await service.handleIncomingMessage({
      id: { _serialized: 'dev-1' },
      from: '919876543210:4@s.whatsapp.net',
      body: 'Multi-device incoming',
      type: 'image',
      hasMedia: true,
    });

    assert.equal(r1.processed, false);
    assert.equal(r2.processed, false);
    assert.equal(r3.processed, false);
    assert.equal(r4.processed, true);
    assert.equal(messageService.getStats().receivedCount, 1);
    assert.equal(messageService.getLatestMessage().from, '919876543210');
    assert.equal(messageService.getLatestMessage().hasMedia, true);
  });
});
