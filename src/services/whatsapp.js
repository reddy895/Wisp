'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const logger = require('../utils/logger');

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
    await this.client.initialize();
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
}

module.exports = {
  CONNECTION_STATES,
  resolveBrowserExecutable,
  WhatsAppService,
};
