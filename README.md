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

## Prerequisites

- **Node.js** `>= 18.0.0` (tested on Node 22)
- **Google Chrome or Chromium** installed locally (WISP auto-detects Chrome on Ubuntu and Windows, or you can set `PUPPETEER_EXECUTABLE_PATH`)

## Installation

1. Clone the repository and enter the folder:

   ```bash
   git clone https://github.com/reddy895/Wisp.git
   cd Wisp
   ```

2. Install dependencies:

   ```bash
   npm install
   ```

   > If Puppeteer fails downloading its bundled browser (for example behind a proxy or if you already have Chrome installed), run:
   > ```bash
   > PUPPETEER_SKIP_DOWNLOAD=true npm install
   > ```

3. Create your `.env` file from `.env.example`:

   - **Ubuntu / macOS**: `cp .env.example .env`
   - **Windows (PowerShell)**: `Copy-Item .env.example .env`

4. Edit `.env` and configure at minimum:

   - `WISP_API_KEY`: Set a strong random key (minimum 8 characters; WISP rejects the example placeholder on startup).
   - `DEFAULT_TARGET_NUMBER`: Optional default recipient in international format without `+` or spaces (e.g. `919876543210`), or leave empty.
   - `ALLOWED_TARGET_NUMBERS`: Optional comma-separated recipient allowlist. Leave empty to permit any valid international number.

## Running WISP & QR Authentication

Start the service:

```bash
npm start
```

For development auto-reload on file changes:

```bash
npm run dev
```

On first launch:

1. WISP prints `WhatsApp state: Initializing` and launches headless Chrome.
2. When prompted `WhatsApp state: Waiting for QR scan`, a QR code renders directly in your terminal.
3. Open **WhatsApp** on your phone -> **Linked Devices** -> **Link a Device** -> scan the terminal QR code.
4. WISP logs `Authenticated` and then `Connected`.
5. Your session is saved under `.wisp_auth/` (via `LocalAuth`), so subsequent restarts reconnect automatically without scanning again.
