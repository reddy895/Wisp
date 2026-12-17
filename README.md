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

## REST API Reference

Base URL: `http://127.0.0.1:3000` (configurable via `HOST` and `PORT`).

All message-sending and message-retrieval endpoints require the `x-api-key` header matching `WISP_API_KEY`.

### 1. Service Status

`GET /api/status` (no API key required; exposes no session data or message content)

Response `200 OK`:

```json
{
  "success": true,
  "service": "wisp",
  "connectionStatus": "Connected",
  "ready": true,
  "authenticated": true,
  "uptimeSeconds": 124,
  "messagesSent": 4,
  "messagesReceived": 2
}
```

### 2. Send Text Message

`POST /api/send`

Headers: `x-api-key: YOUR_API_KEY`, `Content-Type: application/json`

Request body (explicit number):

```json
{
  "number": "919XXXXXXXXX",
  "message": "Hello from WISP!"
}
```

Request body (using `DEFAULT_TARGET_NUMBER`):

```json
{
  "message": "NexGuard: Accident detected!"
}
```

Response `200 OK`:

```json
{
  "success": true,
  "status": "sent",
  "data": {
    "messageId": "true_919XXXXXXXXX@c.us_3EB0...",
    "to": "919XXXXXXXXX",
    "body": "[WISP] Hello from WISP!",
    "timestamp": 1700000000
  }
}
```

Error responses:
- `400`: Missing/invalid phone number or empty message
- `401` / `403`: Missing/invalid `x-api-key` or number blocked by `ALLOWED_TARGET_NUMBERS`
- `503`: WhatsApp client is not ready yet (`WHATSAPP_NOT_READY`)

### 3. Send Media

`POST /api/send-media`

Supports images (`.jpg`, `.jpeg`, `.png`, `.gif`, `.webp`), videos (`.mp4`, `.mov`, `.avi`, `.mkv`, `.webm`), audio (`.mp3`, `.ogg`, `.wav`, `.m4a`), PDFs (`.pdf`), and documents (`.doc`, `.docx`, `.xls`, `.xlsx`, `.ppt`, `.pptx`, `.txt`, `.csv`, `.zip`).

Provide **either** `filePath` (resolved safely inside `MEDIA_ALLOWED_DIR`, default `./media`) **or** `url` (public `http://` or `https://` URL; private/loopback/SSRF targets are blocked).

```json
{
  "number": "919XXXXXXXXX",
  "filePath": "alert_frame.png",
  "caption": "UAV Drone Detection snapshot"
}
```

Or with a public URL:

```json
{
  "url": "https://example.com/report.pdf",
  "caption": "Incident report PDF"
}
```

### 4. Retrieve Recent Messages

`GET /api/messages`

Optional query parameters:
- `limit`: integer `1..1000` (returns most recent messages first)
- `sender`: filter by sender number (e.g. `919XXXXXXXXX`)

```json
{
  "success": true,
  "count": 1,
  "messages": [
    {
      "id": "false_919XXXXXXXXX@c.us_3EB0...",
      "from": "919XXXXXXXXX",
      "body": "STATUS?",
      "timestamp": 1700000100,
      "type": "chat",
      "hasMedia": false,
      "receivedAt": "2026-12-17T16:00:00.000Z"
    }
  ]
}
```

### 5. Retrieve Latest Message

`GET /api/messages/latest`

```json
{
  "success": true,
  "hasMessage": true,
  "message": {
    "id": "false_919XXXXXXXXX@c.us_3EB0...",
    "from": "919XXXXXXXXX",
    "body": "STATUS?",
    "timestamp": 1700000100,
    "type": "chat",
    "hasMedia": false,
    "receivedAt": "2026-12-17T16:00:00.000Z"
  }
}
```

## Integration Examples

### Python (`requests`)

Send a WhatsApp alert from an AI/ML project (such as NexGuard, UAV Drone Detection, or Women Safety):

```python
import requests

response = requests.post(
    "http://localhost:3000/api/send",
    headers={"x-api-key": "YOUR_API_KEY"},
    json={
        "number": "919XXXXXXXXX",
        "message": "WISP test alert"
    }
)

print(response.json())
```

See [examples/python/send_alert.py](examples/python/send_alert.py) for text + media sending helpers.

### Python Webhook Receiver

Configure `WEBHOOK_URL=http://127.0.0.1:5001/wisp-webhook` in `.env` and run:

```bash
python3 examples/python/webhook_receiver.py
```

WISP sends an HTTP `POST` with `Content-Type: application/json` and `X-WISP-Event: message.received`:

```json
{
  "event": "message.received",
  "timestamp": "2026-12-17T16:00:00.123Z",
  "data": {
    "id": "false_919XXXXXXXXX@c.us_3EB0...",
    "from": "919XXXXXXXXX",
    "body": "Help needed",
    "timestamp": 1700000100,
    "type": "chat",
    "hasMedia": false,
    "receivedAt": "2026-12-17T16:00:00.120Z"
  }
}
```

Transient failures (`5xx`, `429`, timeouts, network errors) are retried with exponential backoff up to `WEBHOOK_RETRIES` times, each bounded by `WEBHOOK_TIMEOUT` ms.

### JavaScript (`fetch`)

```javascript
const response = await fetch('http://localhost:3000/api/send', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'x-api-key': 'YOUR_API_KEY',
  },
  body: JSON.stringify({
    number: '919XXXXXXXXX',
    message: 'Hello from Node.js!',
  }),
});

console.log(await response.json());
```

See [examples/javascript/send_message.js](examples/javascript/send_message.js) and [examples/javascript/webhook_receiver.js](examples/javascript/webhook_receiver.js).

## Running Tests

Run the full automated unit and integration test suite (uses Node.js built-in test runner):

```bash
npm test
```

Run syntax verification across `src/` plus the full test suite:

```bash
npm run verify
```

Verify live Chromium launch and terminal QR code rendering (uses a temporary isolated auth directory):

```bash
npm run smoke:qr
```

## Troubleshooting (Windows & Ubuntu)

### Puppeteer / Chromium fails to launch on Ubuntu
- Ensure Google Chrome or Chromium is installed (`which google-chrome` or `which chromium-browser`).
- Install missing shared libraries if running on a minimal server:
  ```bash
  sudo apt-get update && sudo apt-get install -y libnss3 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libasound2
  ```
- Or set `PUPPETEER_EXECUTABLE_PATH=/usr/bin/google-chrome` in `.env`.

### Chrome not detected on Windows
- Set `PUPPETEER_EXECUTABLE_PATH` in `.env`, for example:
  ```env
  PUPPETEER_EXECUTABLE_PATH=C:\Program Files\Google\Chrome\Application\chrome.exe
  ```

### `503 WhatsApp client is not ready`
- Check `GET /api/status` to see the current `connectionStatus`.
- If `Waiting for QR scan`, scan the QR code in the WISP terminal.
- If `Authentication failure` or `Disconnected`, stop WISP (`Ctrl+C`), remove `.wisp_auth/`, and restart `npm start` to re-link your device.

### `403 Access denied: filePath must reside inside the allowed media directory`
- Place local media files inside `./media/` (or your configured `MEDIA_ALLOWED_DIR`) and pass a relative path such as `"filePath": "snapshot.png"`.

### `403 Recipient number is not permitted by ALLOWED_TARGET_NUMBERS`
- Add the recipient's international number (digits only, no `+` or spaces) to `ALLOWED_TARGET_NUMBERS` in `.env`, or leave `ALLOWED_TARGET_NUMBERS=` empty to allow any valid international number.
