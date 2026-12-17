'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const logger = require('../utils/logger');
const { AppError } = require('../middleware/errorHandler');
const {
  toWhatsAppId,
  fromWhatsAppId,
  normalizePhoneNumber,
} = require('../utils/phoneValidator');
const {
  validateLocalMediaPath,
  assertSafeResolvedMediaUrl,
} = require('../utils/mediaValidator');

const CONNECTION_STATES = Object.freeze({
  INITIALIZING: 'Initializing',
  WAITING_FOR_QR: 'Waiting for QR scan',
  AUTHENTICATED: 'Authenticated',
  CONNECTED: 'Connected',
  DISCONNECTED: 'Disconnected',
  AUTH_FAILURE: 'Authentication failure',
});

/**
 * Locate a Chromium/Chrome executable across Linux and Windows if PUPPETEER_EXECUTABLE_PATH is not set
 * or Puppeteer's bundled browser is absent.
 * @param {string | undefined} configuredPath
 * @returns {string | undefined}
 */
function resolveBrowserExecutable(configuredPath) {
  if (configuredPath && fs.existsSync(configuredPath)) {
    return configuredPath;
  }

  const candidates = process.platform === 'win32'
    ? [
        path.join(process.env['PROGRAMFILES'] || 'C:\\Program Files', 'Google\\Chrome\\Application\\chrome.exe'),
        path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Google\\Chrome\\Application\\chrome.exe'),
        path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
      ]
    : [
        '/usr/bin/google-chrome',
        '/usr/bin/google-chrome-stable',
        '/usr/bin/chromium',
        '/usr/bin/chromium-browser',
        '/snap/bin/chromium',
      ];

  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }

  return undefined;
}

class WhatsAppService {
  /**
   * @param {{
   *   config: object,
   *   messageService: import('./messageService').MessageService,
   *   webhookService: import('./webhookService').WebhookService,
   *   deps?: {
   *     Client?: typeof Client,
   *     LocalAuth?: typeof LocalAuth,
   *     MessageMedia?: typeof MessageMedia,
   *     qrcode?: typeof qrcode,
   *     executablePath?: string
   *   }
   * }} options
   */
  constructor({ config, messageService, webhookService, deps = {} }) {
    this.config = config;
    this.messageService = messageService;
    this.webhookService = webhookService;

    this.ClientClass = deps.Client || Client;
    this.LocalAuthClass = deps.LocalAuth || LocalAuth;
    this.MessageMediaClass = deps.MessageMedia || MessageMedia;
    this.qrcodeLib = deps.qrcode || qrcode;
    this.executablePath = deps.executablePath !== undefined
      ? deps.executablePath
      : resolveBrowserExecutable(config.puppeteerExecutablePath || process.env.PUPPETEER_EXECUTABLE_PATH);

    this.connectionStatus = CONNECTION_STATES.INITIALIZING;
    this.isReady = false;
    this.isAuthenticated = false;
    this.lastDisconnectReason = null;
    this.startedAt = Date.now();
    this.client = null;
    this.isShuttingDown = false;
  }

  /**
   * Transition internal connection state and emit clear status log.
   * @param {string} nextState
   * @param {Record<string, unknown>} [meta]
   */
  setState(nextState, meta) {
    this.connectionStatus = nextState;
    logger.info(`WhatsApp state: ${nextState}`, meta);
  }

  /**
   * Build Puppeteer launch options suitable for headless execution on Linux and Windows.
   * @returns {object}
   */
  buildPuppeteerOptions() {
    const args = [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
    ];

    const opts = {
      headless: true,
      args,
    };

    if (this.executablePath) {
      opts.executablePath = this.executablePath;
    }

    return opts;
  }

  /**
   * Initialize the whatsapp-web.js client with LocalAuth session persistence.
   * @returns {Promise<void>}
   */
  async initialize() {
    if (this.client) {
      return;
    }

    this.setState(CONNECTION_STATES.INITIALIZING, {
      sessionName: this.config.whatsappSessionName,
    });

    this.client = new this.ClientClass({
      authStrategy: new this.LocalAuthClass({
        clientId: this.config.whatsappSessionName,
        dataPath: this.config.whatsappAuthPath,
      }),
      puppeteer: this.buildPuppeteerOptions(),
    });

    this.attachEventListeners();
    try {
      await this.client.initialize();
    } catch (err) {
      this.isReady = false;
      this.isAuthenticated = false;
      this.lastDisconnectReason = err?.message || 'WhatsApp client initialization failed';
      this.client = null;
      this.setState(CONNECTION_STATES.DISCONNECTED, { reason: this.lastDisconnectReason });
      throw err;
    }
  }

  /**
   * Register WhatsApp lifecycle and QR events on the underlying client.
   */
  attachEventListeners() {
    this.client.on('qr', (qr) => {
      this.isReady = false;
      this.isAuthenticated = false;
      this.setState(CONNECTION_STATES.WAITING_FOR_QR);
      console.log('\nScan this QR code in WhatsApp -> Linked Devices -> Link a Device:\n');
      this.qrcodeLib.generate(qr, { small: true });
      console.log('');
    });

    this.client.on('authenticated', () => {
      this.isAuthenticated = true;
      this.lastDisconnectReason = null;
      this.setState(CONNECTION_STATES.AUTHENTICATED);
    });

    this.client.on('ready', () => {
      this.isAuthenticated = true;
      this.isReady = true;
      this.lastDisconnectReason = null;
      this.setState(CONNECTION_STATES.CONNECTED);
    });

    this.client.on('auth_failure', (message) => {
      this.isReady = false;
      this.isAuthenticated = false;
      this.lastDisconnectReason = message || 'Authentication failure';
      this.setState(CONNECTION_STATES.AUTH_FAILURE, { reason: this.lastDisconnectReason });
    });

    this.client.on('disconnected', (reason) => {
      this.isReady = false;
      this.isAuthenticated = false;
      this.lastDisconnectReason = reason || 'Disconnected';
      this.setState(CONNECTION_STATES.DISCONNECTED, { reason: this.lastDisconnectReason });
    });

    this.client.on('change_state', (state) => {
      logger.debug('WhatsApp internal state changed', { state });
    });

    this.client.on('message', (msg) => {
      this.handleIncomingMessage(msg).catch((err) => {
        logger.error('Failed to process incoming WhatsApp message', { error: err });
      });
    });
  }

  /**
   * Normalize and filter a raw whatsapp-web.js message into WISP's standard schema.
   * Returns `{ ignoreReason }` when the message should not be stored/forwarded.
   * @param {object} rawMessage
   * @returns {{ message?: object, ignoreReason?: string }}
   */
  normalizeIncomingMessage(rawMessage) {
    if (!rawMessage) {
      return { ignoreReason: 'empty_message' };
    }

    if (rawMessage.fromMe) {
      return { ignoreReason: 'outgoing_self_message' };
    }

    if (
      rawMessage.isStatus ||
      rawMessage.from === 'status@broadcast' ||
      (typeof rawMessage.from === 'string' && rawMessage.from.endsWith('@newsletter'))
    ) {
      return { ignoreReason: 'ignored_broadcast' };
    }

    const messageId = rawMessage?.id?._serialized || rawMessage?.id?.id;
    if (!messageId) {
      return { ignoreReason: 'missing_message_id' };
    }

    const sender = fromWhatsAppId(rawMessage.from);
    if (!sender) {
      return { ignoreReason: 'missing_sender' };
    }

    return {
      message: {
        id: messageId,
        from: sender,
        body: typeof rawMessage.body === 'string' ? rawMessage.body : '',
        timestamp: Number.isFinite(rawMessage.timestamp)
          ? rawMessage.timestamp
          : Math.floor(Date.now() / 1000),
        type: rawMessage.type || 'chat',
        hasMedia: Boolean(rawMessage.hasMedia),
      },
    };
  }

  /**
   * Process an incoming WhatsApp message, store it in memory with deduplication,
   * and dispatch to the configured webhook URL if enabled.
   * @param {object} rawMessage
   * @returns {Promise<{ processed: boolean, duplicate?: boolean, reason?: string }>}
   */
  async handleIncomingMessage(rawMessage) {
    const normalized = this.normalizeIncomingMessage(rawMessage);
    if (!normalized.message) {
      return { processed: false, reason: normalized.ignoreReason };
    }

    const result = this.messageService.addIncomingMessage(normalized.message);

    if (result.duplicate) {
      logger.debug('Skipped duplicate incoming message', { messageId: normalized.message.id });
      return { processed: false, duplicate: true };
    }

    logger.info('Received WhatsApp message', {
      messageId: result.message.id,
      from: result.message.from,
      type: result.message.type,
      hasMedia: result.message.hasMedia,
    });

    if (this.webhookService.isEnabled()) {
      await this.webhookService.dispatch(result.message);
    }

    return { processed: true, duplicate: false };
  }

  /**
   * Ensure the WhatsApp client is connected and ready before sending.
   */
  ensureReady() {
    if (!this.client || !this.isReady) {
      throw new AppError(
        `WhatsApp client is not ready (current state: ${this.connectionStatus})`,
        503,
        'WHATSAPP_NOT_READY'
      );
    }
  }

  /**
   * Apply optional MESSAGE_PREFIX without duplicating an already prefixed message.
   * @param {string} message
   * @returns {string}
   */
  formatOutgoingText(message) {
    const trimmed = String(message).trim();
    const prefix = this.config.messagePrefix;
    if (!prefix) {
      return trimmed;
    }
    if (trimmed.startsWith(prefix)) {
      return trimmed;
    }
    return `${prefix} ${trimmed}`;
  }

  /**
   * Send a plain text WhatsApp message to a normalized recipient number.
   * @param {string} number
   * @param {string} message
   * @returns {Promise<{ messageId: string | null, to: string, body: string, timestamp: number }>}
   */
  async sendTextMessage(number, message) {
    this.ensureReady();

    const normalized = normalizePhoneNumber(number);
    if (!normalized) {
      throw new AppError('Invalid recipient phone number', 400, 'INVALID_PHONE_NUMBER');
    }

    if (typeof message !== 'string' || !message.trim()) {
      throw new AppError('Message body must be a non-empty string', 400, 'INVALID_MESSAGE');
    }

    const chatId = toWhatsAppId(normalized);
    const formattedBody = this.formatOutgoingText(message);

    const sent = await this.client.sendMessage(chatId, formattedBody);
    this.messageService.recordSentMessage();

    return {
      messageId: sent?.id?._serialized || sent?.id?.id || null,
      to: normalized,
      body: formattedBody,
      timestamp: sent?.timestamp || Math.floor(Date.now() / 1000),
    };
  }

  /**
   * Send a media message (image, video, PDF, or document) from a validated local path or public URL.
   * @param {{ number: string, filePath?: string, url?: string, caption?: string }} params
   * @returns {Promise<{ messageId: string | null, to: string, source: string, mimetype: string | null, caption: string | null, timestamp: number }>}
   */
  async sendMediaMessage({ number, filePath, url, caption }) {
    this.ensureReady();

    const normalized = normalizePhoneNumber(number);
    if (!normalized) {
      throw new AppError('Invalid recipient phone number', 400, 'INVALID_PHONE_NUMBER');
    }

    const hasFilePath = typeof filePath === 'string' && filePath.trim() !== '';
    const hasUrl = typeof url === 'string' && url.trim() !== '';

    if (hasFilePath === hasUrl) {
      throw new AppError(
        'Provide exactly one of filePath or url',
        400,
        'INVALID_MEDIA_SOURCE'
      );
    }

    let media;
    let sourceType;
    if (hasFilePath) {
      const validated = validateLocalMediaPath(filePath, {
        allowedDir: this.config.mediaAllowedDir,
        maxBytes: this.config.mediaMaxBytes,
      });
      media = this.MessageMediaClass.fromFilePath(validated.safePath);
      sourceType = 'local';
    } else {
      const validated = await assertSafeResolvedMediaUrl(url);
      media = await this.MessageMediaClass.fromUrl(validated.safeUrl, {
        unsafeMime: true,
      });
      sourceType = 'url';
    }

    const hasCaption = typeof caption === 'string' && caption.trim() !== '';
    const formattedCaption = hasCaption ? this.formatOutgoingText(caption) : undefined;
    const sendOptions = formattedCaption ? { caption: formattedCaption } : {};

    const chatId = toWhatsAppId(normalized);
    const sent = await this.client.sendMessage(chatId, media, sendOptions);
    this.messageService.recordSentMessage();

    return {
      messageId: sent?.id?._serialized || sent?.id?.id || null,
      to: normalized,
      source: sourceType,
      mimetype: media?.mimetype || null,
      caption: formattedCaption || null,
      timestamp: sent?.timestamp || Math.floor(Date.now() / 1000),
    };
  }

  /**
   * Return current status snapshot without exposing session credentials.
   * @returns {object}
   */
  getStatus() {
    const stats = this.messageService.getStats();
    return {
      connectionStatus: this.connectionStatus,
      ready: this.isReady,
      authenticated: this.isAuthenticated,
      uptimeSeconds: Math.floor((Date.now() - this.startedAt) / 1000),
      messagesSent: stats.sentCount,
      messagesReceived: stats.receivedCount,
      ...(this.lastDisconnectReason ? { lastDisconnectReason: this.lastDisconnectReason } : {}),
    };
  }

  /**
   * Gracefully shut down the WhatsApp client and release Chromium resources.
   * @returns {Promise<void>}
   */
  async destroy() {
    if (this.isShuttingDown) {
      return;
    }
    this.isShuttingDown = true;
    this.isReady = false;

    const activeClient = this.client;
    this.client = null;

    if (activeClient && typeof activeClient.destroy === 'function') {
      try {
        await activeClient.destroy();
      } catch (err) {
        logger.warn('Error while destroying WhatsApp client during shutdown', { error: err });
      }
    }

    if (this.connectionStatus !== CONNECTION_STATES.DISCONNECTED) {
      this.lastDisconnectReason = 'Process shutdown';
      this.setState(CONNECTION_STATES.DISCONNECTED, { reason: 'Process shutdown' });
    }
  }
}

module.exports = {
  CONNECTION_STATES,
  resolveBrowserExecutable,
  WhatsAppService,
};
