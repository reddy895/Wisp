'use strict';

const logger = require('../utils/logger');

class WebhookService {
  /**
   * @param {{
   *   webhookUrl?: string | null,
   *   timeoutMs?: number,
   *   maxRetries?: number,
   *   baseDelayMs?: number,
   *   fetchFn?: typeof fetch
   * }} [options]
   */
  constructor(options = {}) {
    this.webhookUrl = options.webhookUrl || null;
    this.timeoutMs = options.timeoutMs ?? 5000;
    this.maxRetries = options.maxRetries ?? 3;
    this.baseDelayMs = options.baseDelayMs ?? 300;
    this.fetchFn = options.fetchFn || globalThis.fetch;
  }

  /**
   * Whether a webhook URL is configured.
   * @returns {boolean}
   */
  isEnabled() {
    return Boolean(this.webhookUrl);
  }

  /**
   * Perform a single HTTP POST attempt to the configured webhook with timeout protection.
   * @param {string} payloadJson
   * @returns {Promise<{ ok: boolean, status: number, retryable: boolean, error?: string }>}
   */
  async sendAttempt(payloadJson) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await this.fetchFn(this.webhookUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-WISP-Event': 'message.received',
        },
        body: payloadJson,
        signal: controller.signal,
      });

      if (response.ok) {
        return { ok: true, status: response.status, retryable: false };
      }

      const retryable = response.status === 429 || response.status >= 500;
      return {
        ok: false,
        status: response.status,
        retryable,
        error: `Webhook responded with HTTP ${response.status}`,
      };
    } catch (err) {
      const isTimeout = err && err.name === 'AbortError';
      return {
        ok: false,
        status: 0,
        retryable: true,
        error: isTimeout
          ? `Webhook request timed out after ${this.timeoutMs}ms`
          : (err?.message || 'Webhook network error'),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Dispatch an incoming message payload to the configured webhook URL.
   * @param {object} message
   * @returns {Promise<{ delivered: boolean, skipped?: boolean, attempts: number, status?: number, error?: string }>}
   */
  async dispatch(message) {
    if (!this.isEnabled()) {
      return { delivered: false, skipped: true, attempts: 0 };
    }

    let payloadJson;
    try {
      payloadJson = JSON.stringify({
        event: 'message.received',
        timestamp: new Date().toISOString(),
        data: message,
      });
    } catch (err) {
      logger.error('Failed to serialize webhook payload', { error: err });
      return { delivered: false, attempts: 0, error: 'Payload serialization failed' };
    }

    const result = await this.sendAttempt(payloadJson);
    if (result.ok) {
      logger.debug('Webhook delivered', { status: result.status, messageId: message?.id });
      return { delivered: true, attempts: 1, status: result.status };
    }

    logger.warn('Webhook delivery failed', {
      status: result.status,
      error: result.error,
      messageId: message?.id,
    });
    return {
      delivered: false,
      attempts: 1,
      status: result.status,
      error: result.error,
    };
  }
}

module.exports = { WebhookService };
