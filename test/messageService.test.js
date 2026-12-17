'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { MessageService } = require('../src/services/messageService');

describe('MessageService', () => {
  it('stores incoming messages and prevents duplicate processing', () => {
    const svc = new MessageService({ maxStoredMessages: 10 });

    const first = svc.addIncomingMessage({
      id: 'msg-1',
      from: '919876543210',
      body: 'Hello WISP',
      timestamp: 1700000001,
      type: 'chat',
    });
    assert.equal(first.stored, true);
    assert.equal(first.duplicate, false);

    const dup = svc.addIncomingMessage({
      id: 'msg-1',
      from: '919876543210',
      body: 'Hello WISP',
      timestamp: 1700000001,
      type: 'chat',
    });
    assert.equal(dup.stored, false);
    assert.equal(dup.duplicate, true);
    assert.equal(svc.getStats().receivedCount, 1);
    assert.equal(svc.getStats().storedCount, 1);
  });

  it('caps stored messages at maxStoredMessages while keeping accurate receivedCount', () => {
    const svc = new MessageService({ maxStoredMessages: 3 });

    for (let i = 1; i <= 5; i += 1) {
      svc.addIncomingMessage({
        id: `msg-${i}`,
        from: '919876543210',
        body: `Body ${i}`,
        timestamp: 1700000000 + i,
        type: 'chat',
      });
    }

    const stats = svc.getStats();
    assert.equal(stats.receivedCount, 5);
    assert.equal(stats.storedCount, 3);

    const messages = svc.getMessages();
    assert.deepEqual(
      messages.map((m) => m.id),
      ['msg-5', 'msg-4', 'msg-3']
    );
    assert.equal(svc.getLatestMessage().id, 'msg-5');
  });

  it('filters by sender and limit and tracks sentCount', () => {
    const svc = new MessageService({ maxStoredMessages: 10 });
    assert.equal(svc.getLatestMessage(), null);

    svc.addIncomingMessage({ id: 'a', from: '919111111111', body: '1', timestamp: 1, type: 'chat' });
    svc.addIncomingMessage({ id: 'b', from: '919222222222', body: '2', timestamp: 2, type: 'chat' });
    svc.addIncomingMessage({ id: 'c', from: '919111111111', body: '3', timestamp: 3, type: 'chat' });

    const filtered = svc.getMessages({ sender: '919111111111', limit: 1 });
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0].id, 'c');

    svc.recordSentMessage();
    svc.recordSentMessage();
    assert.equal(svc.getStats().sentCount, 2);
  });
});
