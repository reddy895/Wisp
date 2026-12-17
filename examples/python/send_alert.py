"""Example: Send WhatsApp text alerts and media from a Python AI/ML project via WISP."""

import os
import requests

WISP_URL = os.getenv("WISP_URL", "http://127.0.0.1:3000")
WISP_API_KEY = os.getenv("WISP_API_KEY", "YOUR_API_KEY")
TARGET_NUMBER = os.getenv("WISP_TARGET_NUMBER", "919XXXXXXXXX")


def send_text_alert(message: str, number: str | None = None) -> dict:
    """Send a text alert through WISP /api/send."""
    payload = {"message": message}
    if number:
        payload["number"] = number

    response = requests.post(
        f"{WISP_URL}/api/send",
        headers={"x-api-key": WISP_API_KEY},
        json=payload,
        timeout=10,
    )
    response.raise_for_status()
    return response.json()


def send_media_alert(file_path: str, caption: str, number: str | None = None) -> dict:
    """Send a local media file inside WISP's allowed media directory via /api/send-media."""
    payload = {
        "filePath": file_path,
        "caption": caption,
    }
    if number:
        payload["number"] = number

    response = requests.post(
        f"{WISP_URL}/api/send-media",
        headers={"x-api-key": WISP_API_KEY},
        json=payload,
        timeout=15,
    )
    response.raise_for_status()
    return response.json()


if __name__ == "__main__":
    result = send_text_alert("WISP test alert", number=TARGET_NUMBER)
    print(result)
