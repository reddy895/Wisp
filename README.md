# WISP — Reusable Local WhatsApp Bot

WISP is a lightweight, standalone Node.js WhatsApp automation service built for local development, AI/ML pipelines, and hackathon demos. Start WISP once, scan the terminal QR code with WhatsApp Linked Devices, and let any local project (Python, Node.js, or shell scripts) send and receive WhatsApp messages over a clean localhost REST API and webhook dispatcher.

## Key Features

- **Persistent QR Authentication**: Uses `whatsapp-web.js` `LocalAuth` to save your session locally in `.wisp_auth/` so you only scan once.
- **Clear Connection Lifecycle**: Tracks `Initializing`, `Waiting for QR scan`, `Authenticated`, `Connected`, `Disconnected`, and `Authentication failure`.
- **Text & Media Messaging**: Send text messages (`POST /api/send`) and images, videos, PDFs, or documents (`POST /api/send-media`) from safe local paths or public URLs.
- **Incoming Message Buffer & Webhooks**: Stores recent incoming messages in memory with duplicate protection (`GET /api/messages`, `GET /api/messages/latest`) and forwards events immediately to `WEBHOOK_URL` with timeout and exponential backoff retries.
- **Security by Default**: Binds to `127.0.0.1`, enforces `x-api-key` with timing-safe comparison, validates international numbers and recipient allowlists, blocks directory traversal / SSRF in media uploads, and redacts secrets from logs.

## Project Structure

```text
wisp/
├── examples/
│   ├── javascript/
│   │   ├── send_message.js
│   │   └── webhook_receiver.js
│   └── python/
│       ├── send_alert.py
│       └── webhook_receiver.py
├── media/                     # Safe local folder for media sent via /api/send-media
├── src/
│   ├── config/
│   │   └── index.js           # dotenv loader & startup validation
│   ├── middleware/
│   │   ├── apiKeyAuth.js      # Constant-time x-api-key authentication
│   │   └── errorHandler.js    # Structured JSON error & 404 handlers
│   ├── routes/
│   │   ├── messageRoutes.js   # /api/send, /api/send-media, /api/messages*
│   │   └── statusRoutes.js    # /api/status
│   ├── services/
│   │   ├── messageService.js  # In-memory bounded store & deduplication
│   │   ├── webhookService.js  # Timeout & exponential backoff webhook delivery
│   │   └── whatsapp.js        # whatsapp-web.js client & state machine
│   ├── utils/
│   │   ├── logger.js          # Leveled logger with secret redaction
│   │   ├── mediaValidator.js  # Path traversal & SSRF guards
│   │   └── phoneValidator.js  # E.164 normalization & allowlist checks
│   ├── app.js                 # Express app, localhost CORS & routing
│   └── server.js              # HTTP server & graceful shutdown
├── test/                      # Unit & integration test suites (node --test)
├── .env.example
├── .gitignore
└── package.json
```
