'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { AppError, notFoundHandler, errorHandler } = require('../src/middleware/errorHandler');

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

describe('errorHandler', () => {
  it('returns structured 404 JSON from notFoundHandler', () => {
    const req = { method: 'GET', originalUrl: '/api/unknown' };
    const res = createMockRes();
    notFoundHandler(req, res);

    assert.equal(res.statusCode, 404);
    assert.equal(res.body.success, false);
    assert.equal(res.body.error, 'Not Found');
  });

  it('handles malformed JSON entity.parse.failed errors with 400', () => {
    const err = new SyntaxError('Unexpected token');
    err.type = 'entity.parse.failed';
    const res = createMockRes();

    errorHandler(err, { method: 'POST', originalUrl: '/api/send' }, res, () => {});
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.message, 'Malformed JSON request body');
  });

  it('maps AppError status codes and suppresses sensitive details on 500 errors', () => {
    const clientErr = new AppError('Invalid target number', 400, 'INVALID_NUMBER');
    const clientRes = createMockRes();
    errorHandler(clientErr, { method: 'POST', originalUrl: '/api/send' }, clientRes, () => {});
    assert.equal(clientRes.statusCode, 400);
    assert.equal(clientRes.body.message, 'Invalid target number');

    const unexpected = new Error('DB_PASS=secret123');
    const serverRes = createMockRes();
    errorHandler(unexpected, { method: 'GET', originalUrl: '/api/status' }, serverRes, () => {});
    assert.equal(serverRes.statusCode, 500);
    assert.equal(serverRes.body.message, 'An unexpected internal error occurred');
    assert.equal(JSON.stringify(serverRes.body).includes('secret123'), false);
  });
});
