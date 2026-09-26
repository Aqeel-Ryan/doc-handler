#!/usr/bin/env python3
"""CLI for testing the TypeSafe AI Jev classifier via Vercel AI Gateway.

Usage:
    ./classify.py --question "The support agent issued a full refund to the customer." \
                   --condition "Was a refund issued?"
"""

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path

GATEWAY_URL = "https://ai-gateway.vercel.sh/v4/ai/evaluation-model"
MODEL_ID = "typesafe-ai/jev"
ENV_FILE = Path(__file__).parent / ".env.local"


def load_api_key() -> str:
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
    print(
        f"error: AI_GATEWAY_API_KEY not set (checked env and {ENV_FILE})",
        file=sys.stderr,
    )
    sys.exit(1)


def classify(question: str, condition: str, api_key: str) -> dict:
    body = {
        "state": question,
        "questions": {
            "result": {
                "type": "boolean",
                "instructions": condition,
            }
        },
    }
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
    try:
        with urllib.request.urlopen(request) as response:
            return json.loads(response.read())
    except urllib.error.HTTPError as e:
        print(f"error: gateway returned {e.code}: {e.read().decode()}", file=sys.stderr)
        sys.exit(1)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--question", "-q", required=True, help="Shared state to evaluate")
    parser.add_argument("--condition", "-c", required=True, help="Boolean condition to test")
    args = parser.parse_args()

    api_key = load_api_key()
    result = classify(args.question, args.condition, api_key)

    answer = result.get("answers", {}).get("result")
    print(json.dumps(result, indent=2))
    if answer is not None:
        print(f"\nresult: {answer}", file=sys.stderr)


if __name__ == "__main__":
    main()
