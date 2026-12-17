'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createApiKeyAuth, safeCompareKeys } = require('../src/middleware/apiKeyAuth');

function createMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

function createMockReq(headers = {}) {
  const lower = Object.fromEntries(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])
  );
  return {
    method: 'POST',
    originalUrl: '/api/send',
    ip: '127.0.0.1',
    get(name) {
      return lower[name.toLowerCase()];
    },
  };
}

describe('apiKeyAuth', () => {
  it('compares keys safely regardless of length differences', () => {
    assert.equal(safeCompareKeys('secret-key-1234', 'secret-key-1234'), true);
    assert.equal(safeCompareKeys('secret-key-1234', 'short'), false);
    assert.equal(safeCompareKeys('secret-key-1234', 'secret-key-1235'), false);
    assert.equal(safeCompareKeys('secret-key-1234', null), false);
  });

  it('rejects requests without x-api-key header with 401', () => {
    const middleware = createApiKeyAuth('my-test-key-1234');
    const req = createMockReq();
    const res = createMockRes();
    let calledNext = false;

    middleware(req, res, () => {
      calledNext = true;
    });

    assert.equal(calledNext, false);
    assert.equal(res.statusCode, 401);
    assert.equal(res.body.success, false);
    assert.equal(res.body.error, 'Unauthorized');
  });

  it('rejects requests with wrong x-api-key header with 403', () => {
    const middleware = createApiKeyAuth('my-test-key-1234');
    const req = createMockReq({ 'x-api-key': 'wrong-key' });
    const res = createMockRes();
    let calledNext = false;

    middleware(req, res, () => {
      calledNext = true;
    });

    assert.equal(calledNext, false);
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.error, 'Forbidden');
  });

  it('calls next() when x-api-key matches', () => {
    const middleware = createApiKeyAuth('my-test-key-1234');
    const req = createMockReq({ 'x-api-key': 'my-test-key-1234' });
    const res = createMockRes();
    let calledNext = false;

    middleware(req, res, () => {
      calledNext = true;
    });

    assert.equal(calledNext, true);
  });

  it('throws on invalid middleware setup without expected key', () => {
    assert.throws(() => createApiKeyAuth(''), /non-empty expectedApiKey/);
  });
});
