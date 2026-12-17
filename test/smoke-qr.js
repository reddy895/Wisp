'use strict';

/**
 * Live smoke test for real whatsapp-web.js + headless Chrome + LocalAuth + terminal QR rendering.
 * Uses an isolated temporary auth directory and exits cleanly once QR state is reached.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { startServer } = require('../src/server');
const { CONNECTION_STATES } = require('../src/services/whatsapp');

async function main() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wisp-qr-smoke-'));
  const mediaDir = path.join(tempDir, 'media');
  fs.mkdirSync(mediaDir, { recursive: true });

  const config = {
    port: 0,
    host: '127.0.0.1',
    nodeEnv: 'test',
    apiKey: 'smoke_qr_verification_key',
    defaultTargetNumber: null,
    allowedTargetNumbers: [],
    whatsappSessionName: 'wisp-qr-smoke',
    whatsappAuthPath: path.join(tempDir, '.wisp_auth'),
    messagePrefix: '[WISP]',
    maxStoredMessages: 20,
    mediaAllowedDir: mediaDir,
    mediaMaxBytes: 1024 * 1024,
    webhookUrl: null,
    webhookTimeout: 2000,
    webhookRetries: 0,
    logLevel: 'info',
  };

  let runtime = null;
  try {
    runtime = await startServer({ config });
    const { port } = runtime.server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    const deadline = Date.now() + 45000;
    let reachedQr = false;
    let lastStatus = null;

    while (Date.now() < deadline) {
      const res = await fetch(`${baseUrl}/api/status`);
      lastStatus = await res.json();

      if (lastStatus.connectionStatus === CONNECTION_STATES.WAITING_FOR_QR) {
        reachedQr = true;
        break;
      }

      if (lastStatus.connectionStatus === CONNECTION_STATES.CONNECTED) {
        reachedQr = true;
        break;
      }

      await delay(500);
    }

    assert.equal(
      reachedQr,
      true,
      `Expected WISP to reach "${CONNECTION_STATES.WAITING_FOR_QR}", last status: ${JSON.stringify(lastStatus)}`
    );

    const earlySend = await fetch(`${baseUrl}/api/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': config.apiKey,
      },
      body: JSON.stringify({ number: '919876543210', message: 'Smoke check' }),
    });
    assert.equal(earlySend.status, 503);

    console.log('QR smoke verification passed:', lastStatus);
  } finally {
    if (runtime) {
      await runtime.shutdown('smoke-complete');
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('QR smoke verification failed:', err);
  process.exit(1);
});

