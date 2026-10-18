"""Tesseract sidecar. See services/ocr/README.md for the contract."""
import io
import json
import re
import subprocess
import tempfile
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

from PIL import Image, ImageOps

LANGS = {"en": "eng", "ar": "ara"}
VERSION = subprocess.run(["tesseract", "--version"], capture_output=True, text=True).stdout.split("\n")[0]


def osd_rotation(path: str) -> int:
    """Degrees clockwise to rotate the image upright, from Tesseract's OSD. 0 when OSD can't tell."""
    r = subprocess.run(["tesseract", path, "-", "--psm", "0"], capture_output=True, text=True)
    m = re.search(r"Rotate: (\d+)", r.stdout)
    conf = re.search(r"Orientation confidence: ([\d.]+)", r.stdout)
    if not m or not conf or float(conf.group(1)) < 2.0:
        return 0
    return int(m.group(1))


def ocr(data: bytes, langs: list[str]) -> dict:
    t0 = time.time()
    img = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert("RGB")
    with tempfile.NamedTemporaryFile(suffix=".png") as f:
        img.save(f.name)
        rot = osd_rotation(f.name)
        if rot:
            img = img.rotate(-rot, expand=True)
            img.save(f.name)
        lang = "+".join(LANGS[l] for l in langs if l in LANGS) or "eng"
        tsv = subprocess.run(
            ["tesseract", f.name, "-", "-l", lang, "--psm", "3", "tsv"],
            capture_output=True, text=True, check=True,
        ).stdout
    lines: dict[tuple, dict] = {}
    for row in tsv.splitlines()[1:]:
        c = row.split("\t")
        if len(c) < 12 or c[0] != "5" or not c[11].strip():
            continue
        key = (int(c[2]), int(c[3]), int(c[4]))  # block, paragraph, line
        x, y, w, h, conf = int(c[6]), int(c[7]), int(c[8]), int(c[9]), float(c[10])
        ln = lines.setdefault(key, {"words": [], "bbox": [x, y, x + w, y + h], "confs": []})
        ln["words"].append(c[11])
        ln["confs"].append(conf)
        b = ln["bbox"]
        ln["bbox"] = [min(b[0], x), min(b[1], y), max(b[2], x + w), max(b[3], y + h)]
    out = [
        {"text": " ".join(l["words"]), "bbox": l["bbox"], "conf": round(sum(l["confs"]) / len(l["confs"]) / 100, 3)}
        for l in lines.values()
    ]
    return {
        "engine": "tesseract", "engine_version": VERSION,
        "width": img.width, "height": img.height, "rotated": rot,
        "ms": int((time.time() - t0) * 1000), "lines": out,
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
        langs = parse_qs(u.query).get("lang", ["en"])[0].split(",")
        data = self.rfile.read(int(self.headers.get("content-length", 0)))
        try:
            self._send(200, ocr(data, langs))
        except Exception as e:  # noqa: BLE001 - report any engine failure to the caller
            self._send(500, {"error": str(e)})

    def log_message(self, *_):
        pass


if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", 8000), Handler).serve_forever()
