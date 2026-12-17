'use strict';

const { setTimeout: delay } = require('node:timers/promises');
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
    this.webhookUrl = this.normalizeWebhookUrl(options.webhookUrl);
    this.timeoutMs = options.timeoutMs ?? 5000;
    this.maxRetries = options.maxRetries ?? 3;
    this.baseDelayMs = options.baseDelayMs ?? 300;
    this.fetchFn = options.fetchFn || globalThis.fetch;
  }

  /**
   * Validate and normalize an optional webhook URL to http/https only.
   * @param {string | null | undefined} url
   * @returns {string | null}
   */
  normalizeWebhookUrl(url) {
    if (url === undefined || url === null || String(url).trim() === '') {
      return null;
    }
    const parsed = new URL(String(url).trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('webhookUrl must use http:// or https:// protocol');
    }
    return parsed.toString();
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
   * Dispatch an incoming message payload to the configured webhook URL with retry logic.
   * Retries transient network errors, timeouts, 429, and 5xx responses using exponential backoff.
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

    const totalAttempts = 1 + Math.max(0, this.maxRetries);
    let lastResult = null;

    for (let attempt = 1; attempt <= totalAttempts; attempt += 1) {
      lastResult = await this.sendAttempt(payloadJson);

      if (lastResult.ok) {
        logger.debug('Webhook delivered', {
          status: lastResult.status,
          attempts: attempt,
          messageId: message?.id,
        });
        return {
          delivered: true,
          attempts: attempt,
          status: lastResult.status,
        };
      }

      const canRetry = lastResult.retryable && attempt < totalAttempts;
      logger.warn('Webhook delivery attempt failed', {
        attempt,
        totalAttempts,
        status: lastResult.status,
        retryable: lastResult.retryable,
        error: lastResult.error,
        messageId: message?.id,
      });

      if (!canRetry) {
        return {
          delivered: false,
          attempts: attempt,
          status: lastResult.status,
          error: lastResult.error,
        };
      }

      const backoffMs = this.baseDelayMs * (2 ** (attempt - 1));
      await delay(backoffMs);
    }

    return {
      delivered: false,
      attempts: totalAttempts,
      status: lastResult?.status || 0,
      error: lastResult?.error || 'Webhook delivery failed',
    };
  }
}

module.exports = { WebhookService };
