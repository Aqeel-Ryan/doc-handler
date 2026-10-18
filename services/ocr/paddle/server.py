"""PaddleOCR sidecar. See services/ocr/README.md for the contract.

PADDLE_TIER (server|mobile) picks the PP-OCRv5 detection tier. One process serves one pipeline:
a second PaddleOCR pipeline in the same process breaks the first (its orientation classifier
then fails with a bare RuntimeError: std::exception under oneDNN), so the bake-off runs one
container per tier. `?model=` is accepted only when it names this process's tier.
"""
import io
import json
import os
import tempfile
import threading
import time
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib.metadata import version
from urllib.parse import parse_qs, urlparse

from PIL import Image, ImageOps
from paddleocr import PaddleOCR

VERSION = version("paddleocr")
DEFAULT_TIER = os.environ.get("PADDLE_TIER", "server")
# oneDNN fails on paddlepaddle 3.3.x CPU (ConvertPirAttribute2RuntimeAttribute), hence the 3.2.2 pin;
# without it inference is ~4x slower.
REC_MODEL = os.environ.get("PADDLE_REC", "PP-OCRv5_mobile_rec")
MKLDNN = os.environ.get("PADDLE_MKLDNN", "1") == "1"
# Cap the detector's input. Paddle's default (limit_type "min") never downscales, so a phone photo
# is detected at full resolution: ~2.3 GB and 50-140 s per page on 4 CPUs, and oneDNN then fails
# with a bare RuntimeError: std::exception (an allocation failure) on larger or skewed pages.
DET_MAX_SIDE = int(os.environ.get("PADDLE_DET_MAX_SIDE", "1600"))
CPU_THREADS = int(os.environ.get("PADDLE_CPU_THREADS", str(os.cpu_count() or 4)))
_pipe: PaddleOCR | None = None
_lock = threading.Lock()  # paddle inference is not thread-safe; serialise requests


def pipeline() -> PaddleOCR:
    global _pipe
    if _pipe is None:
        _pipe = PaddleOCR(
            text_detection_model_name=f"PP-OCRv5_{DEFAULT_TIER}_det",
            # v5 mobile rec: PP-OCRv6_medium_rec (the 3.7 default) is ~3x slower on CPU
            text_recognition_model_name=REC_MODEL,
            use_doc_orientation_classify=True,
            use_doc_unwarping=False,
            use_textline_orientation=True,
            text_det_limit_type="max",
            text_det_limit_side_len=DET_MAX_SIDE,
            enable_mkldnn=MKLDNN,
            # oneDNN caches a kernel set per input shape; every page has a new shape
            mkldnn_cache_capacity=2,
            cpu_threads=CPU_THREADS,
        )
    return _pipe


def ocr(data: bytes, langs: list[str], tier: str) -> dict:
    t0 = time.time()
    img = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert("RGB")
    # The rec model is Latin-script; Arabic needs its own rec model (and process). Not yet wired.
    with tempfile.NamedTemporaryFile(suffix=".png") as f:
        img.save(f.name)
        with _lock:
            try:
                res = pipeline().predict(f.name)[0]
            except RuntimeError:
                # The page-orientation classifier fails under oneDNN on some inputs (seen on a
                # 7-degree-skewed B/L). Read without it; text-line orientation still runs.
                traceback.print_exc()
                res = pipeline().predict(f.name, use_doc_orientation_classify=False)[0]
    pre = res.get("doc_preprocessor_res") or {}
    angle = int(pre.get("angle", 0) or 0)
    out_img = pre.get("output_img")
    h, w = (out_img.shape[:2] if out_img is not None else (img.height, img.width))
    lines = [
        {"text": t, "bbox": [int(v) for v in box], "conf": round(float(s), 3)}
        for t, s, box in zip(res["rec_texts"], res["rec_scores"], res["rec_boxes"])
        if t.strip()
    ]
    # Paddle reports the angle the page was rotated *by* (counter-clockwise); the contract wants
    # the clockwise correction applied.
    return {
        "engine": f"paddle-{tier}", "engine_version": VERSION,
        "width": int(w), "height": int(h), "rotated": (360 - angle) % 360,
        "ms": int((time.time() - t0) * 1000), "lines": lines,
    }


class Handler(BaseHTTPRequestHandler):
    def _send(self, code: int, body: dict) -> None:
        raw = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        self._send(200, {"ok": True}) if self.path == "/health" else self._send(404, {"error": "not found"})

    def do_POST(self):
        u = urlparse(self.path)
        if u.path != "/ocr":
            return self._send(404, {"error": "not found"})
        q = parse_qs(u.query)
        langs = q.get("lang", ["en"])[0].split(",")
        tier = q.get("model", [DEFAULT_TIER])[0]
        if tier != DEFAULT_TIER:
            return self._send(400, {"error": f"this sidecar serves the {DEFAULT_TIER} tier, not {tier}"})
        data = self.rfile.read(int(self.headers.get("content-length", 0)))
        try:
            self._send(200, ocr(data, langs, tier))
        except Exception as e:  # noqa: BLE001 - report any engine failure to the caller
            traceback.print_exc()
            self._send(500, {"error": f"{type(e).__name__}: {e}"})

    def log_message(self, *_):
        pass


if __name__ == "__main__":
    pipeline()  # load before reporting healthy
    ThreadingHTTPServer(("0.0.0.0", 8000), Handler).serve_forever()
