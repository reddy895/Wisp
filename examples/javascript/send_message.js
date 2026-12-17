'use strict';

/**
 * Example: Interact with WISP from a Node.js / JavaScript project using built-in fetch.
 */

const WISP_URL = process.env.WISP_URL || 'http://127.0.0.1:3000';
const WISP_API_KEY = process.env.WISP_API_KEY || 'YOUR_API_KEY';
const TARGET_NUMBER = process.env.WISP_TARGET_NUMBER || '919XXXXXXXXX';

async function getStatus() {
  const res = await fetch(`${WISP_URL}/api/status`);
  return res.json();
}

async function sendTextMessage(message, number) {
  const payload = number ? { number, message } : { message };
  const res = await fetch(`${WISP_URL}/api/send`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': WISP_API_KEY,
    },
    body: JSON.stringify(payload),
  });
  return res.json();
}

async function getLatestMessage() {
  const res = await fetch(`${WISP_URL}/api/messages/latest`, {
    headers: { 'x-api-key': WISP_API_KEY },
  });
  return res.json();
}

async function main() {
  const status = await getStatus();
  console.log('Status:', status);

  if (!status.ready) {
    console.log('WISP is not ready yet. Scan QR code in the WISP terminal first.');
    return;
  }

  const sent = await sendTextMessage('Hello from JavaScript fetch!', TARGET_NUMBER);
  console.log('Send result:', sent);

  const latest = await getLatestMessage();
  console.log('Latest incoming message:', latest);
}

main().catch((err) => {
  console.error('Example failed:', err.message);
  process.exit(1);
});
