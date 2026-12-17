'use strict';

/**
 * Example: Express webhook receiver for incoming WISP WhatsApp messages.
 *
 * Run:
 *   node examples/javascript/webhook_receiver.js
 *
 * Set in WISP's .env:
 *   WEBHOOK_URL=http://127.0.0.1:5002/wisp-webhook
 */

const express = require('express');

const HOST = process.env.WEBHOOK_HOST || '127.0.0.1';
const PORT = Number.parseInt(process.env.WEBHOOK_PORT || '5002', 10);

const app = express();
app.use(express.json({ limit: '512kb' }));

app.post('/wisp-webhook', (req, res) => {
  const { event, timestamp, data } = req.body || {};
  console.log('[WISP Webhook]', {
    event,
    timestamp,
    id: data?.id,
    from: data?.from,
    type: data?.type,
    body: data?.body,
  });

  res.status(200).json({ received: true });
});

app.listen(PORT, HOST, () => {
  console.log(`Listening for WISP webhooks on http://${HOST}:${PORT}/wisp-webhook`);
});
