"""Example: Lightweight Python webhook receiver for incoming WISP WhatsApp messages.

Run:
    python3 examples/python/webhook_receiver.py

Then set in WISP's .env:
    WEBHOOK_URL=http://127.0.0.1:5001/wisp-webhook
"""

from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os

HOST = os.getenv("WEBHOOK_HOST", "127.0.0.1")
PORT = int(os.getenv("WEBHOOK_PORT", "5001"))


class WispWebhookHandler(BaseHTTPRequestHandler):
    def do_POST(self):
        if self.path != "/wisp-webhook":
            self.send_response(404)
            self.end_headers()
            return

        content_length = int(self.headers.get("Content-Length", "0"))
        raw_body = self.rfile.read(content_length)

        try:
            payload = json.loads(raw_body.decode("utf-8"))
        except json.JSONDecodeError:
            self.send_response(400)
            self.end_headers()
            self.wfile.write(b'{"error":"Invalid JSON"}')
            return

        message = payload.get("data", {})
        print(
            f"[WISP Webhook] event={payload.get('event')} "
            f"from={message.get('from')} type={message.get('type')} "
            f"body={message.get('body')!r}"
        )

        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(b'{"received": true}')

    def log_message(self, format, *args):
        # Suppress default HTTP access log noise
        return


if __name__ == "__main__":
    server = HTTPServer((HOST, PORT), WispWebhookHandler)
    print(f"Listening for WISP webhooks on http://{HOST}:{PORT}/wisp-webhook")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down webhook receiver.")
        server.server_close()
