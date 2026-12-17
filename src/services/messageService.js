'use strict';

class MessageService {
  /**
   * @param {{ maxStoredMessages?: number, dedupCacheSize?: number }} [options]
   */
  constructor(options = {}) {
    this.maxStoredMessages = Math.max(1, options.maxStoredMessages || 100);
    this.dedupCacheSize = Math.max(this.maxStoredMessages * 5, options.dedupCacheSize || 1000);
    this.messages = [];
    this.seenIds = new Set();
    this.sentCount = 0;
    this.receivedCount = 0;
  }

  /**
   * Check whether a message ID has already been processed.
   * @param {string} messageId
   * @returns {boolean}
   */
  hasProcessed(messageId) {
    return typeof messageId === 'string' && this.seenIds.has(messageId);
  }

  /**
   * Store a newly received WhatsApp message if it has not been processed already.
   * @param {{
   *   id: string,
   *   from: string,
   *   body: string,
   *   timestamp: number,
   *   type: string,
   *   hasMedia?: boolean,
   *   receivedAt?: string
   * }} message
   * @returns {{ stored: boolean, duplicate: boolean, message: object | null }}
   */
  addIncomingMessage(message) {
    if (!message || typeof message.id !== 'string' || !message.id) {
      throw new Error('Incoming message must include a non-empty string id');
    }

    if (this.seenIds.has(message.id)) {
      return { stored: false, duplicate: true, message: null };
    }

    this.seenIds.add(message.id);
    if (this.seenIds.size > this.dedupCacheSize) {
      const oldestId = this.seenIds.values().next().value;
      this.seenIds.delete(oldestId);
    }

    const entry = {
      id: message.id,
      from: message.from || '',
      body: message.body ?? '',
      timestamp: message.timestamp ?? Math.floor(Date.now() / 1000),
      type: message.type || 'chat',
      hasMedia: Boolean(message.hasMedia),
      receivedAt: message.receivedAt || new Date().toISOString(),
    };

    this.messages.push(entry);
    if (this.messages.length > this.maxStoredMessages) {
      this.messages.shift();
    }

    this.receivedCount += 1;
    return { stored: true, duplicate: false, message: entry };
  }

  /**
   * Return message counters for status reporting.
   * @returns {{ sentCount: number, receivedCount: number, storedCount: number }}
   */
  getStats() {
    return {
      sentCount: this.sentCount,
      receivedCount: this.receivedCount,
      storedCount: this.messages.length,
    };
  }
}

module.exports = { MessageService };
