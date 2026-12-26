#!/usr/bin/env python3
from __future__ import annotations

import argparse
import base64
import http.cookiejar
import json
import os
import re
import socket
import ssl
import struct
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple


HOST = "changjiang.yuketang.cn"
BASE_URL = f"https://{HOST}"
# PyInstaller onefile 解包后 __file__ 在 %TEMP%\_MEIxxxx，cookie 和二维码全写进临时目录，
# 进程一退就没了 —— 表现就是每次打开电脑版都得重新扫码。冻结时以 exe 所在目录为准。
if getattr(sys, "frozen", False):
    SCRIPT_DIR = Path(sys.executable).resolve().parent
else:
    SCRIPT_DIR = Path(__file__).resolve().parent
DEFAULT_OUTPUT_DIR = SCRIPT_DIR / "课件下载"
COOKIE_FILE = SCRIPT_DIR / ".ykt-cookies.txt"
SESSION_FILE = SCRIPT_DIR / ".ykt-session.json"
CACHE_DIR = SCRIPT_DIR / ".cache"

USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.5 Safari/605.1.15"
)


def eprint(*args: Any) -> None:
    print(*args, file=sys.stderr)


def sanitize_filename(name: str, fallback: str = "未命名") -> str:
    name = (name or fallback).strip()
    name = re.sub(r"[\x00-\x1f/\\:*?\"<>|]+", "_", name)
    name = re.sub(r"\s+", " ", name).strip(" .")
    return (name or fallback)[:150]


def make_cookie(name: str, value: str, domain: str = HOST) -> http.cookiejar.Cookie:
    return http.cookiejar.Cookie(
        version=0,
        name=name,
        value=value,
        port=None,
        port_specified=False,
        domain=domain,
        domain_specified=True,
        domain_initial_dot=False,
        path="/",
        path_specified=True,
        secure=False,
        expires=None,
        discard=True,
        comment=None,
        comment_url=None,
        rest={},
        rfc2109=False,
    )


def parse_cookie_string(cookie_string: str) -> Dict[str, str]:
    cookie_string = cookie_string.strip()
    if cookie_string.lower().startswith("cookie:"):
        cookie_string = cookie_string.split(":", 1)[1].strip()
    result: Dict[str, str] = {}
    for part in cookie_string.split(";"):
        if "=" not in part:
            continue
        name, value = part.split("=", 1)
        name = name.strip()
        value = value.strip()
        if name:
            result[name] = value
    return result


class ApiError(RuntimeError):
    pass


class YktClient:
    def __init__(self, cookie_file: Optional[Path] = None):
        self.cookie_file = cookie_file or COOKIE_FILE
        self.auto_save = True
        self.cookie_jar = http.cookiejar.MozillaCookieJar(str(self.cookie_file))
        if self.cookie_file.exists():
            self.cookie_jar.load(ignore_discard=True, ignore_expires=True)
        self.opener = urllib.request.build_opener(
            urllib.request.HTTPCookieProcessor(self.cookie_jar)
        )

    def save(self) -> None:
        self.cookie_file.parent.mkdir(parents=True, exist_ok=True)
        self.cookie_jar.save(ignore_discard=True, ignore_expires=True)

    def import_cookie(self, cookie_string: str, save: bool = True) -> None:
        for name, value in parse_cookie_string(cookie_string).items():
            self.cookie_jar.set_cookie(make_cookie(name, value))
        self.auto_save = save
        if save:
            self.save()

    def set_context(self, classroom_id: Optional[Any] = None, university_id: Optional[Any] = None, platform_id: Optional[Any] = None) -> None:
        values = {
            "xtbz": "ykt",
            "django_language": "zh-cn",
        }
        if classroom_id:
            values["classroomId"] = str(classroom_id)
            values["classroom_id"] = str(classroom_id)
        if university_id:
            values["uv_id"] = str(university_id)
            values["university_id"] = str(university_id)
        if platform_id:
            values["platform_id"] = str(platform_id)
        for name, value in values.items():
            self.cookie_jar.set_cookie(make_cookie(name, value))

    def headers(self, context: Optional[Dict[str, Any]] = None, extra: Optional[Dict[str, str]] = None) -> Dict[str, str]:
        context = context or {}
        headers = {
            "Accept": "application/json, text/plain, */*",
            "Accept-Language": "zh-CN,zh-Hans;q=0.9",
            "User-Agent": USER_AGENT,
            "Referer": f"{BASE_URL}/v2/web",
            "xtbz": "ykt",
            "Xt-Agent": "web",
        }
        classroom_id = context.get("classroom_id") or context.get("classroomId")
        university_id = context.get("university_id") or context.get("uv_id")
        platform_id = context.get("platform_id") or context.get("platform")
        if classroom_id:
            headers["classroom-id"] = str(classroom_id)
        if university_id:
            headers["uv-id"] = str(university_id)
            headers["university-id"] = str(university_id)
        if platform_id:
            headers["platform-id"] = str(platform_id)
        if extra:
            headers.update(extra)
        return headers

    def request(
        self,
        path_or_url: str,
        *,
        method: str = "GET",
        params: Optional[Dict[str, Any]] = None,
        body: Optional[bytes] = None,
        json_body: Optional[Dict[str, Any]] = None,
        context: Optional[Dict[str, Any]] = None,
        headers: Optional[Dict[str, str]] = None,
        timeout: int = 30,
        expect_json: bool = True,
    ) -> Any:
        if path_or_url.startswith("http://") or path_or_url.startswith("https://"):
            url = path_or_url
        else:
            url = BASE_URL + path_or_url
        if params:
            sep = "&" if "?" in url else "?"
            url += sep + urllib.parse.urlencode(params)
        req_headers = self.headers(context, headers)
        if json_body is not None:
            body = json.dumps(json_body, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            req_headers.setdefault("Content-Type", "application/json")
        req = urllib.request.Request(url, data=body, headers=req_headers, method=method)
        try:
            raw = b""
            for attempt in range(3):
                try:
                    with self.opener.open(req, timeout=timeout) as response:
                        raw = response.read()
                    break
                except urllib.error.HTTPError as exc:
                    detail = exc.read().decode("utf-8", "replace")[:500]
                    if exc.code >= 500 and attempt < 2:
                        time.sleep(0.5 * (attempt + 1))
                        continue
                    raise ApiError(f"{method} {url} failed: HTTP {exc.code} {detail}") from exc
                except (urllib.error.URLError, TimeoutError, ConnectionError) as exc:
                    if attempt >= 2:
                        raise ApiError(f"{method} {url} failed after retries: {exc}") from exc
                    time.sleep(0.5 * (attempt + 1))
        finally:
            if self.auto_save:
                try:
                    self.save()
                except Exception:
                    pass
        if not expect_json:
            return raw
        if not raw:
            return None
        try:
            return json.loads(raw)
        except json.JSONDecodeError as exc:
            raise ApiError(f"{method} {url} did not return JSON: {raw[:200]!r}") from exc

    def get_json(self, path: str, params: Optional[Dict[str, Any]] = None, context: Optional[Dict[str, Any]] = None) -> Any:
        return self.request(path, params=params, context=context)

    def post_json_raw_body(self, path: str, payload: Dict[str, Any]) -> Any:
        raw = json.dumps(payload, separators=(",", ":")).encode("utf-8")
        last: Optional[BaseException] = None
        for content_type in (
            "application/x-www-form-urlencoded; charset=UTF-8",
            "application/json",
        ):
            try:
                result = self.request(
                    path,
                    method="POST",
                    body=raw,
                    headers={"Content-Type": content_type},
                )
                if isinstance(result, dict) and result.get("success"):
                    return result
                last = ApiError(f"{path} returned {result}")
            except ApiError as exc:
                last = exc
        raise ApiError(f"POST {path} failed: {last}")

    def check_status(self) -> Dict[str, Any]:
        data = self.get_json("/api/v3/user/basic-info")
        if not isinstance(data, dict) or data.get("code") != 0:
            raise ApiError(f"not logged in: {data}")
        return data.get("data") or {}


class WebSocketClient:
    def __init__(self, host: str = HOST, path: str = "/wsapp/"):
        self.host = host
        self.path = path
        self.sock: Optional[ssl.SSLSocket] = None

    def connect(self) -> None:
        key = base64.b64encode(os.urandom(16)).decode("ascii")
        request = (
            f"GET {self.path} HTTP/1.1\r\n"
            f"Host: {self.host}\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            "Sec-WebSocket-Version: 13\r\n"
            f"Origin: https://{self.host}\r\n"
            f"User-Agent: {USER_AGENT}\r\n"
            "\r\n"
        )
        raw_sock = socket.create_connection((self.host, 443), timeout=20)
        ctx = ssl.create_default_context()
        self.sock = ctx.wrap_socket(raw_sock, server_hostname=self.host)
        self.sock.sendall(request.encode("ascii"))
        response = b""
        while b"\r\n\r\n" not in response:
            chunk = self.sock.recv(4096)
            if not chunk:
                break
            response += chunk
        header = response.decode("iso-8859-1", "replace").split("\r\n\r\n", 1)[0]
        if "101 Switching Protocols" not in header:
            raise ApiError(f"websocket handshake failed: {header}")

    def close(self) -> None:
        if self.sock:
            try:
                self.sock.close()
            finally:
                self.sock = None

    def send_frame(self, opcode: int, payload: bytes) -> None:
        if not self.sock:
            raise ApiError("websocket is not connected")
        first = 0x80 | opcode
        mask = os.urandom(4)
        length = len(payload)
        if length < 126:
            header = struct.pack("!BB", first, 0x80 | length)
        elif length < 65536:
            header = struct.pack("!BBH", first, 0x80 | 126, length)
        else:
            header = struct.pack("!BBQ", first, 0x80 | 127, length)
        masked = bytes(byte ^ mask[i % 4] for i, byte in enumerate(payload))
        self.sock.sendall(header + mask + masked)

    def send_text(self, text: str) -> None:
        self.send_frame(0x1, text.encode("utf-8"))

    def recv_frame(self) -> Tuple[int, bytes]:
        if not self.sock:
            raise ApiError("websocket is not connected")
        header = self._recv_exact(2)
        first, second = header
        opcode = first & 0x0F
        masked = second & 0x80
        length = second & 0x7F
        if length == 126:
            length = struct.unpack("!H", self._recv_exact(2))[0]
        elif length == 127:
            length = struct.unpack("!Q", self._recv_exact(8))[0]
        mask = self._recv_exact(4) if masked else b""
        payload = self._recv_exact(length)
        if masked:
            payload = bytes(byte ^ mask[i % 4] for i, byte in enumerate(payload))
        return opcode, payload

    def _recv_exact(self, length: int) -> bytes:
        assert self.sock is not None
        data = b""
        while len(data) < length:
            chunk = self.sock.recv(length - len(data))
            if not chunk:
                raise ApiError("websocket closed unexpectedly")
            data += chunk
        return data

    def recv_json(self, timeout: int = 180) -> Dict[str, Any]:
        assert self.sock is not None
        end = time.time() + timeout
        while time.time() < end:
            self.sock.settimeout(max(1, min(10, int(end - time.time()))))
            try:
                opcode, payload = self.recv_frame()
            except socket.timeout:
                continue
            if opcode == 0x8:
                raise ApiError("websocket closed before login completed")
            if opcode == 0x9:
                self.send_frame(0xA, payload)
                continue
            if opcode != 0x1:
                continue
            return json.loads(payload.decode("utf-8"))
        raise ApiError("login timed out")


def open_file(path: Path) -> None:
    opener = "open" if sys.platform == "darwin" else "xdg-open"
    try:
        subprocess.run([opener, str(path)], check=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except Exception:
        pass


def _log_login(msg: Any) -> None:
    """登录过程中的 WebSocket 消息落盘。打包成 exe 后没有控制台，
    出问题只能靠这份日志判断到底收到了什么。"""
    try:
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        with open(CACHE_DIR / "login-debug.log", "a", encoding="utf-8") as handle:
            handle.write(f"{time.strftime('%H:%M:%S')} {json.dumps(msg, ensure_ascii=False) if not isinstance(msg, str) else msg}\n")
    except Exception:
        pass


def login_with_wechat(args: argparse.Namespace) -> None:
    client = YktClient()
    client.auto_save = False
    client.request("/web?use_old_qr=1", expect_json=False)
    ws = WebSocketClient()
    ws.connect()
    try:
        ws.send_text(json.dumps({"op": "requestlogin", "role": "web", "version": 1.4, "type": "qrcode", "from": "web"}, separators=(",", ":")))
        qr_seen = False
        eprint("正在获取微信登录二维码...")
        while True:
            msg = ws.recv_json(timeout=args.timeout)
            _log_login(msg)
            op = msg.get("op")
            if op == "requestlogin":
                qr_url = msg.get("ticket") or msg.get("qrcode")
                if not qr_url:
                    raise ApiError(f"login qr response missing ticket: {msg}")
                CACHE_DIR.mkdir(parents=True, exist_ok=True)
                qr_path = CACHE_DIR / "wechat-login-qrcode.jpg"
                raw = urllib.request.urlopen(qr_url, timeout=20).read()
                qr_path.write_bytes(raw)
                print(f"请用微信扫描二维码：{qr_path}")
                print(f"二维码链接：{qr_url}")
                if args.open_qr:
                    open_file(qr_path)
                qr_seen = True
                eprint("等待微信确认登录...")
            elif op == "loginsuccess":
                if not qr_seen:
                    eprint("已收到登录确认。")
                payload = {"UserID": msg.get("UserID"), "Auth": msg.get("Auth")}
                if not payload["UserID"] or not payload["Auth"]:
                    raise ApiError(f"login success response missing credentials: {msg}")
                result = client.post_json_raw_body("/pc/web_login", payload)
                if not isinstance(result, dict) or not result.get("success"):
                    raise ApiError(f"/pc/web_login failed: {result}")
                client.auto_save = True
                client.save()
                profile = client.check_status()
                SESSION_FILE.write_text(json.dumps({"host": HOST, "user": profile, "saved_at": int(time.time())}, ensure_ascii=False, indent=2), encoding="utf-8")
                print(f"登录成功：{profile.get('name')} ({profile.get('schoolNumber') or profile.get('id')})")
                print(f"登录态已保存：{COOKIE_FILE}")
                return
            else:
                text = json.dumps(msg, ensure_ascii=False)
                eprint(f"收到登录状态：{text}")
                # 服务端把这张码作废了，别原地等到超时，直接换一张新码继续等
                if "expire" in text.lower() or "过期" in text:
                    ws.send_text(json.dumps({"op": "requestlogin", "role": "web", "version": 1.4, "type": "qrcode", "from": "web"}, separators=(",", ":")))
                    eprint("二维码已过期，已自动重新获取")
    finally:
        ws.close()


def collect_classrooms(value: Any, source: str, result: Dict[str, Dict[str, Any]]) -> None:
    if isinstance(value, list):
        for item in value:
            collect_classrooms(item, source, result)
        return
    if not isinstance(value, dict):
        return

    if isinstance(value.get("classroom"), dict):
        merged = dict(value.get("classroom") or {})
        for key in (
            "teacher", "university_name", "university_logo", "university_mini_logo",
            "start_time", "end_time", "start_at", "end_at", "start_date", "end_date",
            "course_start_time", "course_end_time", "classroom_start_time", "classroom_end_time",
            "last_activity_time", "last_access_time", "updated_at", "update_time",
            "semester", "semester_name", "term", "term_name", "course_type", "course_type_name",
            "subject_name", "is_major", "is_required", "is_compulsory",
        ):
            if key in value and key not in merged:
                merged[key] = value[key]
        collect_classrooms(merged, source, result)

    classroom_id = value.get("classroom_id")
    if classroom_id is None and "course" in value and ("students_count" in value or "is_pro" in value):
        classroom_id = value.get("id")
    if classroom_id is not None:
        course = value.get("course") if isinstance(value.get("course"), dict) else {}
        item = {
            "classroom_id": str(classroom_id),
            "classroom_name": value.get("classroom_name") or value.get("name") or "",
            "course_id": value.get("course_id") or course.get("id"),
            "course_name": value.get("course_name") or course.get("name") or value.get("name") or "",
            "teacher_name": (value.get("teacher") or {}).get("name") if isinstance(value.get("teacher"), dict) else "",
            "university_id": value.get("university_id") or course.get("university_id"),
            "platform_id": course.get("platform") or value.get("platform") or 3,
            "source": source,
        }
        for key in (
            "start_time", "end_time", "start_at", "end_at", "start_date", "end_date",
            "course_start_time", "course_end_time", "classroom_start_time", "classroom_end_time",
            "last_activity_time", "last_access_time", "updated_at", "update_time",
            "semester", "semester_name", "term", "term_name", "course_type", "course_type_name",
            "subject_name", "is_major", "is_required", "is_compulsory",
        ):
            if key in value:
                item[key] = value[key]
            elif key in course:
                item[key] = course[key]
        result.setdefault(item["classroom_id"], item)

    for nested_key in ("data", "classrooms", "courses", "pending_archive_classrooms"):
        if nested_key in value:
            collect_classrooms(value[nested_key], source, result)


def discover_classrooms(client: YktClient, include_archived: bool = False, student_only: bool = False) -> List[Dict[str, Any]]:
    endpoints = [("/v/course_meta/learning_list/", "learning_list")]
    if not student_only:
        endpoints.extend([
            ("/v/course_meta/teaching_list/", "teaching_list"),
            ("/v/course_meta/my_courses", "my_courses"),
            ("/v/course_meta/my_courses_top", "my_courses_top"),
        ])
    if include_archived or student_only:
        endpoints.extend(
            [
                ("/v2/api/web/classroom_archive", "archive"),
                ("/v/course_meta/pending_archive_classrooms", "pending_archive"),
            ]
        )
    result: Dict[str, Dict[str, Any]] = {}
    for path, source in endpoints:
        try:
            data = client.get_json(path)
            collect_classrooms(data, source, result)
        except Exception as exc:
            eprint(f"跳过课程列表接口 {path}: {exc}")
    return sorted(result.values(), key=lambda x: (x.get("course_name") or "", x.get("classroom_name") or "", x.get("classroom_id") or ""))


def iter_leaf_nodes(value: Any) -> Iterable[Dict[str, Any]]:
    if isinstance(value, dict):
        if "leaf_type" in value and "id" in value:
            yield value
        for child in value.values():
            yield from iter_leaf_nodes(child)
    elif isinstance(value, list):
        for item in value:
            yield from iter_leaf_nodes(item)


def get_course_tree(client: YktClient, classroom: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    context = {
        "classroom_id": classroom.get("classroom_id"),
        "university_id": classroom.get("university_id"),
        "platform_id": classroom.get("platform_id"),
    }
    client.set_context(context.get("classroom_id"), context.get("university_id"), context.get("platform_id"))
    data = client.get_json("/mooc-api/v1/lms/learn/course/chapter", {"cid": classroom["classroom_id"]}, context)
    if isinstance(data, dict) and data.get("success"):
        return data.get("data") or {}
    return None


def leaf_to_lesson_id(client: YktClient, leaf: Dict[str, Any], context: Dict[str, Any]) -> Optional[str]:
    leaf_id = leaf.get("id")
    if not leaf_id:
        return None
    try:
        data = client.get_json(
            "/c27/online_courseware/instance/resource_tree/leaf_level_info/",
            {"leaf_level_id": leaf_id, "no_loading": "false"},
            context,
        )
        payload = data.get("data") if isinstance(data, dict) else {}
        lesson_id = payload.get("leaf_type_id")
        if lesson_id:
            return str(lesson_id)
    except Exception as exc:
        eprint(f"  叶子 {leaf_id} 映射 lesson_id 失败：{exc}")
    return None


def get_lesson_info(client: YktClient, lesson_id: str, context: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    for path in (
        "/api/v3/classroom-report/student/lesson-info",
        "/api/v3/classroom-report/lesson-info",
    ):
        try:
            data = client.get_json(path, {"lesson_id": lesson_id}, context)
            if isinstance(data, dict) and data.get("code") == 0 and isinstance(data.get("data"), dict):
                return data["data"]
        except Exception:
            continue
    return None


def get_ppt_slides(client: YktClient, lesson_id: str, presentation_id: str, context: Dict[str, Any]) -> List[Dict[str, Any]]:
    for path in (
        "/api/v3/classroom-report/student/ppt",
        "/api/v3/classroom-report/ppt",
    ):
        try:
            data = client.get_json(path, {"lesson_id": lesson_id, "presentationId": presentation_id}, context)
            if isinstance(data, dict) and data.get("code") == 0:
                slides = (data.get("data") or {}).get("slideList") or []
                if slides:
                    return sorted(
                        [slide for slide in slides if slide.get("cover") and slide.get("visible", True)],
                        key=lambda slide: int(slide.get("index") or 0),
                    )
        except Exception:
            continue
    return []


@dataclass
class LessonRecord:
    classroom: Dict[str, Any]
    lesson_id: str
    lesson_name: str
    activity_id: Optional[Any]
    presentation_ids: List[str]


def parse_lesson_report_url(url: str) -> Optional[Tuple[str, str, str]]:
    match = re.search(r"/student-lesson-report/(\d+)/(\d+)/(\d+)", url)
    if not match:
        return None
    return match.group(1), match.group(2), match.group(3)


def is_checkin_lesson_name(name: str) -> bool:
    return bool(re.search(r"(考勤|签到|签退|点名|到课|出勤)", name or ""))


def discover_lessons(
    client: YktClient,
    classrooms: List[Dict[str, Any]],
    limit: Optional[int] = None,
    include_checkin: bool = False,
    course_trees: Optional[Dict[str, Dict[str, Any]]] = None,
) -> List[LessonRecord]:
    lessons: List[LessonRecord] = []
    seen_lessons = set()
    for idx, classroom in enumerate(classrooms, start=1):
        if limit and idx > limit:
            break
        title = f"{classroom.get('course_name') or '未知课程'} / {classroom.get('classroom_name') or classroom['classroom_id']}"
        eprint(f"[{idx}/{len(classrooms)}] 扫描课程：{title}")
        context = {
            "classroom_id": classroom.get("classroom_id"),
            "university_id": classroom.get("university_id"),
            "platform_id": classroom.get("platform_id"),
        }
        tree = (course_trees or {}).get(str(classroom.get("classroom_id")))
        if tree is None:
            try:
                tree = get_course_tree(client, classroom)
            except Exception as exc:
                eprint(f"  跳过，课程学习树读取失败：{exc}")
                continue
        if not tree:
            continue
        ppt_leaves = [leaf for leaf in iter_leaf_nodes(tree) if int(leaf.get("leaf_type") or -1) == 8]

        def resolve_lesson(leaf: Dict[str, Any]) -> Tuple[Dict[str, Any], Optional[str]]:
            return leaf, leaf_to_lesson_id(client, leaf, context)

        # Course-tree reads are independent. Use a small pool and avoid concurrent cookie-file writes.
        client.auto_save = False
        try:
            with ThreadPoolExecutor(max_workers=min(2, len(ppt_leaves)) or 1) as pool:
                resolved_leaves = pool.map(resolve_lesson, ppt_leaves)
                unique_lessons = [
                    (leaf, lesson_id)
                    for leaf, lesson_id in resolved_leaves
                    if lesson_id and (str(classroom.get("classroom_id")), lesson_id) not in seen_lessons
                ]
                seen_lessons.update((str(classroom.get("classroom_id")), lesson_id) for _, lesson_id in unique_lessons)

                def resolve_info(item: Tuple[Dict[str, Any], str]) -> Tuple[Dict[str, Any], str, Optional[Dict[str, Any]]]:
                    leaf, lesson_id = item
                    return leaf, lesson_id, get_lesson_info(client, lesson_id, context)

                lesson_details = pool.map(resolve_info, unique_lessons)
        finally:
            client.auto_save = True

        for leaf, lesson_id, info in lesson_details:
            lesson_name = (info or {}).get("lessonName") or leaf.get("name") or lesson_id
            if not include_checkin and is_checkin_lesson_name(lesson_name):
                eprint(f"  跳过考勤/签到记录：{lesson_name}")
                continue
            presentation_ids = [str(x) for x in ((info or {}).get("presentationIds") or []) if x]
            if not presentation_ids:
                presentation_id = leaf.get("presentation_id") or leaf.get("presentationId") or leaf.get("ppt_id")
                if presentation_id:
                    presentation_ids = [str(presentation_id)]
            if not presentation_ids:
                continue
            lessons.append(
                LessonRecord(
                    classroom=classroom,
                    lesson_id=str(info.get("lessonId") or lesson_id),
                    lesson_name=lesson_name,
                    activity_id=info.get("activityId"),
                    presentation_ids=presentation_ids,
                )
            )
            eprint(f"  发现课件：{lessons[-1].lesson_name} ({len(presentation_ids)} 个 presentation)")
    return lessons


class PdfWriter:
    def __init__(self) -> None:
        self.objects: List[bytes] = []

    def add_object(self, data: bytes) -> int:
        self.objects.append(data)
        return len(self.objects)

    def write(self, path: Path, page_refs: List[int]) -> None:
        pages_obj = len(self.objects) + 1
        catalog_obj = len(self.objects) + 2
        kids = " ".join(f"{ref} 0 R" for ref in page_refs)
        self.add_object(f"<< /Type /Pages /Kids [{kids}] /Count {len(page_refs)} >>".encode("ascii"))
        self.add_object(f"<< /Type /Catalog /Pages {pages_obj} 0 R >>".encode("ascii"))
        with path.open("wb") as f:
            f.write(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
            offsets = [0]
            for i, obj in enumerate(self.objects, start=1):
                offsets.append(f.tell())
                f.write(f"{i} 0 obj\n".encode("ascii"))
                f.write(obj)
                f.write(b"\nendobj\n")
            xref_at = f.tell()
            f.write(f"xref\n0 {len(self.objects) + 1}\n".encode("ascii"))
            f.write(b"0000000000 65535 f \n")
            for offset in offsets[1:]:
                f.write(f"{offset:010d} 00000 n \n".encode("ascii"))
            f.write(
                (
                    "trailer\n"
                    f"<< /Size {len(self.objects) + 1} /Root {catalog_obj} 0 R >>\n"
                    "startxref\n"
                    f"{xref_at}\n"
                    "%%EOF\n"
                ).encode("ascii")
            )


def pdf_stream(dictionary: bytes, data: bytes) -> bytes:
    return dictionary + b"\nstream\n" + data + b"\nendstream"


def jpeg_size(data: bytes) -> Tuple[int, int, int]:
    if not data.startswith(b"\xff\xd8"):
        raise ValueError("not a JPEG image")
    i = 2
    while i < len(data):
        if data[i] != 0xFF:
            i += 1
            continue
        while i < len(data) and data[i] == 0xFF:
            i += 1
        marker = data[i]
        i += 1
        if marker in (0xD8, 0xD9) or 0xD0 <= marker <= 0xD7:
            continue
        if i + 2 > len(data):
            break
        length = int.from_bytes(data[i : i + 2], "big")
        if marker in {0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF}:
            height = int.from_bytes(data[i + 3 : i + 5], "big")
            width = int.from_bytes(data[i + 5 : i + 7], "big")
            components = data[i + 7]
            return width, height, components
        i += length
    raise ValueError("JPEG dimensions not found")


def color_space(components: int) -> str:
    if components == 1:
        return "/DeviceGray"
    if components == 3:
        return "/DeviceRGB"
    if components == 4:
        return "/DeviceCMYK"
    raise ValueError(f"unsupported JPEG component count: {components}")


def download_image(url: str, path: Path) -> None:
    if path.exists() and path.stat().st_size > 0:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    last_error: Optional[BaseException] = None
    for attempt in range(4):
        try:
            req = urllib.request.Request(
                url,
                headers={
                    "User-Agent": USER_AGENT,
                    "Accept": "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
                    "Referer": BASE_URL + "/",
                },
            )
            with urllib.request.urlopen(req, timeout=45) as response:
                data = response.read()
            if not data.startswith(b"\xff\xd8"):
                raise ValueError(f"unexpected image response: {data[:30]!r}")
            tmp = path.with_suffix(path.suffix + ".tmp")
            tmp.write_bytes(data)
            tmp.replace(path)
            return
        except Exception as exc:
            last_error = exc
            time.sleep(1.5 * (attempt + 1))
    raise ApiError(f"download image failed: {url} ({last_error})")


def build_pdf(image_paths: List[Path], output_path: Path) -> None:
    writer = PdfWriter()
    page_refs: List[int] = []
    for page_number, image_path in enumerate(image_paths, start=1):
        data = image_path.read_bytes()
        width, height, components = jpeg_size(data)
        image_obj = writer.add_object(
            pdf_stream(
                (
                    "<< /Type /XObject /Subtype /Image "
                    f"/Width {width} /Height {height} "
                    f"/ColorSpace {color_space(components)} /BitsPerComponent 8 "
                    f"/Filter /DCTDecode /Length {len(data)} >>"
                ).encode("ascii"),
                data,
            )
        )
        command = f"q {width} 0 0 {height} 0 0 cm /Im{page_number} Do Q\n".encode("ascii")
        content_obj = writer.add_object(pdf_stream(f"<< /Length {len(command)} >>".encode("ascii"), command))
        page_obj = writer.add_object(
            (
                "<< /Type /Page "
                f"/Parent {{pages}} 0 R "
                f"/MediaBox [0 0 {width} {height}] "
                f"/Resources << /XObject << /Im{page_number} {image_obj} 0 R >> >> "
                f"/Contents {content_obj} 0 R >>"
            ).encode("ascii")
        )
        page_refs.append(page_obj)
    pages_obj_num = len(writer.objects) + 1
    for ref in page_refs:
        writer.objects[ref - 1] = writer.objects[ref - 1].replace(b"{pages}", str(pages_obj_num).encode("ascii"))
    output_path.parent.mkdir(parents=True, exist_ok=True)
    writer.write(output_path, page_refs)


def lesson_output_path(base_dir: Path, lesson: LessonRecord, presentation_id: str, multiple: bool) -> Path:
    classroom = lesson.classroom
    course_name = sanitize_filename(classroom.get("course_name") or "未知课程")
    class_name = sanitize_filename(classroom.get("classroom_name") or classroom.get("classroom_id") or "未知班级")
    lesson_name = sanitize_filename(lesson.lesson_name or lesson.lesson_id)
    file_name = f"{lesson_name}.pdf"
    if multiple:
        file_name = f"{lesson_name} - {presentation_id}.pdf"
    return base_dir / course_name / class_name / file_name


def download_lesson(client: YktClient, lesson: LessonRecord, output_dir: Path, force: bool = False) -> List[Path]:
    context = {
        "classroom_id": lesson.classroom.get("classroom_id"),
        "university_id": lesson.classroom.get("university_id"),
        "platform_id": lesson.classroom.get("platform_id"),
    }
    client.set_context(context.get("classroom_id"), context.get("university_id"), context.get("platform_id"))
    outputs: List[Path] = []
    for presentation_id in lesson.presentation_ids:
        output_path = lesson_output_path(output_dir, lesson, presentation_id, len(lesson.presentation_ids) > 1)
        if output_path.exists() and output_path.stat().st_size > 0 and not force:
            print(f"已存在，跳过：{output_path}")
            outputs.append(output_path)
            continue
        slides = get_ppt_slides(client, lesson.lesson_id, presentation_id, context)
        if not slides:
            eprint(f"  无可下载课件页，跳过：{lesson.lesson_name} / {presentation_id}")
            continue
        image_dir = CACHE_DIR / "images" / lesson.lesson_id / presentation_id
        image_paths: List[Path] = []
        for slide in slides:
            index = int(slide.get("index") or (len(image_paths) + 1))
            image_path = image_dir / f"{index:03d}.jpg"
            download_image(slide["cover"], image_path)
            image_paths.append(image_path)
        build_pdf(image_paths, output_path)
        print(f"已生成：{output_path} ({len(slides)} 页)")
        outputs.append(output_path)
    return outputs


class _MarkdownHTMLParser(HTMLParser):
    _BLOCK_TAGS = {
        "p", "div", "br", "li", "tr", "table", "section", "article",
        "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "ul", "ol",
    }

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: List[str] = []
        self._skip_depth = 0

    def handle_starttag(self, tag: str, attrs: List[Tuple[str, Optional[str]]]) -> None:
        if tag in {"script", "style"}:
            self._skip_depth += 1
            return
        if self._skip_depth:
            return
        attr = dict(attrs)
        if tag == "img":
            src = (attr.get("src") or attr.get("data-src") or "").strip()
            if src:
                self.parts.append(f"\n\n![题目图片]({urllib.parse.urljoin(BASE_URL, src)})\n\n")
        if tag in self._BLOCK_TAGS:
            self.parts.append("\n")
        if tag in {"td", "th"}:
            self.parts.append(" | ")

    def handle_endtag(self, tag: str) -> None:
        if tag in {"script", "style"}:
            self._skip_depth = max(0, self._skip_depth - 1)
            return
        if self._skip_depth:
            return
        if tag in self._BLOCK_TAGS:
            self.parts.append("\n")

    def handle_data(self, data: str) -> None:
        if not self._skip_depth and data:
            self.parts.append(data)

    def text(self) -> str:
        value = "".join(self.parts).replace("\xa0", " ")
        value = re.sub(r"[ \t\r\f\v]+", " ", value)
        value = re.sub(r"\n[ \t]+", "\n", value)
        value = re.sub(r"\n{3,}", "\n\n", value)
        return value.strip()


def html_to_text(value: Any) -> str:
    if value is None:
        return ""
    if not isinstance(value, str):
        value = str(value)
    if "<" not in value and ">" not in value:
        return value.strip()
    try:
        parser = _MarkdownHTMLParser()
        parser.feed(value)
        parser.close()
        return parser.text()
    except Exception:
        return re.sub(r"<[^>]+>", "", value).replace("\xa0", " ").strip()


def answer_to_text(value: Any) -> str:
    if value is None or value == "":
        return ""
    if isinstance(value, bool):
        return "正确" if value else "错误"
    if isinstance(value, (int, float)):
        return str(value)
    if isinstance(value, str):
        return html_to_text(value)
    if isinstance(value, list):
        return "、".join(filter(None, (answer_to_text(item) for item in value)))
    if isinstance(value, dict):
        for key in ("text", "value", "answer", "content", "key", "name"):
            if key in value:
                text = answer_to_text(value[key])
                if text:
                    return text
    return ""


def _problem_type_name(problem: Dict[str, Any]) -> str:
    mapping = {1: "单选题", 2: "多选题", 3: "投票题", 4: "填空题", 5: "主观题", 6: "判断题"}
    raw = problem.get("problemType") or problem.get("problem_type") or 0
    try:
        return mapping.get(int(raw), f"题型 {raw}")
    except (TypeError, ValueError):
        return "题目"


def _question_content(row: Dict[str, Any]) -> Dict[str, Any]:
    content = row.get("content")
    if not isinstance(content, dict):
        content = row.get("problem")
    if not isinstance(content, dict):
        content = row
    return content


def collect_lesson_questions(
    client: YktClient,
    lesson_id: str,
    context: Optional[Dict[str, Any]] = None,
) -> List[Dict[str, Any]]:
    context = context or {}
    front_time = int(time.time() * 1000)
    response = client.get_json(
        "/api/v3/classroom-report/student/detail",
        {"lesson_id": lesson_id, "front_time": front_time},
        context,
    )
    if not isinstance(response, dict) or response.get("code") not in (None, 0):
        raise ApiError((response or {}).get("msg", "读取课堂习题失败"))
    data = response.get("data") if isinstance(response.get("data"), dict) else {}
    detail = data.get("detail") if isinstance(data.get("detail"), dict) else {}
    identity_id = str(detail.get("identityId") or "")

    ordered_ids: List[str] = []
    contents: Dict[str, Dict[str, Any]] = {}
    records: Dict[str, Dict[str, Any]] = {}

    def remember(row: Any) -> None:
        if not isinstance(row, dict):
            return
        content = _question_content(row)
        problem_id = str(content.get("problemId") or row.get("problemId") or row.get("prob") or "")
        if not problem_id:
            return
        if problem_id not in contents:
            ordered_ids.append(problem_id)
            contents[problem_id] = content
            records[problem_id] = row
            return
        old = contents[problem_id]
        if not html_to_text(old.get("body")) and html_to_text(content.get("body")):
            contents[problem_id] = content
        records[problem_id] = {**records.get(problem_id, {}), **row}

    try:
        review = client.get_json(
            "/api/v3/classroom-report/student/review",
            {"lesson_id": lesson_id, "front_time": front_time},
            context,
        )
        timeline = ((review or {}).get("data") or {}).get("timelineList") or []
        for row in timeline:
            if isinstance(row, dict) and (row.get("sendProblem") or row.get("type") == "problem"):
                remember(row)
    except Exception:
        # 时间线只影响题目顺序；无回顾权限时仍可使用学生作答列表。
        pass

    for row in ((data.get("problem") or {}).get("studentList") or []):
        remember(row)

    questions: List[Dict[str, Any]] = []
    for problem_id in ordered_ids:
        initial_content = contents[problem_id]
        initial_record = records.get(problem_id, {})
        answer_data: Dict[str, Any] = {}
        answer_error = ""
        if not identity_id:
            answer_error = "未取得当前账号的课堂身份信息，只能导出题干。"
        else:
            try:
                answer_response = client.get_json(
                    "/api/v3/classroom-report/problem/student-answer",
                    {
                        "lesson_id": lesson_id,
                        "problemId": problem_id,
                        "identityId": identity_id,
                        "front_time": int(time.time() * 1000),
                    },
                    context,
                )
                if isinstance(answer_response, dict) and answer_response.get("code") in (None, 0):
                    answer_data = answer_response.get("data") or {}
                else:
                    answer_error = (answer_response or {}).get("msg", "答题详情暂不可用")
            except Exception as exc:
                answer_error = f"答题详情暂不可用：{exc}"

        answer_content = answer_data.get("content") if isinstance(answer_data.get("content"), dict) else None
        spec = answer_content or initial_content
        answer_problem = answer_data.get("problem") if isinstance(answer_data.get("problem"), dict) else {}
        record = {**initial_record, **answer_problem}

        options = []
        for option in spec.get("options") or []:
            if isinstance(option, dict):
                options.append({
                    "key": str(option.get("key") or "").strip(),
                    "text": html_to_text(option.get("value") or option.get("body")),
                })

        score = record.get("score")
        if not isinstance(score, (int, float)) or score < 0:
            score = None
        total_score = spec.get("score", initial_record.get("problemscore"))
        if not isinstance(total_score, (int, float)) or total_score <= 0:
            total_score = None

        questions.append({
            "problem_id": problem_id,
            "type": _problem_type_name({**initial_record, **spec}),
            "body": html_to_text(spec.get("body")),
            "options": options,
            "my_answer": answer_to_text(record.get("result")),
            "correct_answer": answer_to_text(spec.get("answer")),
            "score": score,
            "total_score": total_score,
            "correct": record.get("correct") if isinstance(record.get("correct"), bool) else None,
            "explanation": html_to_text(spec.get("remark")),
            "error": answer_error,
        })
    return questions


def render_questions_markdown(
    questions: List[Dict[str, Any]],
    course_name: str,
    lesson_name: str,
    lesson_id: str,
    source_url: str = "",
    *,
    title_suffix: str = "习题",
    id_label: str = "课堂 ID",
    note: str = "",
) -> str:
    lines = [f"# {course_name} · {lesson_name} {title_suffix}", "", f"{id_label}：{lesson_id}"]
    if source_url:
        lines.append(f"来源链接：{source_url}")
    lines += [
        f"导出时间：{time.strftime('%Y-%m-%d %H:%M')}",
        "",
        note or f"共 {len(questions)} 题。仅包含当前账号在雨课堂中有权查看的题干、作答、答案与解析。",
        "",
    ]
    for index, question in enumerate(questions, 1):
        lines += [f"## {index}. {question['type']}", ""]
        lines.append(question.get("body") or "（题干为空，可能是图片题，请在雨课堂中查看原图）")
        lines.append("")
        for option in question.get("options") or []:
            label = f"{option['key']}." if option.get("key") else ""
            lines.append(f"- **{label}** {option.get('text', '')}")
        if question.get("options"):
            lines.append("")
        lines.append(f"**我的答案：** {question['my_answer'] or '未返回作答记录'}")
        if question.get("correct_answer"):
            lines.append(f"**正确答案：** {question['correct_answer']}")
        if question.get("score") is not None:
            score_text = f"{question['score']:g}"
            if question.get("total_score") is not None:
                score_text += f" / {question['total_score']:g}"
            lines.append(f"**得分：** {score_text}")
        if question.get("correct") is True:
            lines.append("**判定：** 正确")
        elif question.get("correct") is False:
            lines.append("**判定：** 错误")
        if question.get("explanation"):
            lines.append(f"**解析：** {question['explanation']}")
        if question.get("error"):
            lines.append(f"> {question['error']}")
        lines.append("")
    return "\n".join(lines).strip() + "\n"


def question_export_filename(course_name: str, lesson_name: str, lesson_id: str) -> str:
    return f"{sanitize_filename(course_name)}_{sanitize_filename(lesson_name)}_{lesson_id}_习题.md"


def exam_export_filename(course_name: str, exam_title: str, exam_id: str) -> str:
    return f"{sanitize_filename(course_name)}_{sanitize_filename(exam_title)}_{exam_id}_试卷.md"


def extract_presentation_ids(info: Dict[str, Any]) -> List[str]:
    ids = [str(item) for item in (info.get("presentationIds") or []) if item]
    for key in ("presentations", "presentationList"):
        for item in info.get(key) or []:
            if isinstance(item, dict):
                presentation_id = item.get("id") or item.get("presentationId") or item.get("presentation_id")
                if presentation_id:
                    ids.append(str(presentation_id))
    return list(dict.fromkeys(ids))


def lesson_id_candidates_from_url(url: str) -> Tuple[List[str], str]:
    parsed = urllib.parse.urlparse(url)
    query = urllib.parse.parse_qs(parsed.query)
    fallback_classroom = ""
    candidates: List[str] = []

    def add(value: Any) -> None:
        value = str(value or "").strip()
        if value.isdigit() and value not in candidates:
            candidates.append(value)

    for key in ("lesson_id", "lessonId"):
        for value in query.get(key, []):
            add(value)
    for key in ("classroom_id", "classroomId", "cid"):
        if query.get(key):
            fallback_classroom = str(query[key][0]).strip()
            break

    path = urllib.parse.unquote(parsed.path)
    report3 = re.search(r"/student-lesson-report/(\d+)/(\d+)/(\d+)", path)
    if report3:
        fallback_classroom = fallback_classroom or report3.group(1)
        add(report3.group(3))
        add(report3.group(2))
    report2 = re.search(r"/student-lesson-report/(\d+)/(\d+)", path)
    if report2:
        fallback_classroom = fallback_classroom or report2.group(1)
        add(report2.group(2))
    fullscreen = re.search(r"/lesson/fullscreen/(?:v\d+/)?(\d+)", path)
    if fullscreen:
        add(fullscreen.group(1))
    if not candidates:
        # 不认识的链接形态：把路径和查询里 15 位以上的长数字都当候选逐个试，
        # 课堂 ID 都是 19 位，试错一次代价小于让用户自己找链接规律。
        for value in re.findall(r"\d{15,}", path + "?" + urllib.parse.unquote(parsed.query)):
            add(value)
    return candidates, fallback_classroom


def resolve_lesson_from_url(client: YktClient, url: str) -> LessonRecord:
    url = (url or "").strip()
    if not url.startswith(("http://", "https://")):
        raise ApiError("请粘贴完整的雨课堂链接（以 http(s):// 开头）")
    path = urllib.parse.urlparse(url).path
    if re.search(r"/(?:v2/web/)?(?:exam|quiz|student-exam|studentQuiz)/", path):
        raise ApiError("这是试卷/测验链接，请在课程中心对应课程下用「测验与试卷」导出。")

    candidates, fallback_classroom = lesson_id_candidates_from_url(url)
    if not candidates:
        raise ApiError("链接里没有识别到课堂 ID。请复制浏览器地址栏中的课堂报告或课件链接。")

    last_error: Optional[Exception] = None
    for lesson_id in candidates:
        context = {"classroom_id": fallback_classroom, "platform_id": 3}
        try:
            info = get_lesson_info(client, lesson_id, context)
        except Exception as exc:
            last_error = exc
            continue
        if not info:
            continue
        classroom_id = str(info.get("classroomId") or fallback_classroom or "")
        classroom = {
            "classroom_id": classroom_id,
            "course_id": str(info.get("courseId") or ""),
            "course_name": info.get("courseName") or "链接导入课程",
            "classroom_name": info.get("classroomName") or "链接导入班级",
            "university_id": info.get("universityId") or info.get("uv_id") or "",
            "platform_id": 3,
        }
        return LessonRecord(
            lesson_id=str(info.get("lessonId") or lesson_id),
            classroom=classroom,
            lesson_name=info.get("lessonName") or info.get("title") or "未命名课堂",
            activity_id=str(info.get("activityId") or ""),
            presentation_ids=extract_presentation_ids(info),
        )
    if isinstance(last_error, ApiError):
        raise last_error
    raise ApiError("无法通过该链接读取课堂。请确认当前账号能在浏览器中打开该课件。")


EXAM_HOST_SUFFIXES = ("yuketang.cn", "xuetangx.com")
_EXAM_TYPE_NAMES = {1: "单选题", 2: "多选题", 3: "判断题", 4: "填空题", 5: "主观题", 6: "试卷", 9: "外链题"}


def _number(value: Any) -> Optional[float]:
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        return float(value) if value == value else None
    if isinstance(value, str) and value.strip():
        try:
            return float(value)
        except ValueError:
            return None
    return None


def _nonneg(value: Any) -> Optional[float]:
    number = _number(value)
    return number if number is not None and number >= 0 else None


def _unwrap_data(response: Any, action: str = "雨课堂接口") -> Dict[str, Any]:
    if not isinstance(response, dict):
        raise ApiError(f"{action}返回异常")
    for key in ("errcode", "error_code", "code"):
        code = response.get(key)
        if code in (None, 0, "0"):
            continue
        message = response.get("errmsg") or response.get("msg") or response.get("error") or ""
        if str(code) in ("401", "401000", "403"):
            raise ApiError("雨课堂登录已失效，请重新扫码登录")
        raise ApiError(f"{message or (action + '失败')}（{key}={code}）")
    if response.get("success") is False:
        raise ApiError(response.get("msg") or f"{action}未成功")
    data = response.get("data")
    if not isinstance(data, dict):
        raise ApiError(f"{action}没有返回数据")
    return data


def exam_review_block_reason(cover: Dict[str, Any]) -> str:
    """老师/雨课堂不允许回顾时给出直白原因；空字符串表示可以继续读取试卷。"""
    result = cover.get("result") if isinstance(cover.get("result"), dict) else {}
    status = result.get("status")
    if status == 1:
        return "这场考试还在进行中，交卷后才能回顾。"
    if status not in (4, 5):
        return "还没交卷或缺考，雨课堂不提供试卷回顾。"
    if cover.get("show_perm") is not True:
        return "老师没有开放这份测验/试卷的回顾，题目不能导出。"
    release = _nonneg(cover.get("show_score_time"))
    now = _nonneg(cover.get("server_time")) or time.time() * 1000
    if release is not None and release > 0 and release > now:
        return "老师还没到公开试卷回顾的时间。"
    return ""


def exam_ref_from_url(url: str) -> Optional[Tuple[str, str]]:
    """从雨课堂试卷/结果链接里取 (classroom_id, exam_id)；classroom_id 可能为空。"""
    raw = (url or "").strip()
    if not raw.startswith(("http://", "https://")):
        return None
    parsed = urllib.parse.urlparse(raw)
    path = urllib.parse.unquote(parsed.path)
    if not re.search(r"(exam|quiz|trans|result)", path + "?" + parsed.query, re.I):
        return None
    query = urllib.parse.parse_qs(parsed.query)
    classroom = ""
    exam = ""
    for key in ("classroom_id", "classroomId", "cid"):
        if query.get(key):
            classroom = str(query[key][0]).strip()
            break
    for key in ("exam_id", "examId", "paper_id"):
        if query.get(key):
            exam = str(query[key][0]).strip()
            break
    pair = re.search(
        r"/(?:v2/web/)?(?:student-)?(?:exam|quiz|trans|student-exam|studentQuiz|exam-result)/(\d+)/(\d+)",
        path,
    )
    if pair:
        classroom = classroom or pair.group(1)
        exam = exam or pair.group(2)
    if not exam:
        single = re.search(r"/(?:result|exam)/(\d{5,})", path)
        if single:
            exam = single.group(1)
    if not exam.isdigit():
        return None
    return classroom, exam


def fetch_exam_cover(
    client: YktClient,
    exam_id: str,
    classroom_id: str,
    context: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    ctx = dict(context or {})
    if classroom_id:
        ctx["classroom_id"] = classroom_id
    response = client.get_json(
        "/v/exam/cover",
        {"exam_id": str(exam_id), "classroom_id": str(classroom_id)},
        ctx,
    )
    return _unwrap_data(response, "读取试卷封面失败")


def normalize_exam_host(value: Any) -> str:
    raw = str(value or "").strip() or "https://changjiang-exam.yuketang.cn"
    parsed = urllib.parse.urlparse(raw if "://" in raw else f"https://{raw}")
    host = (parsed.hostname or "").lower()
    allowed = any(host == suffix or host.endswith("." + suffix) for suffix in EXAM_HOST_SUFFIXES)
    if parsed.scheme != "https" or not host or parsed.port is not None or not allowed:
        raise ApiError("雨课堂返回了不支持的考试服务地址，请到官网查看。")
    return host


def _login_exam_room(host: str, token: str, user_id: str, exam_id: str) -> Dict[str, str]:
    jar = http.cookiejar.CookieJar()

    class _NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, req: Any, fp: Any, code: Any, msg: Any, hdrs: Any, newurl: Any) -> Any:
            return None

    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar), _NoRedirect())
    next_url = f"https://{host}/result/{exam_id}?isFrom=2"
    query = urllib.parse.urlencode({
        "exam_id": exam_id,
        "user_id": user_id,
        "crypt": token,
        "next": next_url,
        "language": "zh",
    })
    try:
        response = opener.open(f"https://{host}/login?{query}", timeout=30)
        response.read()
    except urllib.error.HTTPError as exc:
        if exc.code not in (301, 302, 303, 307, 308):
            raise ApiError(f"进入考试回顾失败（HTTP {exc.code}）")
    except Exception as exc:
        raise ApiError(f"进入考试回顾失败：{exc}")
    cookies = {cookie.name: cookie.value for cookie in jar}
    if not cookies.get("x_access_token"):
        raise ApiError("雨课堂没有发回考试回顾凭证，可能登录状态已失效。")
    return cookies


def _exam_room_json(host: str, path: str, exam_id: str, cookies: Dict[str, str]) -> Dict[str, Any]:
    url = f"https://{host}{path}?{urllib.parse.urlencode({'exam_id': exam_id})}"
    headers = {
        "User-Agent": USER_AGENT,
        "Accept": "application/json",
        "x-client": "web",
        "xtbz": "cloud",
        "Referer": f"https://{host}/result/{exam_id}?isFrom=2",
        "Cookie": "; ".join(f"{key}={value}" for key, value in cookies.items()),
    }
    request = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.build_opener().open(request, timeout=30) as response:
            raw = response.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", "replace")[:200]
        raise ApiError(f"读取试卷失败（HTTP {exc.code}）{detail}")
    except Exception as exc:
        raise ApiError(f"读取试卷失败：{exc}")
    try:
        payload = json.loads(raw)
    except ValueError:
        raise ApiError("试卷接口返回的不是 JSON，可能需要在浏览器里重新确认登录。")
    return _unwrap_data(payload, "读取试卷失败")


def _exam_problem_type(problem: Dict[str, Any]) -> str:
    type_text = str(problem.get("TypeText") or "").strip()
    if type_text:
        return type_text
    raw = problem.get("ProblemType", problem.get("Type", problem.get("problem_type", 0)))
    try:
        code = int(raw)
    except (TypeError, ValueError):
        code = 0
    return _EXAM_TYPE_NAMES.get(code, f"题型 {raw}" if code else "题目")


def parse_exam_paper(
    paper: Dict[str, Any],
    results: Dict[str, Any],
    cover: Dict[str, Any],
) -> List[Dict[str, Any]]:
    """把 show_paper.problems 和 problem_results 按 problem_id 对齐。

    实测约定：problem_results 顺序和试卷相反，不能按位置配对；
    只有封面 show_answer=true 才干展示参考答案和解析。
    """
    show_answer = cover.get("show_answer") is True
    result_rows = results.get("problem_results") if isinstance(results.get("problem_results"), list) else []
    result_map: Dict[str, Dict[str, Any]] = {}
    for row in result_rows:
        if isinstance(row, dict):
            key = str(row.get("problem_id") or row.get("problemId") or "")
            if key:
                result_map[key] = row
    problems = paper.get("problems") if isinstance(paper.get("problems"), list) else []
    questions: List[Dict[str, Any]] = []
    for index, problem in enumerate(problems, 1):
        if not isinstance(problem, dict):
            continue
        problem_id = str(problem.get("problem_id") or problem.get("ProblemID") or index)
        row = result_map.get(problem_id, {})
        raw_body = problem.get("Body") if problem.get("Body") is not None else problem.get("body")
        options = []
        for raw_option in problem.get("Options") or []:
            if isinstance(raw_option, dict):
                key = str(raw_option.get("key") or raw_option.get("name") or "").strip()
                value = raw_option.get("value") if raw_option.get("value") is not None else raw_option.get("content")
                options.append({"key": key, "text": html_to_text(value)})
            else:
                options.append({"key": "", "text": html_to_text(raw_option)})
        my_answer = answer_to_text(row.get("result"))
        if not my_answer and row.get("finished") is False:
            my_answer = "（未作答）"
        correct = row.get("correct") if isinstance(row.get("correct"), bool) else None
        questions.append({
            "problem_id": problem_id,
            "type": _exam_problem_type(problem),
            "body": html_to_text(raw_body),
            "options": options,
            "my_answer": my_answer,
            "correct_answer": (answer_to_text(row.get("answer")) or answer_to_text(problem.get("Answer"))) if show_answer else "",
            "score": _nonneg(row.get("grade")),
            "total_score": _nonneg(problem.get("score") if problem.get("score") is not None else problem.get("Score")),
            "correct": correct,
            "explanation": html_to_text(problem.get("Remark")) if show_answer else "",
            "error": "",
        })
    return questions


def fetch_exam_paper(
    client: YktClient,
    exam_id: str,
    classroom_id: str,
    context: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """只读读取已交卷且老师允许回顾的测验/试卷；任何门禁不通过都直接拒绝。"""
    exam_id = str(exam_id)
    classroom_id = str(classroom_id)
    ctx = dict(context or {})
    ctx["classroom_id"] = classroom_id
    cover = fetch_exam_cover(client, exam_id, classroom_id, ctx)
    blocked = exam_review_block_reason(cover)
    if blocked:
        raise ApiError(blocked)
    token_response = client.request(
        "/v/exam/gen_token",
        method="POST",
        json_body={"exam_id": exam_id, "classroom_id": classroom_id},
        context=ctx,
    )
    token_data = _unwrap_data(token_response, "获取考试回顾凭证失败")
    token = str(token_data.get("token") or "")
    user_id = str(token_data.get("user_id") or "")
    if not token or not user_id:
        raise ApiError("雨课堂没有返回考试回顾凭证。")
    host = normalize_exam_host(token_data.get("exam_host"))
    cookies = _login_exam_room(host, token, user_id, exam_id)
    room_cover = _exam_room_json(host, "/exam_room/cover", exam_id, cookies)
    blocked = exam_review_block_reason(room_cover)
    if blocked:
        raise ApiError(blocked)
    paper = _exam_room_json(host, "/exam_room/show_paper", exam_id, cookies)
    results = _exam_room_json(host, "/exam_room/problem_results", exam_id, cookies)
    questions = parse_exam_paper(paper, results, room_cover)
    return {
        "exam_id": exam_id,
        "title": str(room_cover.get("title") or cover.get("title") or f"试卷 {exam_id}"),
        "course_name": str(room_cover.get("course_name") or cover.get("course_name") or ""),
        "classroom_name": str(room_cover.get("classroom_name") or cover.get("classroom_name") or ""),
        "show_answer": room_cover.get("show_answer") is True,
        "description": html_to_text(room_cover.get("description")),
        "questions": questions,
    }


def list_classroom_exams(client: YktClient, tree: Dict[str, Any], classroom: Dict[str, Any]) -> List[Dict[str, Any]]:
    """列出一门课里的测验/试卷（leaf_type=5）以及当前账号能不能回顾。"""
    classroom_id = str(classroom.get("classroom_id") or "")
    ctx = {
        "classroom_id": classroom_id,
        "university_id": classroom.get("university_id") or "",
        "platform_id": classroom.get("platform_id") or 3,
    }
    items: List[Dict[str, Any]] = []
    for leaf in iter_leaf_nodes(tree or {}):
        if int(leaf.get("leaf_type") or -1) != 5:
            continue
        leaf_id = str(leaf.get("id") or "")
        title = str(leaf.get("name") or leaf.get("title") or "测验/试卷")
        if not leaf_id:
            continue
        try:
            info_response = client.get_json(
                f"/mooc-api/v1/lms/learn/leaf_info/{classroom_id}/{leaf_id}/",
                {"cid": classroom_id, "term": "latest", "uv_id": str(classroom.get("university_id") or 2803), "classroom_id": classroom_id},
                ctx,
            )
            info = info_response.get("data") if isinstance(info_response, dict) and isinstance(info_response.get("data"), dict) else {}
            exam_id = str((info.get("content_info") or {}).get("leaf_type_id") or "")
            if not exam_id:
                items.append({"leaf_id": leaf_id, "exam_id": "", "title": title, "available": False, "reason": "没读到试卷编号"})
                continue
            cover = fetch_exam_cover(client, exam_id, classroom_id, ctx)
            blocked = exam_review_block_reason(cover)
            items.append({
                "leaf_id": leaf_id,
                "exam_id": exam_id,
                "title": str(cover.get("title") or title),
                "available": not blocked,
                "reason": blocked or "已开放回顾",
            })
        except Exception as exc:
            items.append({"leaf_id": leaf_id, "exam_id": "", "title": title, "available": False, "reason": f"暂时读不到：{exc}"})
    return items


def command_status(_: argparse.Namespace) -> None:
    client = YktClient()
    profile = client.check_status()
    print(json.dumps(profile, ensure_ascii=False, indent=2))


def command_import_cookie(args: argparse.Namespace) -> None:
    cookie = args.cookie or os.environ.get("YKT_COOKIE")
    if not cookie:
        raise ApiError("请通过 --cookie 或环境变量 YKT_COOKIE 提供 Cookie 字符串")
    client = YktClient()
    client.import_cookie(cookie, save=True)
    profile = client.check_status()
    SESSION_FILE.write_text(json.dumps({"host": HOST, "user": profile, "saved_at": int(time.time())}, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Cookie 导入成功：{profile.get('name')} ({profile.get('schoolNumber') or profile.get('id')})")


def command_list_courses(args: argparse.Namespace) -> None:
    client = YktClient()
    if args.cookie or os.environ.get("YKT_COOKIE"):
        client.import_cookie(args.cookie or os.environ["YKT_COOKIE"], save=False)
    client.check_status()
    classrooms = discover_classrooms(client, include_archived=args.include_archived)
    if args.limit:
        classrooms = classrooms[: args.limit]
    for item in classrooms:
        print(
            json.dumps(
                {
                    "classroom_id": item.get("classroom_id"),
                    "course_name": item.get("course_name"),
                    "classroom_name": item.get("classroom_name"),
                    "teacher_name": item.get("teacher_name"),
                    "source": item.get("source"),
                },
                ensure_ascii=False,
            )
        )
    print(f"共 {len(classrooms)} 个课堂")


def lessons_from_urls(client: YktClient, urls: List[str]) -> List[LessonRecord]:
    records: List[LessonRecord] = []
    for url in urls:
        parsed = parse_lesson_report_url(url)
        if not parsed:
            eprint(f"无法识别课堂报告 URL，跳过：{url}")
            continue
        classroom_id, lesson_id, activity_id = parsed
        classroom = {
            "classroom_id": classroom_id,
            "classroom_name": classroom_id,
            "course_name": "从URL下载",
            "university_id": None,
            "platform_id": 3,
        }
        context = {"classroom_id": classroom_id, "platform_id": 3}
        info = get_lesson_info(client, lesson_id, context)
        if not info:
            eprint(f"无法读取课件信息，跳过：{url}")
            continue
        records.append(
            LessonRecord(
                classroom=classroom,
                lesson_id=str(info.get("lessonId") or lesson_id),
                lesson_name=info.get("lessonName") or lesson_id,
                activity_id=info.get("activityId") or activity_id,
                presentation_ids=[str(x) for x in (info.get("presentationIds") or []) if x],
            )
        )
    return records


def command_download(args: argparse.Namespace) -> None:
    client = YktClient()
    if args.cookie or os.environ.get("YKT_COOKIE"):
        client.import_cookie(args.cookie or os.environ["YKT_COOKIE"], save=False)
    client.check_status()

    output_dir = Path(args.output_dir).expanduser().resolve()
    if args.from_url:
        lessons = lessons_from_urls(client, args.from_url)
    else:
        classrooms = discover_classrooms(client, include_archived=args.include_archived)
        if args.classroom_id:
            wanted = set(str(x) for x in args.classroom_id)
            classrooms = [item for item in classrooms if str(item.get("classroom_id")) in wanted]
            known = {str(item.get("classroom_id")) for item in classrooms}
            for cid in sorted(wanted - known):
                classrooms.append(
                    {
                        "classroom_id": cid,
                        "classroom_name": cid,
                        "course_name": cid,
                        "university_id": args.university_id,
                        "platform_id": args.platform_id,
                        "source": "manual",
                    }
                )
        lessons = discover_lessons(
            client,
            classrooms,
            limit=args.limit_classrooms,
            include_checkin=args.include_checkin,
        )

    if args.dry_run:
        for lesson in lessons:
            print(
                json.dumps(
                    {
                        "classroom_id": lesson.classroom.get("classroom_id"),
                        "course_name": lesson.classroom.get("course_name"),
                        "lesson_id": lesson.lesson_id,
                        "lesson_name": lesson.lesson_name,
                        "presentation_ids": lesson.presentation_ids,
                    },
                    ensure_ascii=False,
                )
            )
        print(f"共发现 {len(lessons)} 节有课件的课")
        return

    outputs: List[str] = []
    for i, lesson in enumerate(lessons, start=1):
        eprint(f"[{i}/{len(lessons)}] 下载课件：{lesson.lesson_name}")
        for path in download_lesson(client, lesson, output_dir, force=args.force):
            outputs.append(str(path))

    manifest = {
        "downloaded_at": int(time.time()),
        "output_dir": str(output_dir),
        "files": outputs,
        "lessons": len(lessons),
    }
    manifest_path = output_dir / "download-manifest.json"
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"完成：共 {len(outputs)} 个 PDF")
    print(f"清单：{manifest_path}")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="长江雨课堂课件批量下载 CLI")
    sub = parser.add_subparsers(dest="command", required=True)

    login = sub.add_parser("login", help="微信扫码登录并保存登录态")
    login.add_argument("--timeout", type=int, default=180, help="等待扫码确认的秒数，默认 180")
    login.add_argument("--no-open-qr", dest="open_qr", action="store_false", help="不要自动打开二维码图片")
    login.set_defaults(func=login_with_wechat, open_qr=True)

    status = sub.add_parser("status", help="检查当前登录态")
    status.set_defaults(func=command_status)

    imp = sub.add_parser("import-cookie", help="导入浏览器 Cookie 作为登录态")
    imp.add_argument("--cookie", help="Cookie 字符串；也可用环境变量 YKT_COOKIE")
    imp.set_defaults(func=command_import_cookie)

    ls = sub.add_parser("list-courses", help="列出当前账号可访问的课堂")
    ls.add_argument("--include-archived", action="store_true", help="同时列出归档/待归档课堂")
    ls.add_argument("--limit", type=int, help="最多显示多少条")
    ls.add_argument("--cookie", help=argparse.SUPPRESS)
    ls.set_defaults(func=command_list_courses)

    dl = sub.add_parser("download", help="下载课件并合成 PDF")
    dl.add_argument("--output-dir", default=str(DEFAULT_OUTPUT_DIR), help=f"输出目录，默认 {DEFAULT_OUTPUT_DIR}")
    dl.add_argument("--include-archived", action="store_true", help="同时扫描归档/待归档课堂")
    dl.add_argument("--classroom-id", action="append", help="只下载指定课堂，可重复")
    dl.add_argument("--from-url", action="append", help="从 student-lesson-report URL 下载，可重复")
    dl.add_argument("--university-id", help="手工指定 classroom-id 时可补充 university_id")
    dl.add_argument("--platform-id", default=3, help="手工指定 classroom-id 时可补充 platform_id，默认 3")
    dl.add_argument("--limit-classrooms", type=int, help="调试用：最多扫描多少个课堂")
    dl.add_argument("--dry-run", action="store_true", help="只列出将下载的课件，不生成 PDF")
    dl.add_argument("--force", action="store_true", help="已存在 PDF 时强制重新生成")
    dl.add_argument("--include-checkin", action="store_true", help="包含名称里带考勤/签到/点名的课堂记录")
    dl.add_argument("--cookie", help=argparse.SUPPRESS)
    dl.set_defaults(func=command_download)

    return parser


def main(argv: Optional[List[str]] = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        args.func(args)
        return 0
    except ApiError as exc:
        eprint(f"错误：{exc}")
        return 1
    except KeyboardInterrupt:
        eprint("已取消。")
        return 130


if __name__ == "__main__":
    raise SystemExit(main())
