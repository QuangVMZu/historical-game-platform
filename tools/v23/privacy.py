"""Offline exposure checks. No values, secret hashes, request bodies or line text are emitted."""

from __future__ import annotations

import contextlib
import gzip
import hashlib
import io
import json
import logging
import os
import re
import sys
import time
import warnings
import zipfile
import zlib
from collections import Counter
from datetime import datetime, timedelta, timezone
from importlib.metadata import version
from pathlib import Path

import pathspec
from PIL import Image
from pypdf import PdfReader

ROOT = Path(__file__).resolve().parents[2]
DOCS = "docs/defense-v2_3"
EVIDENCE = "artifacts/qa/defense-v2_3"
OUTPUT = DOCS + "/qa/PRIVACY_CHECK.json"
# One interrupted capture, frozen before retry. All other archives must have a
# complete, verifiable end marker. A replacement at this path fails closed.
INTERRUPTED_PATH = (
    EVIDENCE + "/P10/L50-2026-12-15T14-15-28-593Z-0db553/traffic.ndjson.gz"
)
INTERRUPTED_SIZE = 873926
INTERRUPTED_SHA256 = "e50b54704f7739fc6341e83ef8cbaadac426a4e9d54e8b8d1dcd43fc12971810"
SOURCE = (
    "apps",
    "config",
    "content",
    "packages",
    "scripts",
    "tests",
    "tools",
    ".github",
    "docs/api",
)
PRIVATE = ROOT / ".local/v23/private"
SKIP = {
    "node_modules",
    "__pycache__",
    ".pnpm-store",
    ".git",
    ".ruff_cache",
    ".pytest_cache",
}
BINARY = {
    ".webp",
    ".png",
    ".jpg",
    ".jpeg",
    ".woff",
    ".woff2",
    ".pdf",
    ".xlsx",
    ".zip",
    ".gz",
}
CHUNK = 2 << 20
MAX_MEMBER = 64 << 20
SAFE_PATH = re.compile(r"^[A-Za-z0-9_./\- ]+$")
UTC7 = timezone(timedelta(hours=7))
logging.disable(logging.CRITICAL)
warnings.simplefilter("ignore")

# Known account values, private keys and raw session cookies always fail, even
# if the detector for generic literal assignments recognizes a test fixture.
MESSAGE = "Phòng cần mật khẩu. Hãy kiểm tra lại mật khẩu với giảng viên."
PROOF_DIRECTORIES = {
    "tools/defense-v2_2/" + name + ".mjs"
    for name in ("editor-reject", "editor-review", "editor-ui", "receipt-publish")
}


def exception_reason(path, rule, value, hit, data):
    if rule == "password_literal":
        if path == "tests/service23.test.ts":
            line = data.count(b"\n", 0, hit.start()) + 1
            if (line, len(value)) in {(283, 9), (317, 3)} and value.isalpha():
                return "unit-only synthetic password at line " + str(line)
        if path.endswith(
            ("/errors.ts", "/errors.ts.html", "/standalone.js", "/index.js")
        ):
            if value == MESSAGE.encode():
                return "Vietnamese room-password prompt"
            if b"\\x" in value or b"\\u" in value:
                try:
                    text = json.loads(
                        '"' + value.decode().replace("\\x", "\\u00") + '"'
                    )
                    if text == MESSAGE:
                        return "escaped Vietnamese room-password prompt"
                except (UnicodeDecodeError, ValueError):
                    pass
    if (
        rule == "proof_literal"
        and path in PROOF_DIRECTORIES
        and value.startswith(b"artifacts/qa/defense-v2_2/")
    ):
        return "V2.2 evidence directory prefix"
    return None


# The first field is a cheap, lowercase prefilter. Avoid applying every regular
# expression to every large compressed traffic stream.
RULES = [
    (
        b"private key-----",
        "pem_key",
        rb"-----begin (?:[a-z0-9 ]+ )?private key-----(?:\s|\\n|\\r)*[a-z0-9/+]{16,}",
    ),
    (b"aiza", "provider_key", rb"AIza[\w-]{35}"),
    (b"ya29.", "oauth_access", rb"\bya29\.[a-z0-9_-]{24,}"),
    (b"1//", "oauth_refresh", rb"\b1//[a-z0-9_-]{24,}"),
    (b"eyj", "jwt", rb"\beyj[\w-]{5,}\.eyj[\w-]{5,}\.[\w-]*"),
    (b"bearer", "bearer", rb"\bbearer[ \t]+[a-z0-9_.+~/-]{16,}={0,2}"),
    (b"basic ", "basic_auth", rb"\bbasic[ \t]+[a-z0-9+/]{12,}={0,2}"),
    (b"ab23_", "application_cookie", rb"ab23_[\w-]+_(?:session|resume)=[\w-]{16,}"),
    (
        b"cookie",
        "cookie_header",
        rb"""(?:set-)?cookie["']?\s*[:=]\s*["']?[\w.\-]+=[a-z0-9/_.+~-]{12,}""",
    ),
    (
        b"cookie",
        "captured_cookie",
        rb"""["'](?:set-)?cookie["']\s*,\s*["']value["']\s*:\s*["'][^"'\r\n]{12,}""",
    ),
    (
        b"password",
        "password_literal",
        rb"""(?<![\w-])(?:room|new|old|user)?password(?:hash)?["']?\s*[:=]\s*["']([^'"\r\n]{1,256})["']""",
    ),
    (
        b"token",
        "token_literal",
        rb"""(?:access|refresh|id|auth|csrf|session|api)?[_-]?token["']?\s*[:=]\s*["']([a-z0-9_.~+/-]{16,}={0,2})["']""",
    ),
    (
        b"secret",
        "secret_literal",
        rb"""(?:client[_-]?)?secret["']?\s*[:=]\s*["']([a-z0-9_.~+/-]{16,}={0,2})["']""",
    ),
    (
        b"key",
        "key_literal",
        rb"""(?:api|private|session|controller)[_-]?key["']?\s*[:=]\s*["']([a-z0-9_.~+/-]{16,}={0,2})["']""",
    ),
    (
        b"proof",
        "proof_literal",
        rb"""(?:guest|resume)?proof["']?\s*[:=]\s*["']([a-z0-9_.~+/-]{16,}={0,2})["']""",
    ),
    (b"://", "uri_password", rb"""https?://[\w.%+-]+:[^/\s@"']{3,128}@"""),
    (
        b"=",
        "query_secret",
        rb"""[?&](?:password|access_token|id_token|token|api_key|proof|secret|session_key)=[a-z0-9_.%+~-]{6,}""",
    ),
    (
        b"=",
        "env_secret",
        rb"""(?:^|[\n\r\t ])(?:[a-z_0-9]*_)?(?:password|auth_token|api_key|private_key|secret|_authtoken)\s*=\s*["']?[a-z0-9_./+~-]{12,}={0,2}(?=$|["'\s,;])""",
    ),
]
CHECKS = [(tag, name, re.compile(pattern, re.I)) for tag, name, pattern in RULES]
DELIMITERS = bytes(
    i
    if i in b"0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_-"
    else 32
    for i in range(256)
)
MASK = re.compile(
    rb"^(?:\*+|x{5,}|<(?:redacted|hidden)>|\[(?:redacted|hidden)\]|redacted|masked|MISSING_EXTERNAL)$",
    re.I,
)
URL_ESCAPE = re.compile(rb"%(?:3[dD]|3[aA]|22|27|20)")
ANSI = re.compile(rb"\x1b\[[0-9;?]*[a-zA-Z]")
IGNORES = (".gitignore", ".npmignore", ".dockerignore", ".vercelignore")
SAMPLES = (
    ".local/v23/private/local/accounts.json",
    ".local/v23/private/local/session.key",
    ".local/v23/private/local/controller.key",
    ".local/v23/private/hybrid.disabled.env",
    ".local/v23/runtime/build.json",
    ".local/mln131/bank.json",
    ".local/test/snapshot/metadata.json",
    "apps/web/.local/private/canary.txt",
    "apps/web/.env.local",
    ".env.production.local",
    "apps/functions/accounts.json",
    "apps/functions/service.pem",
    "tools/test.pfx",
    "nested/session.key",
    "nested/backup-sample/state.json",
    "nested/a.zip",
    "nested/a.xlsx",
    ".firebase/cache",
    ".vercel/project.json",
    "playwright-report/index.html",
    "test-results/private.har",
    "firestore-debug.log",
)


def now():
    return datetime.now(UTC7).isoformat(timespec="seconds")


def windows(lower, marker):
    """Limit regex work on logs to neighborhoods of candidate field labels."""
    left = right = 0
    while (pos := lower.find(marker, right)) >= 0:
        if right and pos > right + 640:
            yield left, right + 512
            left = max(0, pos - 128)
        elif not right:
            left = max(0, pos - 128)
        right = pos + len(marker)
    if right:
        yield left, right + 512


def collect():
    """Read only credential sources belonging to this workspace, never export their paths."""
    values, files = set(), Counter()
    locations = [ROOT / ".local"]
    locations += [
        d / ".local" for d in (ROOT / ".local").glob("defense-*") if d.is_dir()
    ]
    locations += [d for d in PRIVATE.glob("*") if d.is_dir()]
    locations += [d for d in PRIVATE.glob("*/state") if d.is_dir()]
    locations += [d for d in PRIVATE.glob("*/snapshot-*-private") if d.is_dir()]
    locations += [d for d in PRIVATE.glob("*/.local/v23/private/*") if d.is_dir()]
    for parent in sorted(set(locations)):
        if not parent.resolve().is_relative_to(ROOT / ".local"):
            raise ValueError("reference boundary")
        for name in ("accounts.json", "session.key", "controller.key"):
            file = parent / name
            if not file.is_file():
                continue
            if not file.resolve().is_relative_to(ROOT / ".local"):
                raise ValueError("reference boundary")
            raw = file.read_text(encoding="utf-8-sig").strip()
            if name == "accounts.json":
                records = json.loads(raw)
                passwords = [item["password"] for item in records]
                if not all(isinstance(v, str) and len(v) >= 12 for v in passwords):
                    raise ValueError("invalid reference")
                values.update(p.encode() for p in passwords)
            else:
                if not re.fullmatch(r"[0-9a-fA-F]{64}", raw):
                    raise ValueError("invalid key")
                values.add(raw.encode())
            files[name] += 1
    for profile in ("local", "test", "hybrid-local"):
        if not all(
            (PRIVATE / profile / n).is_file()
            for n in ("accounts.json", "session.key", "controller.key")
        ):
            raise ValueError("required references missing")
    return tuple(sorted(values)), files


def walk():
    for file in sorted(ROOT.iterdir()):
        if file.is_file():
            yield file
    for top in (*SOURCE, DOCS, EVIDENCE):
        for base, dirs, files in os.walk(ROOT / top):
            dirs[:] = sorted(d for d in dirs if d not in SKIP)
            for name in sorted(files):
                file = Path(base) / name
                if file.relative_to(ROOT).as_posix() != OUTPUT:
                    yield file


def category(path):
    if path.startswith(EVIDENCE + "/"):
        return "evidence"
    if path.startswith(DOCS + "/"):
        return "documentation"
    if path.startswith(("apps/web/public/", "apps/web/dist/")):
        return "public"
    if path.startswith("apps/functions/lib/"):
        return "backend_build"
    if path.startswith("config/") or "/" not in path:
        return "root_and_configuration"
    return "source"


def decode(data):
    head = data[:128]
    if head.startswith((b"\xff\xfe", b"\xfe\xff")):
        return data.decode("utf-16").encode(), "utf16"
    if head and head.count(b"\0") > len(head) / 4:
        codec = (
            "utf-16-le"
            if head[1::2].count(b"\0") > head[::2].count(b"\0")
            else "utf-16-be"
        )
        return data.decode(codec, errors="replace").encode(), "utf16"
    return data, "single_byte_or_utf8"


class Audit:
    def __init__(self):
        self.secrets, self.references = collect()
        self.counters = Counter(sourceMaps=0)
        self.groups = Counter()
        self.ext = Counter()
        self.findings = set()
        self.exceptions = Counter()
        self.incomplete = set()
        self.partial_streams = []
        self.ignored = []
        self.path = ""
        self.group = ""
        self.start = now()

    def flag(self, reason):
        self.findings.add((self.path, reason))

    def match(self, data, *, text=True):
        if any(v in data for v in self.secrets):
            self.flag("private_reference_value")
        if not text:
            return
        if b"\x1b" in data:
            data = ANSI.sub(b"", data)
        if b'\\"' in data:
            data = data.replace(b'\\"', b'"')
        if b"%" in data and URL_ESCAPE.search(data):
            from urllib.parse import unquote_to_bytes

            data = unquote_to_bytes(data)
        lower = data.lower()
        for marker, rule, pattern in CHECKS:
            if marker not in lower:
                continue
            if rule == "query_secret" and b"?" not in lower and b"&" not in lower:
                continue
            if rule == "uri_password" and b"@" not in lower:
                continue
            if rule == "env_secret" and not any(
                k in lower for k in [b"password", b"token", b"_key", b"secret"]
            ):
                continue
            scopes = [(0, len(data))] if len(data) < 32768 else windows(lower, marker)
            for hit in (
                item for a, b in scopes for item in pattern.finditer(data, a, b)
            ):
                value = hit.group(1) if hit.groups() else hit.group()
                if MASK.fullmatch(value):
                    self.counters["explicitMasks"] += 1
                elif reason := exception_reason(self.path, rule, value, hit, data):
                    self.exceptions[(self.path, rule, reason)] += 1
                else:
                    self.flag(rule)
        if self.group in {"evidence", "documentation"}:
            for value in data.translate(DELIMITERS).split():
                if len(value) != 43:
                    continue
                if (
                    len(set(value)) >= 25
                    and not value.islower()
                    and not value.isupper()
                    and re.search(rb"\d", value)
                ):
                    self.flag("possible_unlabelled_session")
                    break
        if self.group in {"public", "backend_build"} and b"sourcemappingurl=" in lower:
            self.flag("source_map_reference")
        if self.group == "public" and any(
            s in data
            for s in [
                b"firebase-admin",
                b"browserSessions23/",
                b"defenseReceipts/",
                b"sessionKey",
                b"GOOGLE_APPLICATION_CREDENTIALS",
            ]
        ):
            self.flag("backend_marker_in_web")

    def inspect_interrupted_capture(self, data):
        digest = hashlib.sha256(data).hexdigest()
        if len(data) != INTERRUPTED_SIZE or digest != INTERRUPTED_SHA256:
            raise ValueError("interrupted capture changed")
        # GzipFile.read() may raise EOFError before returning the final block.
        # zlib returns all decodable bytes up to the abrupt cut, including any
        # unfinished NDJSON row. Never pad, rewrite or finalize the original.
        stream = zlib.decompressobj(16 + zlib.MAX_WBITS)
        decoded = stream.decompress(data, MAX_MEMBER + 1)
        if (
            not decoded
            or len(decoded) > MAX_MEMBER
            or stream.unconsumed_tail
            or stream.unused_data
            or stream.eof
            or stream.decompress(b"", 1)
        ):
            raise ValueError("unexpected interrupted stream state")
        self.match(decoded)
        self.counters["gzipExpandedBytes"] += len(decoded)
        self.counters["gzipInterruptedPrefixesScanned"] += 1
        self.partial_streams.append(
            {
                "path": self.path,
                "sha256": digest,
                "fileBytes": len(data),
                "expandedBytesScanned": len(decoded),
                "completeLines": decoded.count(b"\n"),
                "partialLastLine": not decoded.endswith(b"\n"),
                "archiveIntegrity": "INCOMPLETE",
                "privacyScope": "All stored binary bytes against private references and all recoverable text against the standard detectors.",
                "privacyStatus": "FAIL"
                if any(path == self.path for path, _ in self.findings)
                else "PASS",
                "limitation": "The interrupted trial has no verified gzip end or checksum. Bytes never written cannot be inspected. This scan does not validate the trial.",
            }
        )

    def inspect(self, data, ext, depth=0):
        if depth > 3:
            raise ValueError("nested archive")
        if ext not in BINARY:
            clean, codec = decode(data)
            self.counters[codec] += 1
            self.match(clean)
            return
        self.match(data, text=False)
        if ext == ".png":
            with Image.open(io.BytesIO(data)) as image:
                # Text chunks, no image decoding or OCR.
                meta = "\n".join(
                    str(v) for v in image.info.values() if isinstance(v, str)
                )
                self.match(meta.encode())
            self.counters["pngMetadata"] += 1
        elif ext == ".pdf":
            pdf = PdfReader(io.BytesIO(data))
            self.match(str(pdf.metadata).encode())
            for page in pdf.pages:
                self.match((page.extract_text() or "").encode())
                self.counters["pdfPages"] += 1
            for name, values in pdf.attachments.items():
                for content in values:
                    self.inspect(content, Path(name).suffix.lower(), depth + 1)
                    self.counters["pdfAttachments"] += 1
        elif ext in {".xlsx", ".zip"}:
            with zipfile.ZipFile(io.BytesIO(data)) as archive:
                for entry in archive.infolist():
                    if entry.is_dir():
                        continue
                    if entry.file_size > MAX_MEMBER:
                        raise ValueError("archive member limit")
                    self.match(entry.filename.encode())
                    self.inspect(
                        archive.read(entry),
                        Path(entry.filename).suffix.lower(),
                        depth + 1,
                    )
                    self.counters["zipMembers"] += 1
        elif ext == ".gz":
            if depth == 0 and self.path == INTERRUPTED_PATH:
                self.inspect_interrupted_capture(data)
                return
            with gzip.GzipFile(fileobj=io.BytesIO(data)) as stream:
                previous = b""
                while chunk := stream.read(CHUNK):
                    self.counters["gzipExpandedBytes"] += len(chunk)
                    self.match(previous + chunk)
                    previous = chunk[-1024:]
                    time.sleep(0.005)
            self.counters["gzipDecoded"] += 1
        else:
            self.counters["binaryBytesOnly"] += 1

    def ignore_policy(self):
        for name in IGNORES:
            self.path = name
            spec = pathspec.GitIgnoreSpec.from_lines(
                (ROOT / name).read_text(encoding="utf-8-sig").splitlines()
            )
            extra = (
                ()
                if name == ".gitignore"
                else (
                    "apps/functions/lib/standalone.js",
                    "artifacts/qa/log.json",
                    "tests/fake.ts",
                    "docs/defense-v2_3/report.md",
                    "tools/check.py",
                )
            )
            missed = [item for item in SAMPLES + extra if not spec.match_file(item)]
            if missed:
                self.flag("ignore_probe_failed")
            self.ignored.append(
                {"file": name, "probes": len(SAMPLES + extra), "missedProbes": missed}
            )
        for path in [
            ".firebaserc",
            ".vercel/project.json",
            "vercel.json",
            "apps/web/vercel.json",
        ]:
            if (ROOT / path).exists():
                self.path = path
                self.flag("active_provider_configuration")

    def scan(self):
        self.self_test()
        self.ignore_policy()
        for file in walk():
            name = file.relative_to(ROOT).as_posix()
            self.path = (
                name
                if SAFE_PATH.fullmatch(name)
                and not any(v in name.encode() for v in self.secrets)
                else "[redacted path]"
            )
            self.group = category(name)
            ext = file.suffix.lower()
            if self.path != name:
                self.flag("inspect_filename")
            self.groups[self.group] += 1
            self.ext[ext or "no_extension"] += 1
            if ext in {".pem", ".key", ".pfx", ".p12", ".har"} or file.name in {
                "accounts.json",
                ".env",
                "service-account.json",
            }:
                self.flag("sensitive_file")
            if ext == ".map":
                self.counters["sourceMaps"] += 1
                if self.group in {"public", "backend_build"}:
                    self.flag("source_map")
            try:
                if not file.resolve().is_relative_to(ROOT) or file.is_symlink():
                    raise ValueError("outside scope")
                data = file.read_bytes()
                self.counters["bytes"] += len(data)
                self.inspect(data, ext)
            except Exception as exc:
                self.incomplete.add((self.path, type(exc).__name__))
            if self.groups[self.group] % 64 == 0:
                time.sleep(0.01)
        if not self.partial_streams and not any(
            path == INTERRUPTED_PATH for path, _ in self.incomplete
        ):
            self.incomplete.add((INTERRUPTED_PATH, "MissingInterruptedCapture"))

    def self_test(self):
        test = Audit.__new__(Audit)
        test.path = "in-memory"
        test.group = "evidence"
        test.counters = Counter()
        test.exceptions = Counter()
        test.secrets = (os.urandom(20).hex().encode(),)
        sample = b"p" * 43
        cases = [
            (test.secrets[0], "private_reference_value"),
            (test.secrets[0].decode().encode("utf-16"), "private_reference_value"),
            (b"Authorization: Bearer " + sample, "bearer"),
            (b"Cookie: fixture=" + sample, "cookie_header"),
            (b"Set-Cookie: ab23_mock_session=" + sample, "application_cookie"),
            (b"ab23_mock_resume=" + sample, "application_cookie"),
            (b"eyJ" + sample + b".eyJ" + sample + b".", "jwt"),
            (b"-----BEGIN " + b"PRIVATE KEY-----\n" + sample, "pem_key"),
            (json.dumps(dict(password=sample.decode())).encode(), "password_literal"),
            (b'{"idToken":' + b'"' + sample + b'"}', "token_literal"),
            (b"/?token=" + sample, "query_secret"),
            (b'{"name":"Cookie","value":' + b'"' + sample + b'"}', "captured_cookie"),
            (b"Z" * 40000 + b" API_KEY=" + sample, "env_secret"),
            (b"typed field name, no credential", None),
        ]
        for data, expected in cases:
            test.findings = set()
            test.inspect(data, ".log")
            if (expected and (test.path, expected) not in test.findings) or (
                not expected and test.findings
            ):
                raise ValueError("detector control failed")
        self.counters["detectorControls"] = len(cases)

    def report(self):
        return {
            "status": "FAIL"
            if self.findings
            else "BLOCKED"
            if self.incomplete
            else "PASS",
            "started": self.start,
            "finished": now(),
            "buildId": json.loads(
                (ROOT / ".local/v23/runtime/build.json").read_text(encoding="utf-8-sig")
            )["buildId"],
            "command": "python tools/v23/privacy.py",
            "tools": {
                "python": sys.version.split()[0],
                **{k: version(k) for k in ["pathspec", "pypdf", "pillow"]},
            },
            "scope": ["root files", *SOURCE, DOCS, EVIDENCE],
            "exclusions": [
                "Self-report, historical evidence outside V2.3, packages installed under node_modules and local caches.",
                "Private workspace folders provide in-memory references only. No private backup data is published.",
                "Images are checked for exact credential bytes and PNG text metadata. No pixel OCR or visual certification.",
                "Ignore file probes use gitignore-style pathspec matching locally. No packaging or deployment service was run.",
                "Single-byte/UTF-8 and UTF-16 logs, binary credential matches, PDF text, ZIP members, and gzip text. No exhaustive arbitrary encoding detection.",
            ],
            "files": sum(self.groups.values()),
            "byScope": dict(sorted(self.groups.items())),
            "byExtension": dict(sorted(self.ext.items())),
            "referenceSources": dict(sorted(self.references.items())),
            "distinctReferenceValues": len(self.secrets),
            "knownPrivateMatchFiles": sum(
                1 for _, reason in self.findings if reason == "private_reference_value"
            ),
            "counts": dict(sorted(self.counters.items())),
            "ignoreChecks": self.ignored,
            "interruptedCaptures": self.partial_streams,
            "fixtureExceptions": [
                {"path": path, "rule": rule, "reason": reason, "occurrences": count}
                for (path, rule, reason), count in sorted(self.exceptions.items())
            ],
            "incomplete": [
                {"path": path, "error": err} for path, err in sorted(self.incomplete)
            ],
            "offendingFiles": sorted({path for path, _ in self.findings}),
            "findings": [
                {"path": path, "rule": rule} for path, rule in sorted(self.findings)
            ],
        }


def main():
    try:
        with (
            contextlib.redirect_stderr(io.StringIO()),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            audit = Audit()
            audit.scan()
            result = audit.report()
    except Exception as exc:
        result = {
            "status": "BLOCKED",
            "error": type(exc).__name__,
            "offendingFiles": [],
            "findings": [],
        }
    target = ROOT / OUTPUT
    target.write_text(
        json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(
        "PRIVACY_CHECK",
        result["status"],
        "files",
        result.get("files", 0),
        "findings",
        len(result["findings"]),
    )
    return 0 if result["status"] == "PASS" else 1


if __name__ == "__main__":
    raise SystemExit(main())
