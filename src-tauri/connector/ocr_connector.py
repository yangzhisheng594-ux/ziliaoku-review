"""B 包：本机 OCR 引擎（只跑 127.0.0.1:18766）。

A 包只负责语音，扫描件/图片的切题交给这里。协议：
  GET  /health  -> {ok, ocr, pid}
  POST /ocr     -> {image: base64 或 dataURL} -> {lines:[{text, score, box}]}
  POST /shutdown（需 X-Ziliaoku-Instance）
"""
from __future__ import annotations

import base64
import io
import json
import os
import re
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

PORT = int(os.environ.get("ZLK_OCR_PORT", "18766"))
INSTANCE = os.environ.get("ZILIAOKU_INSTANCE", "")
ALLOWED_ORIGIN = re.compile(r"^(https?://(tauri\.localhost|localhost|127\.0\.0\.1)(:\d+)?|tauri://localhost)$")

ocr_engine: Any = None


def log(message: str) -> None:
    print(f"[ocr-connector] {message}", file=sys.stderr, flush=True)


def init_engine() -> None:
    global ocr_engine
    try:
        import importlib

        from rapidocr_onnxruntime import RapidOCR

        # RapidOCR 的 config.yaml 按裸模块名动态导入，PyInstaller 会收成空壳；
        # 先把裸名映射到包内真实模块，dev / 打包态都生效。
        for module_name in ("ch_ppocr_v3_det", "ch_ppocr_v3_rec", "ch_ppocr_v2_cls"):
            sys.modules[module_name] = importlib.import_module(
                f"rapidocr_onnxruntime.{module_name}"
            )
        ocr_engine = RapidOCR()
        log("OCR 引擎已就绪")
    except Exception as exc:  # noqa: BLE001
        log(f"OCR 引擎加载失败：{exc}")


class Handler(BaseHTTPRequestHandler):
    server_version = "zlk-ocr/1.0"

    def log_message(self, fmt: str, *args: Any) -> None:
        log(fmt % args)

    def _origin_ok(self) -> bool:
        origin = self.headers.get("Origin", "")
        return not origin or bool(ALLOWED_ORIGIN.match(origin))

    def _json(self, payload: dict[str, Any], status: int = 200) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", self.headers.get("Origin", "*"))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", self.headers.get("Origin", "*"))
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Ziliaoku-Instance")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        if not self._origin_ok():
            self._json({"error": "来源不允许"}, 403)
            return
        if self.path == "/health":
            self._json({"ok": True, "ocr": ocr_engine is not None, "pid": os.getpid()})
        else:
            self._json({"error": "未知接口"}, 404)

    def do_POST(self) -> None:  # noqa: N802
        if not self._origin_ok():
            self._json({"error": "来源不允许"}, 403)
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length > 30 * 1024 * 1024:
                self._json({"error": "图片太大"}, 413)
                return
            body = json.loads(self.rfile.read(length) or b"{}")
        except (ValueError, json.JSONDecodeError):
            self._json({"error": "请求不是合法 JSON"}, 400)
            return
        if self.path == "/ocr":
            self._ocr(body)
        elif self.path == "/shutdown":
            self._shutdown()
        else:
            self._json({"error": "未知接口"}, 404)

    def _ocr(self, body: dict[str, Any]) -> None:
        if ocr_engine is None:
            self._json({"error": "OCR 引擎未就绪"}, 503)
            return
        raw = str(body.get("image", ""))
        if "," in raw[:80] and raw.startswith("data:"):
            raw = raw.split(",", 1)[1]
        try:
            image_bytes = base64.b64decode(raw)
            from PIL import Image
            import numpy as np

            image = Image.open(io.BytesIO(image_bytes)).convert("RGB")
            result, _ = ocr_engine(np.asarray(image))
            lines = [{
                "text": item[1],
                "score": float(item[2]),
                "box": [[float(x), float(y)] for x, y in item[0]],
            } for item in (result or [])]
            self._json({"lines": lines})
        except Exception as exc:  # noqa: BLE001
            log(f"OCR 失败：{exc}")
            self._json({"error": f"OCR 失败：{exc}"}, 500)

    def _shutdown(self) -> None:
        if self.headers.get("X-Ziliaoku-Instance", "") != INSTANCE:
            self._json({"error": "实例号不匹配"}, 403)
            return
        self._json({"ok": True})
        threading.Thread(target=SERVER.shutdown, daemon=True).start()


SERVER: ThreadingHTTPServer  # type: ignore[valid-type]


def main() -> None:
    global SERVER
    init_engine()
    SERVER = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    log(f"监听 127.0.0.1:{PORT}")
    SERVER.serve_forever()


if __name__ == "__main__":
    main()
