"""Jev (typesafe-ai/jev) via the Vercel AI Gateway evaluation endpoint."""

import json
import os
import urllib.request
from pathlib import Path

GATEWAY_URL = "https://ai-gateway.vercel.sh/v4/ai/evaluation-model"
MODEL_ID = "typesafe-ai/jev"
TIMEOUT_SECONDS = 30

ENV_FILE = Path(__file__).resolve().parents[3] / ".env"


def get_api_key() -> str | None:
    """AI_GATEWAY_API_KEY from the environment, else from the repo-root .env."""
    key = os.environ.get("AI_GATEWAY_API_KEY")
    if key:
        return key
    if ENV_FILE.exists():
        for line in ENV_FILE.read_text().splitlines():
            line = line.strip()
            if line.startswith("AI_GATEWAY_API_KEY="):
                key = line.split("=", 1)[1].strip()
                if key:
                    return key
    return None


def jev_evaluate(state: str, questions: dict, api_key: str) -> dict:
    body = {"state": state, "questions": questions}
    request = urllib.request.Request(
        GATEWAY_URL,
        data=json.dumps(body).encode("utf-8"),
        method="POST",
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "ai-gateway-protocol-version": "0.0.1",
            "ai-evaluation-model-specification-version": "4",
            "ai-model-id": MODEL_ID,
        },
    )
    with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
        return json.loads(response.read())
