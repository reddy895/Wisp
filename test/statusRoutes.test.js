'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createStatusRoutes } = require('../src/routes/statusRoutes');

function listenEphemeral(app) {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise((res) => server.close(res)),
      });
    });
  });
}

describe('statusRoutes', () => {
  it('GET /api/status returns connection state, readiness, uptime, and counters', async () => {
    const app = express();
    const mockWhatsappService = {
      getStatus: () => ({
        connectionStatus: 'Connected',
        ready: true,
        authenticated: true,
        uptimeSeconds: 42,
        messagesSent: 3,
        messagesReceived: 7,
      }),
    };
    app.use('/api', createStatusRoutes({ whatsappService: mockWhatsappService }));

    const srv = await listenEphemeral(app);
    try {
      const response = await fetch(`${srv.baseUrl}/api/status`);
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.equal(body.success, true);
      assert.equal(body.service, 'wisp');
      assert.equal(body.connectionStatus, 'Connected');
      assert.equal(body.ready, true);
      assert.equal(body.authenticated, true);
      assert.equal(body.uptimeSeconds, 42);
      assert.equal(body.messagesSent, 3);
      assert.equal(body.messagesReceived, 7);
    } finally {
      await srv.close();
    }
  });
});
