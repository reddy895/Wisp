'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { WebhookService } = require('../src/services/webhookService');

function startTestServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        server,
        url: `http://127.0.0.1:${port}/webhook`,
        close: () => new Promise((res) => server.close(res)),
      });
    });
  });
}

describe('WebhookService', () => {
  it('skips dispatch cleanly when webhookUrl is not configured', async () => {
    const svc = new WebhookService({ webhookUrl: null });
    assert.equal(svc.isEnabled(), false);

    const result = await svc.dispatch({ id: 'm1', body: 'hi' });
    assert.deepEqual(result, { delivered: false, skipped: true, attempts: 0 });
  });

  it('delivers incoming message JSON payload to live HTTP endpoint', async () => {
    let receivedBody = null;
    let receivedEventHeader = null;

    const srv = await startTestServer((req, res) => {
      receivedEventHeader = req.headers['x-wisp-event'];
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        receivedBody = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      });
    });

    try {
      const svc = new WebhookService({ webhookUrl: srv.url, timeoutMs: 2000, maxRetries: 1 });
      const result = await svc.dispatch({
        id: 'msg-100',
        from: '919876543210',
        body: 'Drone detected',
        timestamp: 1700000100,
        type: 'chat',
      });

      assert.equal(result.delivered, true);
      assert.equal(result.attempts, 1);
      assert.equal(result.status, 200);
      assert.equal(receivedEventHeader, 'message.received');
      assert.equal(receivedBody.event, 'message.received');
      assert.equal(receivedBody.data.id, 'msg-100');
      assert.equal(receivedBody.data.body, 'Drone detected');
    } finally {
      await srv.close();
    }
  });

  it('retries transient 503 responses and succeeds on subsequent attempt', async () => {
    let hits = 0;

    const srv = await startTestServer((req, res) => {
      hits += 1;
      req.resume();
      if (hits < 3) {
        res.writeHead(503);
        res.end('Temporarily unavailable');
        return;
      }
      res.writeHead(202);
      res.end('Accepted');
    });

    try {
      const svc = new WebhookService({
        webhookUrl: srv.url,
        timeoutMs: 1000,
        maxRetries: 3,
        baseDelayMs: 20,
      });

      const result = await svc.dispatch({ id: 'msg-retry', body: 'Alert' });
      assert.equal(result.delivered, true);
      assert.equal(result.attempts, 3);
      assert.equal(result.status, 202);
      assert.equal(hits, 3);
    } finally {
      await srv.close();
    }
  });

  it('aborts slow webhook requests after timeoutMs and retries', async () => {
    let hits = 0;

    const srv = await startTestServer((req, res) => {
      hits += 1;
      req.resume();
      setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200);
          res.end('Too late');
        }
      }, 300);
    });

    try {
      const svc = new WebhookService({
        webhookUrl: srv.url,
        timeoutMs: 50,
        maxRetries: 1,
        baseDelayMs: 10,
      });

      const result = await svc.dispatch({ id: 'msg-timeout', body: 'Timeout test' });
      assert.equal(result.delivered, false);
      assert.equal(result.attempts, 2);
      assert.equal(hits, 2);
      assert.match(result.error, /timed out/);
    } finally {
      await srv.close();
    }
  });

  it('does not retry 4xx client errors and rejects non-HTTP webhook URLs', async () => {
    assert.throws(() => new WebhookService({ webhookUrl: 'ftp://example.com/hook' }), /http:\/\/ or https:\/\//);

    let hits = 0;
    const srv = await startTestServer((req, res) => {
      hits += 1;
      req.resume();
      res.writeHead(400);
      res.end('Bad Request');
    });

    try {
      const svc = new WebhookService({
        webhookUrl: srv.url,
        timeoutMs: 1000,
        maxRetries: 3,
        baseDelayMs: 10,
      });

      const result = await svc.dispatch({ id: 'msg-400', body: 'Bad payload' });
      assert.equal(result.delivered, false);
      assert.equal(result.status, 400);
      assert.equal(result.attempts, 1);
      assert.equal(hits, 1);
    } finally {
      await srv.close();
    }
  });

  it('stops after exhausting maxRetries on persistent 500 errors', async () => {
    let hits = 0;
    const srv = await startTestServer((req, res) => {
      hits += 1;
      req.resume();
      res.writeHead(500);
      res.end('Server error');
    });

    try {
      const svc = new WebhookService({
        webhookUrl: srv.url,
        timeoutMs: 1000,
        maxRetries: 2,
        baseDelayMs: 10,
      });

      const result = await svc.dispatch({ id: 'msg-500', body: 'Fail all' });
      assert.equal(result.delivered, false);
      assert.equal(result.status, 500);
      assert.equal(result.attempts, 3);
      assert.equal(hits, 3);
    } finally {
      await srv.close();
    }
  });
});
