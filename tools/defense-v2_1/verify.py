"""Audit the local V2.1 proof. Run from the canonical project root, never from the lab."""

import csv
import hashlib
import json
import re
import sys
import urllib.parse
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path

OUT = Path("artifacts/qa/defense-v2_1")
DOC = Path("docs/defense-v2_1")
QA = DOC / "qa"
tz = timezone(timedelta(hours=7))


def at(t):
    return datetime.fromtimestamp(t, tz).isoformat(timespec="milliseconds")


def read(p, default=None):
    p = Path(p)
    if not p.exists():
        return default
    return json.loads(p.read_text(encoding="utf-8-sig"))


def dump(path, data):
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf8")


def sha(p):
    with Path(p).open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def rows(p):
    with p.open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def table(p, rr):
    with p.open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rr[0]))
        w.writeheader()
        w.writerows(rr)


def files(d):
    return sorted(p for p in d.rglob("*") if p.is_file())


def facts(p):
    p = Path(p)
    return dict(path=p.as_posix(), bytes=p.stat().st_size, sha256=sha(p), time=at(p.stat().st_mtime))


def validate_source():
    clean = read(OUT / "C09/mirrorF/bundle.json")
    target = read(OUT / "C09/buildF/bundle.json")
    assert clean["id"] == target["id"] and not clean["missing"] and not target["missing"]
    lab = Path(".local/defense-play21")
    build = read(OUT / "C09/buildF/build.json")
    assert build == read(OUT / "C09/mirrorF/build.json")
    assert (
        hashlib.sha256(json.dumps(list(build.items()), separators=(",", ":")).encode()).hexdigest()
        == target["id"]
    )
    for key, h in build.items():
        assert sha(lab / key) == h, key
    s = read(OUT / "C09/buildF/source.json")
    originals = read(OUT / "C09/clean/source.json")
    diff = []
    keys = {}
    for k, h in s["hashes"].items():
        if not k.startswith(("apps/", "packages/", "content/")):
            continue
        assert sha(k) == h, k
        keys[k] = h
        assert sha(lab / k) == s["tweaks"].get(k, h), k
        if originals["hashes"].get(k) != h:
            diff.append(k)
    baseline_b = read(OUT / "C09/finalbuild/source.json")
    baseline_c = read(OUT / "C09/buildC/source.json")
    assert sorted(k for k in keys if baseline_b["hashes"].get(k) != baseline_c["hashes"].get(k)) == [
        "apps/web/src/defense.css"
    ]
    baseline_d = read(OUT / "C09/buildD/source.json")
    assert sorted(k for k in keys if baseline_c["hashes"].get(k) != baseline_d["hashes"].get(k)) == [
        "apps/web/src/defense.css",
        "packages/game-engine/src/defense/combat.ts",
        "packages/game-engine/src/defense/health.ts",
    ]
    baseline_e = read(OUT / "C09/buildE/source.json")
    assert sorted(k for k, h in keys.items() if baseline_e["hashes"].get(k) != h) == [
        "apps/web/src/defense.css"
    ]
    assert sorted(k for k in keys if baseline_d["hashes"].get(k) != baseline_e["hashes"].get(k)) == [
        "apps/web/src/Defense.tsx",
        "apps/web/src/defense.css",
        "packages/game-engine/src/defense/health.ts",
    ]
    assert sorted(diff) == [
        "apps/web/src/Defense.tsx",
        "apps/web/src/defense.css",
        "packages/game-engine/src/defense/combat.ts",
        "packages/game-engine/src/defense/health.ts",
    ], diff
    assert sha("pnpm-lock.yaml") == s["hashes"]["pnpm-lock.yaml"]
    for folder in ("apps/functions/src", "apps/web/src", "apps/web/public", "packages", "content"):
        for p in files(Path(folder)):
            if not set(p.parts) & {"node_modules", "dist", "lib", ".local"}:
                assert p.as_posix() in keys, p
    origin = read(OUT / "C09/healthF/origin.json")
    assert [c["port"] for c in origin["checks"]] == [7973, 7974]
    assert all(c["health"]["data"]["ready"] and c["art"] == "mini-2.3" for c in origin["checks"])
    assert origin["services"]["hub"]["port"] == 11401
    web = {k: h for k, h in build.items() if k.startswith("apps/web/dist/")}
    assert len(web) == len(build) - 1 and origin["served"] == web
    clean_origin = read(OUT / "C09/cleanOriginF/origin.json")
    assert clean_origin["served"] == web
    assert (
        clean_origin["checks"][1]["port"] == 7975
        and clean_origin["checks"][1]["html"] == origin["checks"][1]["html"]
    )
    assert read(OUT / "C09/chainF/browser.json")["baseURL"] == "http://127.0.0.1:7975"
    assert all(
        origin["services"][k]["port"] == p
        for k, p in [
            ("hub", 11401),
            ("functions", 11402),
            ("auth", 11498),
            ("firestore", 11488),
            ("database", 11400),
            ("storage", 11499),
        ]
    )
    return {
        "served": len(web),
        "build": target["id"],
        "files": len(build),
        "diff": diff,
        "source": len(keys),
        "sha256": hashlib.sha256(json.dumps(keys, sort_keys=True).encode()).hexdigest(),
        "portChanges": [k for k in s["tweaks"] if k in keys],
    }


def historical():
    index = read("artifacts/qa/defense-v2/P09/package/files.json")
    failed = []
    for file, item in index.items():
        p = Path(file)
        if not p.exists() or p.stat().st_size != item["bytes"] or sha(p) != item["sha256"]:
            failed.append(file)
    docs = read(OUT / "C00/source/source.json")["hashes"]
    old = {k: h for k, h in docs.items() if k.startswith("docs/defense-v2/")}
    for file, h in old.items():
        if not Path(file).exists() or sha(file) != h:
            failed.append(file)
    return dict(files=len(index), priorDocs=len(old), changed=failed)


def backfill(d):
    # Older collection steps only emitted an inventory. Keep the distinction between
    # an original process exit code and a later, independently checked file digest.
    p = d / "run.json"
    if p.exists():
        return
    source = read(d / "source.json", read(d / "install-source.json", {}))
    if d.name == "runtime":
        cmd = "node tools/defense/fingerprint.mjs .local/defense-rc " + d.as_posix()
    elif d.name == "install":
        cmd = "pnpm.cmd install --frozen-lockfile / pnpm.cmd setup:local / pnpm.cmd dev"
    else:
        cmd = "source inventory"
        if source.get("op") and source.get("dest"):
            name = Path(source["dest"]).name.removeprefix("defense-")
            script = "lab" if name in ["before21", "rc"] else "combat-lab"
            cmd = f"node tools/defense/{script}.mjs {source['op']} {name}"
        if d.name.startswith("api-review-records-"):
            cmd = "technical inspection notes"
        if d.name == "room-retest-telemetry":
            cmd = "node collector.cjs (logging only)"
    times = [f.stat().st_mtime for f in files(d)]
    dump(
        p,
        dict(
            id=d.name,
            phase=d.parent.name,
            artifactStart=at(min(times)),
            artifactEnd=at(max(times)),
            command=cmd,
            source=source.get("sum"),
            exitCode=None,
            status="INVENTORY",
            note="Ghi bổ sung theo tệp gốc. Không suy diễn mã thoát lệnh hay thời gian bắt đầu tiến trình.",
        ),
    )


def case(d):
    n = d.name
    for substr, caseid in [
        ("support", "T08"),
        ("air", "T07"),
        ("preimpact", "T09"),
        ("phone", "T01" if d.parent.name != "C05" else "T07"),
        ("ground", "T03"),
        ("forest", "T03"),
        ("roster", "T05"),
        ("controls", "J15"),
        ("resilience", "T09"),
        ("room-load", "J12"),
        ("room-ui", "T12"),
        ("room-legacy", "T14"),
        ("room-", "J09"),
        ("chain", "T10"),
        ("retry", "T11"),
        ("slice", "J02"),
        ("cms", "T13"),
        ("api-", "J14"),
        ("life", "J11"),
    ]:
        if substr in n:
            return caseid
    return ["T01", "T02", "T04", "T03", "T05", "T07", "T09", "J14", "T15", "T16"][int(d.parent.name[1:])]


def reviews():
    found = {}
    notes = []
    for p in sorted(OUT.glob("C??/*/reviews.json")):
        rr = read(p)
        if isinstance(rr, dict) and p.parent.name.startswith("api-visual-"):
            notes.extend((p.parent.parent / k).as_posix() for k in rr)
            continue
        assert isinstance(rr, list), p
        for r in rr:
            k = r.get("path") or r["file"]
            k = k.replace("\\", "/")
            if not k.startswith(OUT.as_posix() + "/"):
                if k.startswith("C0"):
                    k = (OUT / k).as_posix()
                else:
                    k = (p.parent / k).as_posix()
            assert k.startswith(OUT.as_posix() + "/") and ".." not in Path(k).parts and Path(k).is_file(), (
                p,
                k,
            )
            assert r.get("comment") or r.get("note"), (p, k)
            assert r.get("sha256") == sha(k), (p, k)
            found[k] = r
    assert set(notes) <= set(found), "API review note has no signed-off entry"
    return found


def strings(v):
    if v is None:
        return ""
    if isinstance(v, (str, int, float)):
        return str(v)
    return json.dumps(v, ensure_ascii=False, separators=(",", ":"))


def metadata(d, run):
    name = d.name
    tag = d.parent.name + "/" + name
    film = read(d / "film.json", {})
    src = Path(film.get("source") or film["clips"][0]["source"]).parent.parent if film else d
    browser = read(src / "browser.json") or read(src / "controls.json") or read(src / "resilience.json") or {}
    if not isinstance(browser, dict):
        browser = {}
    art = read(src / "results.json", {})
    if not isinstance(art, dict):
        art = {}
    if (src / "asset-results.json").exists():
        sheets = read(src / "asset-results.json")
        if isinstance(sheets, dict) and "sheets" in sheets:
            art = {
                **sheets,
                "appBuild": sheets["build"],
                "media": [dict(x, path=x["file"]) for x in sheets["sheets"]],
            }
    if (src / "derived.json").exists():
        parts = read(src / "derived.json")
        if isinstance(parts, list) and parts and "source" in parts[0]:
            art = {
                "media": [
                    dict(
                        x,
                        path=x["file"],
                        appBuild=read(OUT / x["source"] / "results.json", {}).get("appBuild"),
                    )
                    for x in parts
                ]
            }
    if not art and (src / "life.json").exists():
        life = read(src / "life.json")
        art = {
            "appBuild": life["build"],
            "engine": "chromium",
            "version": life["browser"],
            "fixture": life.get("fixture"),
            "media": [dict(x, path=x["file"]) for x in life["shots"]],
        }
    if not art and (src / "campaign-performance.json").exists():
        perf = read(src / "campaign-performance.json")
        art = {
            "appBuild": perf["build"],
            "engine": "chromium",
            "version": perf["browser"],
            "fixture": "III.5 / thực chiến và phát lại",
            "media": [
                dict(x, path=x["file"], quality="low", event="III.5 " + Path(x["file"]).stem)
                for x in perf.get("shots", [])
                if "file" in x
            ],
            "route": "/defense/play/:id",
        }
    details = {x["path"]: x for x in art.get("media", []) if isinstance(x, dict) and "path" in x}
    for x in browser.get("captures", []) + browser.get("exact", []):
        if isinstance(x, dict) and "path" in x:
            details[x["path"]] = x
    for k in ["stills", "clips", "strips"]:
        for x in film.get(k, []):
            if x.get("source") and k == "clips":
                source = Path(x["source"]).parent.parent
                filmbr = read(source / "browser.json", {})
                x = {
                    **x,
                    "viewport": filmbr.get("viewport"),
                    "dpr": filmbr.get("dpr"),
                    "journey": filmbr.get("journey"),
                }
            if x.get("label") and not x.get("event"):
                x["event"] = next(
                    (s.get("event") for s in film.get("strips", []) if Path(s["path"]).stem == x["label"]),
                    None,
                )
            details[str(Path(x["path"]).relative_to(d)).replace("\\", "/")] = x
    if tag == "C04/views":
        browser = read(OUT / "C04/roster/browser.json")
    if tag == "C08/art-perf1" or tag.startswith("C08/art-perf"):
        perf = read(src / "campaign-performance.json", {})
        for t in [*perf.get("observer", []), perf.get("recorded", {})]:
            if isinstance(t, dict) and isinstance(t.get("clip"), str):
                details["videos/" + Path(t["clip"]).name] = dict(
                    t, viewport=t.get("viewport") or [t.get("w"), t.get("h")], event="III.5"
                )
    if tag == "C00/runtime":
        browser = {}
    b = run.get("build", run.get("files", {}))
    if isinstance(b, dict):
        b = b.get("apps/web/dist/index.html", b.get("apps\\web\\dist\\index.html"))
    digest = art.get("appBuild") or b or art.get("script")
    label = "2.1"
    if not digest:
        if tag.startswith("C00/"):
            label = "2.0"
            digest = read(OUT / "C00/build/bundle.json", {}).get("id")
        elif tag == "C05/art-occlusion1":
            digest = read(OUT / "C09/finalbuild/bundle.json")["id"]
            browser = dict(
                browser="chromium " + str(art.get("version")),
                viewport=art["viewport"],
                dpr=art["dpr"],
                journey="III.5, phát lại bản B",
            )
            for sec in art["seconds"]:
                details[f"screenshots/b-{sec}.png"] = dict(
                    quality="low", route="/defense", event=f"PTS {sec}s"
                )
        elif tag in ("C04/views", "C04/highlights"):
            digest = read(OUT / "C09/clean/bundle.json")["id"]
        elif src.name in ["forest1", "phone1", "phone2", "phone3", "airtrial"]:
            digest = read(OUT / "C03/groundbuild/bundle.json")["id"]
        elif src.name in ["retry", "roster", "slice", "slice2", "forest2", "phone4", "mobile"]:
            digest = read(OUT / "C09/clean/bundle.json")["id"]
        elif src.name in ("chainC", "guestC", "preimpact", "early2", "mobileC", "controlsC", "playC"):
            digest = read(OUT / "C09/buildC/bundle.json")["id"]
        elif src.name in (
            "chainF",
            "mobileF",
            "firefoxF",
            "webkitF",
            "webkitF2",
            "lateF",
            "lateF2",
            "mobileF2",
            "controlsF",
            "guestF",
        ):
            digest = read(OUT / "C09/mirrorF/bundle.json")["id"]
        elif src.name in (
            "chainE",
            "mobileE",
            "lateE",
            "firefoxE",
            "webkitE",
            "mobileE2",
            "chainE2",
            "lateE2",
            "controlsE",
        ):
            digest = read(OUT / "C09/buildE/bundle.json")["id"]
        elif src.name in ("chainD", "guestD", "mobileD", "playD"):
            digest = read(OUT / "C09/buildD/bundle.json")["id"]
        elif browser:
            digest = read(OUT / "C09/finalbuild/bundle.json")["id"]
    return browser, art, details, digest, label


class Decoder:
    def __init__(self):
        import cv2 as cv

        self.cv = cv
        cv.setNumThreads(1)
        self.cache = read(Path(".local/defense21-decoded.json"), {})

    def test(self, f, item, review):
        cv = self.cv
        t = review.get("seconds") or []
        key = item["sha256"] + str(t)
        if key in self.cache:
            return self.cache[key]
        if f.suffix.lower() in (".webm", ".mp4"):
            v = cv.VideoCapture(str(f), cv.CAP_FFMPEG, [cv.CAP_PROP_N_THREADS, 1])
            if not v.isOpened():
                return None
            fps = v.get(5)
            if fps <= 0:
                return None
            out = {"duration": v.get(7) / fps, "dprSize": [int(v.get(3)), int(v.get(4))], "seconds": []}
            # A browser killed while recording can leave a playable prefix without a duration.
            # Decode each requested frame in sequence, mark it diagnostic and never accept this clip.
            if out["duration"] <= 0:
                targets = {round(n * fps): n for n in [0, *t]}
                count = 0
                while v.grab():
                    if count in targets and v.retrieve()[0]:
                        out["seconds"].append(targets[count])
                    count += 1
                v.release()
                if len(out["seconds"]) != len(targets):
                    return None
                out.update(duration=count / fps, partial=True, frames=count)
                self.cache[key] = out
                return out
            for n in list(dict.fromkeys([0, *t])):
                i = round(n * fps)
                if i < 0 or n > out["duration"] + 0.04:
                    return None
                if i:
                    v.set(1, min(i, max(0, int(v.get(7)) - 1)))
                ok, b = v.read()
                if not ok:
                    return None
                out["seconds"].append(n)
            v.release()
        else:
            pic = cv.imread(str(f), cv.IMREAD_UNCHANGED)
            if pic is None:
                return None
            out = {"dprSize": [pic.shape[1], pic.shape[0]]}
        self.cache[key] = out
        return out

    def save(self):
        dump(Path(".local/defense21-decoded.json"), self.cache)


def scan(f):
    if f.suffix.lower() not in [".log", ".txt", ".ndjson", ".csv", ".json", ".md"]:
        return []
    if "coverage" in f.parts or f.name.endswith("-frames.json"):
        return []
    # Search only for real credential or private key shapes. Do not print the values.
    raw = f.read_bytes()
    s = raw.decode("utf16" if raw[:2] in [b"\xff\xfe", b"\xfe\xff"] else "utf-8-sig", errors="ignore")
    return [
        kind
        for kind, pattern in [
            ("jwt", r"eyJ[\w\-]{8,}\.[\w\-]{12,}\.[\w\-]{0,}"),
            ("private", r"-----BEGIN .*PRIVATE KEY-----"),
            (
                "secret",
                r'"(?:password|refreshToken|idToken|accessToken|verifier|phrase|salt)"\s*:\s*"[^"]{7,}"',
            ),
            ("bearer", r"Bearer\s+[\w\-\.]{40,}"),
            ("grade", r'"(?:correctIndex|correctOption|answerKey)"\s*:\s*["0-9]'),
        ]
        if re.search(pattern, s)
    ]


def index():
    rmap = reviews()
    decode = Decoder()
    total, media, invalid, risks, indexes = [], [], [], [], []
    for d in sorted(OUT.glob("C[0-9][0-9]/*")):
        if not d.is_dir():
            continue
        if "--draft" in sys.argv and (
            not (d / "run.json").exists()
            or d.relative_to(OUT).as_posix()
            in {"C09/chainE", "C09/chainF", "C03/lateF", "C05/mobileF", "C08/art-perf6", "C08/art-perf7"}
        ):
            continue
        backfill(d)
        run = read(d / "run.json")
        if not isinstance(run, dict):
            raise ValueError(str(d))
        br, art, meta, bid, label = metadata(d, run)
        # Preserve earlier collection manifests from the API and room suites in place.
        earlier = (d / "evidence-index.json").exists() and read(d / "evidence-index.json").get(
            "generator"
        ) != "V21-global"
        inventory, checksum = (
            ("verification-index.json", "verification-SHA256SUMS.txt")
            if earlier
            else ("evidence-index.json", "SHA256SUMS.txt")
        )
        items = []
        for f in files(d):
            if f.parent == d and f.name in [checksum, inventory]:
                continue
            row = facts(f)
            for k in scan(f):
                risks.append([row["path"], k])
            name = f.relative_to(d).as_posix()
            item = {**row, "name": name}
            if f.suffix.lower() in [".png", ".webm", ".jpg", ".jpeg", ".webp", ".mp4"]:
                key = row["path"]
                rr = rmap.get(key, {})
                result = decode.test(f, row, rr)
                preview = bool(rr)
                is_video = f.suffix.lower() in (".webm", ".mp4")
                if not result:
                    invalid.append(key)
                    result = {}
                if preview and not (result and (not is_video or rr.get("seconds"))):
                    decode.save()
                    raise ValueError("Review frame not readable at requested time " + key)
                accepted = bool(
                    rr
                    and not result.get("partial")
                    and run.get("status") != "FAIL"
                    and d.name not in ("art-occlusion1", "art-perf3")
                    and not re.match(r"^(?:FAIL|REJECTED)", rr.get("comment", "").strip(), re.I)
                    and run.get("exitCode", 0) == 0
                    and (rr.get("state", "ACCEPTED") == "ACCEPTED" or rr.get("review") == "ACCEPTED")
                    and rr.get("scope") != "diagnostic"
                    and rr.get("review") != "REJECTED"
                    and rr.get("status") != "REJECTED"
                )
                stage = (
                    "ACCEPTED" if accepted else "REVIEWED" if preview else "DECODED" if result else "CAPTURED"
                )
                m = meta.get(name, {})
                engine = (
                    m.get("browser")
                    or br.get("browser")
                    or " ".join(str(art.get(k, "")) for k in ["engine", "version"]).strip()
                    or run.get("browser", run.get("engine", run.get("suite")))
                )
                clip = m.get("event", m.get("events", m.get("ref", m.get("impacts"))))
                if isinstance(clip, list):
                    clip = [c.get("id", c) if isinstance(c, dict) else c for c in clip]
                if isinstance(clip, dict):
                    clip = clip.get("id")
                ref = re.search(r"c([1-3])-(?:loss-)?w([1-5])", name + " " + str(m.get("tag", "")))
                match = "C" + ref[1] + "." + ref[2] if ref else ""
                info = dict(
                    id="V-" + hashlib.sha256(key.encode()).hexdigest()[:14],
                    phase=d.parent.name,
                    run=d.name,
                    case=rr.get("case") or rr.get("test") or m.get("case") or case(d),
                    version=label,
                    campaignWave=match
                    or (
                        str(m["campaign"] + 1) + "." + str(m["wave"] + 1)
                        if isinstance(m.get("campaign"), int) and isinstance(m.get("wave"), int)
                        else ""
                    ),
                    build=rr.get("build") or m.get("appBuild") or bid or "N/A",
                    fixture=rr.get("fixture")
                    or m.get("journey")
                    or m.get("fixture")
                    or art.get("fixture")
                    or run.get("fixture")
                    or br.get("journey")
                    or run.get("suite")
                    or d.name,
                    browser=rr.get("browser") or engine or "N/A",
                    viewport=rr.get("viewport")
                    or m.get("viewport")
                    or br.get("viewport")
                    or run.get("viewport")
                    or "x".join(map(str, result.get("dprSize", []))) + " px",
                    dpr=rr.get("dpr") or m.get("dpr") or br.get("dpr") or run.get("dpr") or "N/A",
                    mode=rr.get("mode")
                    or rr.get("graphics")
                    or m.get("quality")
                    or run.get("quality")
                    or ("mặc định" if br else "N/A"),
                    route=rr.get("route")
                    or m.get("route")
                    or (m.get("tag") if str(m.get("tag")).startswith("/") else "")
                    or art.get("route")
                    or run.get("base")
                    or ("/defense" if br else "N/A"),
                    at=m.get("at") if isinstance(m.get("at"), str) else row["time"],
                    event=rr.get("event")
                    or rr.get("events")
                    or clip
                    or m.get("tag")
                    or m.get("tick")
                    or m.get("state")
                    or m.get("act")
                    or "N/A",
                    seconds=rr.get("seconds") or [],
                    duration=result.get("duration", ""),
                    decoded=bool(result),
                    reviewer=rr.get("reviewer", ""),
                    scope=rr.get("scope", ""),
                    observedAt=rr.get("observedAt") or rr.get("at") or "",
                    note=rr.get("comment", rr.get("note", "")),
                    status=stage,
                    runVerdict=run.get("status")
                    or (
                        "PASS"
                        if run.get("exitCode") == 0
                        else "FAIL"
                        if run.get("exitCode") is not None
                        else "N/A"
                    ),
                    path=key,
                    sha256=row["sha256"],
                    bytes=row["bytes"],
                )
                media.append({k: strings(v) for k, v in info.items()})
                item.update(visual=info["id"], status=stage, decoder=result)
            items.append(item)
        total.extend(items)
        (d / checksum).write_text("".join(f"{i['sha256']}  {i['name']}\n" for i in items), encoding="utf8")
        dump(
            d / inventory,
            dict(
                generator="V21-global",
                suite=run.get("suite"),
                id=d.name,
                status=run.get("status"),
                phase=d.parent.name,
                run=d.name,
                case=case(d),
                count=len(items),
                bytes=sum(r["bytes"] for r in items),
                items=items,
                files=[dict(path=r["name"], sha256=r["sha256"], bytes=r["bytes"]) for r in items],
            ),
        )
        indexes.append(
            dict(
                run=d.relative_to(OUT).as_posix(),
                inventory=inventory,
                checksum=checksum,
                index=sha(d / inventory),
                checksums=sha(d / checksum),
            )
        )
        decode.save()
        if len(indexes) % 20 == 0:
            print("Indexed", len(indexes), d.as_posix(), flush=True)
    if "--draft" not in sys.argv:
        assert set(rmap).issubset({x["path"] for x in media}), set(rmap) - {x["path"] for x in media}
    assert len({m["id"] for m in media}) == len(media)
    table(QA / "VISUAL_EVIDENCE_REGISTER.csv", media)
    stats = dict(
        runs=len(indexes),
        items=len(total),
        bytes=sum(x["bytes"] for x in total),
        media=len(media),
        stages=Counter(m["status"] for m in media),
        videos=sum(m["path"].endswith((".webm", ".mp4")) for m in media),
        invalid=invalid,
        incomplete=[x["path"] for x in total if x.get("decoder", {}).get("partial")],
        risks=risks,
    )
    loose = [facts(f) for f in OUT.glob("C??/*") if f.is_file()]
    for v in loose:
        for k in scan(Path(v["path"])):
            risks.append([v["path"], k])
    stats["looseFiles"] = len(loose)
    dump(
        OUT / "evidence-index.json",
        dict(
            stats=stats, groups=indexes, attachments=loose, register=sha(QA / "VISUAL_EVIDENCE_REGISTER.csv")
        ),
    )
    print(json.dumps(stats, ensure_ascii=False)[:1800], flush=True)
    assert not risks


def links():
    seen = 0
    for f in DOC.rglob("*.md"):
        for url in re.findall(r"\]\(([^)]+)\)", f.read_text("utf-8-sig")):
            if "://" in url or url.startswith("#"):
                continue
            p = (f.parent / urllib.parse.unquote(url.split("#")[0])).resolve()
            assert p.is_relative_to(Path.cwd()) and p.exists(), (f, url)
            seen += 1
    return seen


def verify():
    manifest = read(OUT / "evidence-index.json")
    assert manifest["register"] == sha(QA / "VISUAL_EVIDENCE_REGISTER.csv")
    count = 0
    length = 0
    assert {d.relative_to(OUT).as_posix() for d in OUT.glob("C??/*") if d.is_dir()} == {
        r["run"] for r in manifest["groups"]
    }
    visuals = {}
    for v in manifest["attachments"]:
        assert facts(v["path"]) == v
    for g in manifest["groups"]:
        d = OUT / g["run"]
        inventory, checksum = g["inventory"], g["checksum"]
        assert g["index"] == sha(d / inventory) and g["checksums"] == sha(d / checksum), d
        data = read(d / inventory)
        assert data["count"] == len(data["items"])
        names = {v["name"] for v in data["items"]}
        assert names == {p.relative_to(d).as_posix() for p in files(d)} - {checksum, inventory}, d
        assert (d / checksum).read_text("utf8") == "".join(
            i["sha256"] + "  " + i["name"] + "\n" for i in data["items"]
        )
        for v in data["items"]:
            f = d / v["name"]
            assert f.as_posix() == v["path"] and f.stat().st_size == v["bytes"] and sha(f) == v["sha256"], f
            assert at(f.stat().st_mtime) == v["time"], f
            if "visual" in v:
                visuals[v["path"]] = v
            count += 1
            length += v["bytes"]
    assert count == manifest["stats"]["items"] and length == manifest["stats"]["bytes"]
    reg = rows(QA / "VISUAL_EVIDENCE_REGISTER.csv")
    assert len(reg) == manifest["stats"]["media"]
    review = reviews()
    for rr in reg:
        m = visuals[rr["path"]]
        assert m["visual"] == rr["id"] and m["sha256"] == rr["sha256"]
        assert m["bytes"] == int(rr["bytes"]) and m["status"] == rr["status"]
        assert Path(rr["path"]).relative_to(OUT).parts[:2] == (rr["phase"], rr["run"])
        if rr["status"] in ["ACCEPTED", "REVIEWED"]:
            assert (
                rr["path"] in review
                and rr["decoded"] == "True"
                and rr["sha256"] == review[rr["path"]]["sha256"]
            )
    req = rows(QA / "REQUIREMENTS_TRACEABILITY_MATRIX.csv")
    expect = {f"{t}{i:02}" for t, n in [("J", 15), ("T", 16)] for i in range(1, n + 1)}
    assert len(req) == len(expect) and {r["id"] for r in req} == expect
    verdict = Counter(x["status"] for x in req)
    assert set(verdict) <= set(["PASS", "FAIL", "BLOCKED", "NOT_RUN", "N/A"])
    for r in req:
        if r["status"] == "PASS":
            for p in r["evidence"].split("|"):
                assert Path(p).is_file(), p
    op = read(QA / "OPERATION_INVENTORY.json")
    assert op["status"] == "PASS" and op["stats"]["complete"] == op["stats"]["expanded"] and not op["missing"]
    assert len(rows(QA / "API_TEST_MATRIX.csv")) == op["stats"]["aliases"]
    for run in ["unit2", "unit5", "unit6"]:
        assert not read(OUT / ("C07/" + run + "/package-coverage.json"))["failures"]
    latest = read(OUT / "C09/launchF/origin.json")
    assert latest["served"] == read(OUT / "C09/healthF/origin.json")["served"]
    assert all(x["health"]["data"]["ready"] and x["art"] == "mini-2.3" for x in latest["checks"])
    reports = [DOC / "reports" / f"C{i:02}_ACCEPTANCE_VI.md" for i in range(10)]
    required = (Path("MASTER_PROMPT_HANH_TRINH_THONG_NHAT_V2_1_COMBAT_EN.md")).read_text("utf-8-sig")
    titles = re.findall(r"^\| (\d+\..+?) \| ", required.split("### 10.2")[1], re.M)
    assert len(titles) == 15
    for r in reports:
        s = r.read_text("utf-8-sig")
        assert all("## " + t in s for t in titles), (r, [t for t in titles if "## " + t not in s])
    for r in [
        "FINAL_SYSTEM_ACCEPTANCE_REPORT_VI.md",
        "COMBAT_VISUAL_REVIEW_VI.md",
        "BALANCE_TIMING_AND_PERFORMANCE_VI.md",
        "FINAL_QA_AND_EVIDENCE_INDEX_VI.md",
    ]:
        assert (DOC / "reports" / r).is_file()
    must = read(QA / "MANDATORY_MEDIA.json")
    register = {r["path"]: r for r in reg}
    assert len(must) == len(set(must)) > 20
    unresolved = [p for p in must if register.get(p, {}).get("status") != "ACCEPTED"]
    for name in must:
        if name in unresolved:
            continue
        row = register[name]
        assert row["reviewer"] and row["note"] and row["build"] not in ["N/A", ""], name
        if name.endswith((".webm", ".mp4")):
            ts = json.loads(row["seconds"])
            assert ts and min(ts) >= 0 and max(ts) <= float(row["duration"]) + 0.04, name
    if "PASS" in (QA / "FINAL_ACCEPTANCE_CHECKLIST.md").read_text("utf8").splitlines()[0]:
        assert not unresolved and verdict["PASS"] + verdict["N/A"] == len(req)
    assert len({m["id"] for m in reg}) == len(reg)
    assert set(register) == set(visuals)
    assert not (set(must) & set(manifest["stats"]["incomplete"] + manifest["stats"]["invalid"]))
    assert not manifest["stats"]["risks"]
    return dict(
        items=count,
        bytes=length,
        links=links(),
        cases=verdict,
        requiredMedia=len(must),
        unresolvedMedia=unresolved,
    )


if __name__ == "__main__":
    if "--history" in sys.argv:
        results = historical()
        print(results)
        assert not results["changed"]
    elif "--index" in sys.argv:
        index()
    else:
        info = verify()
        info.update(
            source=validate_source(),
            history=historical(),
            checked=at(datetime.now().timestamp()),
            manifest=sha(OUT / "evidence-index.json"),
        )
        assert not info["history"]["changed"]
        dump(OUT / "verification.json", info)
        print(json.dumps(info, ensure_ascii=False)[:1400])
