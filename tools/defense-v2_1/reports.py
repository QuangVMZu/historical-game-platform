"""Make the local review reproducible from measured runs and explicit review decisions.
Usage: python tools/defense-v2_1/reports.py [--final]"""

import re
import statistics as st
import sys
from collections import Counter
from datetime import datetime
from pathlib import Path

from verify import DOC, OUT, QA, at, dump, read, rows, table

ROOT = DOC / "reports"
A = "../../../artifacts/qa/defense-v2_1/"
today = at(datetime.now().timestamp())
final = "--final" in sys.argv


def data(run, file="run.json"):
    return read(OUT / run / file, {})


def green(run):
    d = data(run)
    return (d.get("exitCode") == 0 or d.get("status") == "PASS") and d.get("status") != "FAIL"


def art(run):
    return green(run) and data(run, "results.json").get("status", "PASS") == "PASS"


def filelink(path, label=None):
    return f"[{label or path}]({A}{path})"


def image(p, t):
    return f"![{t}]({A}{p})"


def md(headers, body):
    return "\n".join(
        ["|" + "|".join(headers) + "|", "|" + "|".join("---" for x in headers) + "|"]
        + ["|" + "|".join(str(c).replace("|", " / ").replace("\n", " ") for c in r) + "|" for r in body]
    )


def write(n, s):
    (ROOT / (n + ".md")).write_text(s.strip() + "\n", encoding="utf8")


def find(pattern):
    return [d.relative_to(OUT).as_posix() for d in sorted(OUT.glob(pattern)) if d.is_dir()]


def latest(pattern):
    rr = find(pattern)
    return rr[-1] if rr else ""


def video(run):
    return next((p.relative_to(OUT).as_posix() for p in (OUT / run / "videos").glob("*.webm")), "")


def eq(run):
    x = data(run + "-check", "comparison.json")
    return green(run) and green(run + "-check") and bool(x.get("events")) and x["issues"] == []


def digest(d):
    return data(d, "bundle.json")["id"]


old = digest("C00/runtime")
first = digest("C09/clean")
build = digest("C09/mirrorF")
snap = data("C09/buildF", "source.json") or data("C09/mirrorF", "source.json")


def speed(n):
    return f"{n:.2f}".replace(".", ",")


def pc(n, d):
    return f"{n}/{d} ({speed(100 * n / d)}%)" if d else "không có mẫu"


def tally(result):
    ct = Counter(result)
    executed = ct["PASS"] + ct["FAIL"]
    app = executed + ct["BLOCKED"] + ct["NOT_RUN"]
    return f"Dự kiến {app + ct['N/A']}, áp dụng {app}, đã chạy {executed}. PASS {ct['PASS']}, FAIL {ct['FAIL']}, BLOCKED {ct['BLOCKED']}, NOT_RUN {ct['NOT_RUN']}, N/A {ct['N/A']}. Tỷ lệ đạt {pc(ct['PASS'], executed)}. Hoàn thành {pc(executed, app)}."


headings = re.findall(
    r"^\| (\d+\..+?) \| ",
    Path("MASTER_PROMPT_HANH_TRINH_THONG_NHAT_V2_1_COMBAT_EN.md").read_text("utf-8-sig").split("### 10.2")[1],
    re.M,
)
assert len(headings) == 15
got = data("C06/retry", "browser.json")
trial = data("C06/retry-check", "comparison.json")
new = data("C09/chainF", "browser.json")
ref = data("C03/forest2", "browser.json")
pbase = data("C00/reference2", "browser.json")
op = read(QA / "OPERATION_INVENTORY.json")
api = op["stats"]
tim = data("C01/timing1", "timing.json")
last_unit = "C07/unit6"
unit = last_unit if green(last_unit) else "C07/unit2"
tests = data(unit, "test.json")
cov = data(unit, "package-coverage.json")
metrics = ["statements", "branches", "functions", "lines"]
coverage = md(
    ["Gói", "Câu lệnh", "Nhánh", "Hàm", "Dòng"],
    [
        [k] + [pc(v[x]["covered"], v[x]["total"]) for x in metrics]
        for k, v in list(cov["totals"].items()) + [("Tổng", cov["global"])]
    ],
)
final_perf = "C08/art-perf6"
perf = data(final_perf, "campaign-performance.json")
samples = perf["profiles"]
loads = find("C08/room-load-*")


def loadok(run):
    m = data(run)
    return (
        green(run)
        and m["matchClock"] == 795000
        and m["http"]["p95"] <= 500
        and m["projection"]["p95"] <= 2000
        and m["restore"]["p95"] <= 5000
        and not m["unexpected5xx"]
        and m["terminal"]["expected"] == m["terminal"]["received"]
        and m["verified"]["members"] == m["players"]
    )


def rv(title, phase):
    return filelink(phase + "/run.json", title)


room = latest("C06/room-ui-chromium-2*")
roomff = latest("C06/room-ui-firefox-*")
roomwk = latest("C06/room-ui-webkit-*")
cms = latest("C07/api-cms-pin-*")
loadfinal = [latest(f"C08/room-load-{n}-*") for n in [10, 25, 50]]
plans = read(OUT / "C08/series/series.json")


def profilecheck(g):
    ss = g["samples"]
    return (
        g["status"] == "PASS"
        and g["median"] >= (28 if g["w"] == 390 else 55)
        and len(ss) >= 10
        and min(sum(t["cache"] == state for t in ss) for state in ["cold", "warm"]) >= 5
        and any(t["full"] for t in ss)
        and st.median(t["fps"] for t in ss) >= (28 if g["w"] == 390 else 55)
        and all(not any(t[k] for k in ("missing", "wrong", "short", "severe", "loss")) for t in ss)
    )


def rtable():
    ts = []
    for run in loads:
        r = data(run)
        if not r.get("http") or not r.get("restore"):
            continue
        ts.append(
            [
                rv(run.split("-")[-1], run),
                r["players"],
                r["http"]["n"],
                *[speed(r["http"][k]) for k in ("p50", "p95", "max")],
                speed(r["projection"]["p95"]),
                speed(r["restore"]["p95"]),
                r["unexpected5xx"],
                str(r["terminal"]["received"]) + "/" + str(r["terminal"]["expected"]),
                r["status"],
            ]
        )
    return md(
        ["Lượt", "Người", "HTTP", "p50", "p95", "Max", "RTDB p95", "Đọc p95", "5xx", "Đã chốt", "Kết quả"], ts
    )


def observer_cost():
    costs = []
    for run in [final_perf]:
        m = data(run, "campaign-performance.json")
        for g in m.get("observer", []):
            if not g.get("samples"):
                continue
            v = g["samples"][0]
            p = next(k for k in m["profiles"] if k["w"] == g["w"])
            b = next(t for t in p["samples"] if t["full"])
            costs.append(
                [
                    filelink(run + "/campaign-performance.json", run),
                    g["w"],
                    speed(p["median"]),
                    p["status"],
                    speed(b["fps"]),
                    speed(v["fps"]),
                    speed(v["fps"] - b["fps"]),
                    v["worst"]["fps"],
                    speed(v["interval"]["max"]),
                    speed(v["drawTime"]["p95"]),
                    v["matched"],
                    len(v["missing"]),
                    g.get("status", "NOT_RUN"),
                ]
            )
    return md(
        [
            "Lượt",
            "Rộng",
            "p50 10 lượt",
            "Không ghi",
            "Đủ đợt",
            "Đủ đợt có ghi",
            "Chênh FPS",
            "Giây thấp",
            "Max ms",
            "Vẽ p95 ms",
            "Đúng",
            "Thiếu",
            "Ghi",
        ],
        costs,
    )


def ptable():
    ts = []
    for p in samples:
        ss = p["samples"]
        full = next(t for t in ss if t["full"])
        ts.append(
            [
                str(p["w"]) + " × " + str(p["h"]),
                p["dpr"],
                str(p["cpu"]) + "×",
                len(ss),
                speed(p["median"]),
                speed(min(t["fps"] for t in ss)),
                speed(min(t["worst"]["fps"] for t in ss)),
                speed(max(t["interval"]["max"] for t in ss)),
                speed(full["fps"]),
                "/".join(speed(full["interval"][k]) for k in ("p50", "p95", "p99", "max")),
                full["draws"],
                full["callbacks"],
                sum(len(t["missing"]) for t in ss),
            ]
        )
    return md(
        [
            "Khung",
            "DPR",
            "CPU",
            "n",
            "FPS trung vị",
            "Lượt thấp",
            "Giây thấp",
            "Khựng ms",
            "Đủ 48 s",
            "Khoảng p50/p95/p99/max",
            "Vẽ",
            "Callback",
            "Hụt",
        ],
        ts,
    )


def encounter():
    series = data("C09/chainF-check", "comparison.json") if eq("C09/chainF") else trial
    run = series["root"].split("/")[-1]
    ww = []
    for w in series["waves"]:
        tag = w["tag"]
        if "loss" in tag:
            continue
        hits = [e for e in series["events"] if e["tag"] == tag and e["pool"] == "unitHp"]
        ww.append(
            [
                tag,
                w["schedule"] / 10,
                speed(w["observedMs"] / 1000),
                speed(w["first"] / 1000),
                speed(w["last"] / 1000),
                w["lastContact"] / 10,
                pc(w["live"], w["schedule"]),
                w["gap"] / 10,
                w["tail"] / 10,
                len(hits),
                hits[0]["resolveTick"] / 10,
                w["received"],
                w["disabled"],
                w["healed"],
                w["leaked"],
                w["hp"],
            ]
        )
    return (
        f"Nguồn {filelink(('C09' if run.startswith('chain') else 'C06') + '/' + run + '-check/comparison.json')}. Đơn vị giây. Cột đầu và cuối là mẫu có đối phương trong trình duyệt. Cột chốt là mốc HIT hoặc LEAKED cuối theo luật. Cột về đếm các lần thực trừ HP đội, không gộp các hiệu ứng giáp.\n\n"
        + md(
            [
                "Đợt",
                "Lịch",
                "Chạy",
                "Đầu",
                "Cuối",
                "Chốt",
                "Có địch",
                "Trống giữa",
                "Đuôi",
                "Về",
                "Lần về đầu",
                "Mất",
                "Ngưng",
                "Hồi",
                "Lọt",
                "Cứ điểm",
            ],
            ww,
        )
    )


portrait_run = "C08/art-perf4"
portrait_data = data(portrait_run, "campaign-performance.json")
portrait_trials = portrait_data["profiles"][0]
portrait_video = portrait_data["observer"][0]
layout_run = "C08/art-perf5"


def portrait_pass():
    return (
        profilecheck(portrait_trials)
        and portrait_trials["median"] >= 28
        and portrait_video["status"] == "PASS"
        and len(portrait_video["samples"]) == 1
        and all(
            not any(t[k] for k in ("missing", "wrong", "short", "severe", "loss", "late"))
            for t in portrait_trials["samples"] + portrait_video["samples"]
        )
        and portrait_data["build"] == data("C09/buildC", "build.json")["apps/web/dist/index.html"]
    )


def portrait_stats():
    ts = portrait_trials["samples"]
    full = next(t for t in ts if t["full"])
    filmed = portrait_video["samples"][0]
    return f"""Khi kiểm lại bố cục dọc trên C, {filelink("C08/art-perf3/campaign-performance.json", "lần đầu")} có khoảng khựng 381,4 ms ở mẫu lạnh và một giây chỉ vẽ 18 hình. Hai sự kiện đuôi 319 và 320 thiếu vị trí trung gian. Giữ FAIL cả lần đó, tách khỏi các mẫu chính. Phim của lượt ghi riêng bị cắt do phiên gián đoạn. Chưa có căn cứ quy lần khựng cho việc gián đoạn xảy ra sau đó.

{filelink(portrait_run + "/campaign-performance.json", "Lần đo riêng trên cùng C")} ở 390×844, DPR 2, CPU chậm 3×, mức thấp dùng 5 mẫu lạnh và 5 ấm. p50 theo thứ hạng gần nhất là {speed(portrait_trials["median"])} hình/s. Trung bình hai phần tử giữa là {speed(st.median(t["fps"] for t in ts))}. Lượt thấp nhất {speed(min(t["fps"] for t in ts))}, giây thấp nhất {speed(min(t["worst"]["fps"] for t in ts))}. Khoảng chờ dài nhất {speed(max(t["interval"]["max"] for t in ts))} ms. Đủ III.5 đạt {speed(full["fps"])} hình/s. Lần bật ghi riêng đạt {speed(filmed["fps"])}, khoảng chờ lớn nhất {speed(filmed["interval"]["max"])} ms. Đối chiếu {sum(t["matched"] for t in ts)} tác động khi không ghi và {filmed["matched"]} khi ghi, không trễ bước hoặc hụt quãng. Chưa tái hiện lần khựng nghiêm trọng trong lượt đo cô lập. [Phân tích từng lượt](../../../artifacts/qa/defense-v2_1/C08/art-analysis4/measurements.json)."""


def portrait_media():
    return [
        portrait_run + "/" + portrait_video["clip"],
        portrait_run + "/screenshots/replay-390x844-419.png",
        "C08/art-perf7/screenshots/replay-320x568-419.png",
    ]


def portrait_review():
    clip, previous, current = portrait_media()
    proof = data("C03/lateF", "browser.json").get("delay", {})
    alert = proof.get("alert", {})
    wait_ms = proof.get("released", 0) - proof.get("at", 0)
    return "\n\n".join(
        [
            filelink(clip, "Phát lại III.5 ở 390×844, bản C"),
            show(previous, "Bước 419, 390×844, bản C"),
            "Kiểm mở rộng phát hiện ở 320×568 vẫn còn ba nhãn nằm dưới nút. Ảnh cùng bước từ C và D ở dưới. Lần kiểm sau dùng [dữ liệu trình duyệt](../../../artifacts/qa/defense-v2_1/C08/art-perf5/campaign-performance.json).",
            show(portrait_run + "/screenshots/replay-320x568-419.png", "C, 320×568, nhãn bị che"),
            show(current, "E, 320×568, sau điều chỉnh"),
            "Kiểm riêng các số HP ở bước 320. Sau khi dành chỗ cho nhãn tổ dừng, bản D còn các số dồn ở rìa trên. Bản E dò vị trí trống gần nhất. Ảnh tại bước 320 trên cùng bản ghi minh họa sự khác biệt.",
            show("C08/art-perf5/screenshots/replay-320x568-320.png", "Trước, ba số sát phía trên"),
            show("C08/art-perf7/screenshots/replay-320x568-320.png", "Sau, số giáp và HP tách dòng"),
            show("C08/art-perf7/screenshots/replay-844x390-419.png", "Xoay ngang, E"),
            "## Phản hồi chậm tại thời điểm chốt",
            f"Đợi {wait_ms} ms từ khi nhận kết quả thật đến khi trả phản hồi đầu cho trình duyệt. Máy khách mở nút sau 8 giây, yêu cầu gửi lại có cùng khóa → {proof.get('sameKey', 'chờ')}. Đối chiếu độ tương phản vùng lỗi theo giá trị CSS tính được là {speed(alert.get('contrast', 0))} trên 1. [Lượt E khó đọc](../../../artifacts/qa/defense-v2_1/C03/lateE/screenshots/late-read.png) dùng làm đối chứng.",
            show("C03/lateF/screenshots/confirming.png", "Đang xác nhận"),
            show("C03/lateF/screenshots/late-read.png", "Có thể đồng bộ lại"),
            show("C03/lateF/screenshots/recovered.png", "Nhận kết quả sau khi gửi lại"),
        ]
    )


def balance_report():
    line = [
        [
            g["batch"],
            g["n"],
            g["distinctInputs"],
            g["distinctDigests"],
            g["win"],
            g["winsAfterFirstError"],
            g["maxHeal"],
        ]
        for g in plans
    ]
    gr = [
        [r["c"], r["policy"], *r["wins"], r["uniqueInputs"], sum(r["initialMiss"])]
        for r in plans[-1]["groups"]
    ]
    limits = md(
        ["Bản", "Lần", "Đầu vào riêng", "Băm riêng", "Thắng", "Thắng sai câu đầu", "Hồi nhiều nhất/đợt"], line
    )
    groups = md(["Chương", "Mua", "0", "8", "11", "15", "Đầu vào riêng", "Thắng sai đầu"], gr)
    motion = data("C01/live", "motion.json").get("summary", [])
    motiontable = (
        md(
            ["Phiên", "Nhóm", "n", "Thân (đv/giây)", "Thời gian thực", "Trên mặt phẳng", "Tỷ số trung vị"],
            [
                [
                    r["run"],
                    r["family"],
                    r["n"],
                    *[f"{r[k]:.3f}" for k in ("bodySpeed", "realSpeed", "worldSpeed", "ratio")],
                ]
                for r in motion
            ],
        )
        if motion
        else "Đang chờ đo chuyển động từ tọa độ màn hình."
    )
    write(
        "BALANCE_TIMING_AND_PERFORMANCE_VI",
        f"""# Nhịp đợt, cân bằng và chi phí hiển thị

## Đồng hồ và tốc độ

Xem [bảng luật](../COMBAT_RULES_AND_TIMING_VI.md) và {filelink("C01/timing1/timing.json", "271 phép so sánh")}. Mỗi lượt giữ loại, thứ tự, tuyến chuẩn và nhân đôi thời gian đi. Đo đường gấp khúc lấy 3.000 đoạn. AIR đổi tuyến nên mẫu số dùng chiều dài đường mới với thời gian cũ. Tỷ số 0,5 cho phép so có cùng chiều dài. Khoảng 0,45–0,55 áp dụng với vận tốc thế giới, không áp dụng với số khung/giây. Bảng sau khử tỉ lệ camera, bỏ thời gian rời cảnh, chỉ lấy quãng có ít nhất bốn bước và đối chiếu riêng trục thời gian hiển thị với thời gian thực. Độ cao thay đổi tạo sai lệch nhỏ ở đoạn bay ngắn. Lưu cả các cực trị theo nhân vật.

{motiontable}

{encounter()}

Các lần cố ý bỏ trống khi chơi lại tách khỏi bảng trên. I, II, III hết HP ở đợt hai, sau {", ".join(speed(w["observedMs"] / 1000) for w in trial["waves"] if w["tag"].endswith("loss-w2"))} giây tương ứng. Kết quả thua không dùng chứng minh thời lượng thắng. Đội hình mạnh có thể kết thúc sớm khi xử lý hết lịch và không còn lần chạm đang chờ. Đó là nguyên nhân có lượt mô phỏng dưới 35 giây dù chuỗi tham chiếu kéo dài đủ.

## Cân bằng có đối chứng

{filelink("C08/series/series.json", "Dữ liệu bốn lô")} · {filelink("C08/finalbalance/run.json", "Lệnh và cấu hình")} · {filelink("C08/finalbalance/balance.json", "4.800 dòng cuối")}. Dùng reducer thật, không chờ đồng hồ thực. Mỗi ô lặp seed 0–99, cùng chuỗi dự kiến và cùng chính sách. Lượt thua dừng sớm, nên số đầu vào thực khác giữa các bản. Nhận diện đầu vào bằng chương, chuỗi câu đúng sai đã gặp và danh sách thao tác. Đối chiếu cả 4.800 lượt cuối bằng bước nhảy 5 so với chạy trọn đợt. empty để trống, basic dùng dân quân và chủ lực, support ưu tiên hỗ trợ, mixed phối hợp nhiều lớp.

{limits}

{groups}

Lô pilot khiến đội hỗ trợ ở III chỉ thắng 2/100 khi trả lời đúng 11 câu. Khi điều chỉnh lượng HP, nhịp và nhóm cuối, lô cuối đạt 58/100. Vẫn có lợi thế đội cơ bản tại III với 8 câu đúng, 75 thắng so với 48 của mixed. Hỗ trợ đơn độc khó qua màn. Không suy hiệu quả trên người chơi từ số lần thắng của tác nhân. Thiếu HP đơn vị kéo sang đợt kế, miễn phí lên ngưỡng 35% đúng một lần. Hồi bằng quân y tiêu tốn chỗ và quân phí mua, không cộng điểm. Không có mua tự động. Từng mẫu không vượt 20 HP hồi x 10 vị trí. Bản cũ chưa có hồi HP đội, số 0 ở cột này là không áp dụng.

## Vẽ thật và độ trễ

{ptable()}

### Tách chi phí ghi phim trên F

{observer_cost()}

D32 · [Lần đầu](../../../artifacts/qa/defense-v2_1/C08/art-analysis6/measurements.json) đạt cả ba tiêu chí khi không quay. Ở 1912×901, đang quay WebM toàn cỡ chỉ còn 42,95 hình/s so với 59,74 ở cùng đợt không quay. Vẫn khớp 176/176 lần trừ HP, giây thấp nhất 37 hình, không có công việc dài. Phép kiểm bổ sung yêu cầu chính lượt quay cũng đạt sàn 55 nên cả lệnh báo FAIL. Theo cập nhật C09 đã dừng [lượt lặp](../../../artifacts/qa/defense-v2_1/C08/art-perf8/run.json) trước khi đo. [Đối chiếu](../../../artifacts/qa/defense-v2_1/C09/scopeF/scope.json) chỉ đọc 30 phép đo không ghi hiện hữu, đối chiếu mã dựng và ngưỡng từng cấu hình. Không gộp lần đo, không xóa mẫu bất lợi. Chênh lệch đo theo hai lần phát trọn III.5, mỗi lần kéo dài 48 giây. Chênh lệch dương cũng có thể xảy ra do biến động tải.

Mỗi cấu hình năm lượt tải mới và năm lượt dùng lại bộ nhớ đệm. Số FPS trung vị dùng p50 theo thứ hạng, tức phần tử thứ 5 sau khi sắp 10 mẫu theo thứ tự tăng dần, cùng cách tính trong kịch bản trình duyệt. Cột đủ 48 s cùng bốn phân vị, số lần vẽ và callback thuộc mẫu đầy đủ. Các cột lượt thấp, giây thấp và khựng lấy trường hợp xấu nhất cả nhóm. So với sàn trung vị 55/28. V2 mobile từng đạt trung vị 34,91 nhưng thấp nhất 11,92 và chờ 426,2 ms. Đọc [đo và chi phí bật ghi](../ART_AND_ANIMATION_SPEC_VI.md) cùng {filelink(final_perf + "/campaign-performance.json", "bản đo F")} và {filelink("C08/art-analysis6/measurements.json", "nhật ký phân tích F")}. Có những mẫu ngắn chỉ đo đoạn đông, không gọi cả 30 lượt là 30 trận hoàn chỉnh. Ở [nhóm trước](../../../artifacts/qa/defense-v2_1/C08/art-perf1/campaign-performance.json) p50 lần lượt là 59,84, 59,89 và 30,75 hình/s. Lần 1440 đầu trong nhóm trước trùng vài HTTP chốt của thử biên tập. Tách khỏi thử tranh tải và ghi hình. Xem {filelink("C08/art-life1/life.json", "vòng đời")} để đối chiếu bộ nhớ, bộ nghe và tái sử dụng.

{portrait_stats()}

## Cửa sổ lớp học

{rtable()}

Đơn vị ms. Mỗi nhóm có thêm chủ phòng và người quan sát. Cột đã chốt đối chiếu số bản cập nhật kết thúc. Mục tiêu p95 HTTP 500, chiếu RTDB 2.000, đọc lại 5.000. Hai phép đo khi thiếu RAM phải giữ nguyên FAIL. Không lấy trung bình với khi đo riêng. Mốc 144,26 ms của 50 tài khoản và trường hợp cạnh tranh 785,63 ms là tham chiếu cũ với lịch khác. [Chi tiết tải, hàng đợi, đồng hồ và đối chiếu phòng](CLASSROOM_AND_LOAD_VI.md).
""",
    )


# Each logical journey has exactly one verdict, even when several reruns or devices apply.
manifest = read(OUT / "evidence-index.json", {})
media = rows(QA / "VISUAL_EVIDENCE_REGISTER.csv") if (QA / "VISUAL_EVIDENCE_REGISTER.csv").exists() else []


def passedProof(names):
    if not names or any(not (OUT / d / "run.json").exists() for d in names):
        return "NOT_RUN"
    return "PASS" if all(green(d) for d in names) else "FAIL"


def legacy(name):
    return latest("C07/api-" + name + "-*")


fire = "C05/firefox"
safari = "C05/webkit"
ground = "C03/pause"
chain = "C09/chainF"
hand = "C05/mobile"
initial = "C03/forest2"
suite = legacy("browser")
denial = latest("C07/room-denials-*")
classics = latest("C07/room-legacy-final-*")
roomapi = latest("C07/room-contract-*")
roomsdk = latest("C07/room-sdk-*")
opcheck = legacy("map")
j10 = [
    legacy(a)
    for a in ["study", "gameplay", "campaign", "management", "rush", "team", "coop", "survival", "tournament"]
]


def gotback():
    def sig(k):
        e = data("C09/" + k, "recovery.json")["details"]
        return [e["hash"]] + [e["defense"][z] for z in ["solo", "replay", "history"]]

    return sig("prepare2") == sig("restored") and len(set(sig("restored"))) == 4


def through(run):
    s = data(run + "-check", "comparison.json")
    wins = [w for w in s.get("waves", []) if "loss" not in w["tag"]]
    return len(wins) == 15 and all(
        w["live"] / w["schedule"] >= 0.90
        and w["gap"] <= 20
        and w["tail"] <= 10
        and 35000 <= w["observedMs"] <= 50100
        and w["received"] > 0
        for w in wins
    )


def complete(run):
    a = data(run, "browser.json")
    b = a.get("final", {})
    return (
        eq(run)
        and through(run)
        and len(b.get("wins", [])) == 3
        and b["score"]["total"] == a["reconciliation"]["total"]
        and len([t for w in b["wins"] for t in w["waves"]]) == 15
        and sum(b["score"]["correct"]) < 45
    )


def bscore():
    return (
        f"{new['reconciliation']['total']} điểm, {len(data(chain + '-check', 'comparison.json')['events'])} HIT"
        if complete(chain)
        else "Chưa xác nhận chuỗi B"
    )


def before():
    bb = data("C03/preimpact", "browser.json")
    checked = [
        p["stable"]["tick"] for name in (bb, data(ground, "browser.json")) for p in name.get("pauses", [])
    ]
    return 13 in checked and any(t in checked for t in [12, 20, 32, 41, 49, 61])


def hits(names):
    return " · ".join(
        d.split("/")[-1] + " " + str(len(data(d + "-check", "comparison.json").get("events", [])))
        for d in names
    )


def trace():
    cases = []

    def row(i, p, actor, setup, design, actual, src, test, rr, defects="", extra=(), condition=True):
        status = passedProof(rr)
        if status == "PASS" and not condition:
            status = "FAIL"
        if status == "PASS" and not all((OUT / k).is_file() for k in extra):
            status = "BLOCKED"
        files = [str(OUT.as_posix() + "/" + k) for k in [d + "/run.json" for d in rr if d] + list(extra)]
        cases.append(
            dict(
                id=i,
                phase=p,
                actor=actor,
                input=setup,
                expected=design,
                observed=actual,
                source=src,
                test=test,
                run="|".join(x for x in rr if x),
                evidence="|".join(files),
                defects=defects,
                status=status,
            )
        )

    def eqs(*d):
        return [r for s in d for r in (s, s + "-check")]

    sim = "packages/game-rules/src/defense-combat.ts#combatStep"
    ui = "apps/web/src/Defense.tsx"
    sdk = "apps/functions/src/api.ts"
    field = "apps/web/src/DefenseField.tsx"
    comp = "packages/game-engine/src/defense/combat.ts"
    roomsrc = "apps/functions/src/defense-room.ts"
    u = "tests/defense-ui.mjs"
    tg = ["C03/forest2", "C03/phone4"]
    air = [hand, fire, safari, "C05/firefoxF", "C05/webkitF2", "C05/mobileF"]
    row(
        "T01",
        "C03",
        "Khách",
        "I.2 · 1912×901 và 390×844 · cùng lựa chọn",
        "Chậm hơn, xử lý sát cuối, hết mục tiêu dừng báo đang đến",
        "Trước 139/170, sau " + hits(tg) + " HIT trong hai đợt. Xem mốc I.2 trong comparison.",
        ui,
        u + " reference",
        ["C00/reference2", "C00/phone2", *eqs(*tg)],
        "D01 D02 D04",
        (
            "C00/reference2/browser.json",
            "C03/forest2-check/comparison.json",
            "C03/phone4-check/comparison.json",
        ),
        all(map(eq, tg)),
    )
    row(
        "T02",
        "C01",
        "Luật và khách",
        "271 tuyến, 3×5 ô, phòng hai phiên bản",
        "Tốc độ 0,45–0,55 và lịch sát cuối 35–50 s, giữ 675 s cũ",
        "Lịch 360/390/420/450/480, 630 s. Phòng 795 s. Chỉ số 100–156, mỗi lần 3–17 HP",
        "packages/contracts/src/defense-room.ts",
        "tools/defense-v2_1/timing.mjs + motion.py",
        ["C01/timing1", "C01/room-focused1", "C01/live", "C06/retry-check"],
        "D01",
        ("C01/timing1/timing.json", "C01/live/motion.json"),
        through("C06/retry")
        and len(tim["comparison"]) == 271
        and [x["delta"] for x in tim["cells"]] == list(range(3, 18)),
    )
    row(
        "T03",
        "C03",
        "Khách và cảnh kiểm soát",
        "F3 ⇆ E7, rừng I",
        "A 24→15 ở 44, B 30→24 ở 46, đi đủ ba vị trí",
        "A/B đúng hai chiều. " + hits([ground]) + " HIT thực. HP đội 232→229",
        comp,
        "tests/art-combat* + events.mjs",
        ["C03/art-ground3", *eqs(ground, "C03/lateF"), "C03/lateF-sync3"],
        "D04 D31",
        ("C03/art-ground3/results.json", "C03/pause-sync/film.json", "C03/pause-check/comparison.json"),
        eq(ground),
    )
    row(
        "T04",
        "C02",
        "Luật và chủ lượt",
        "Trùng tick, quá HP, giáp, hết hạn, thay thế, mất nguồn",
        "Một kết cục, HP không âm, không áp dụng hai lần",
        "9 kiểm tra tập trung và 10 kiểm tra giao dịch. Trúng cùng đích 7→2→0",
        sim,
        "Vitest + Firestore",
        ["C02/controlled1", "C02/authority1", unit],
        "",
        ("C02/controlled1/results.json", "C02/authority1/tests.json"),
    )
    row(
        "T05",
        "C04",
        "Khách và cảnh tách lớp",
        "Mua lần lượt mười loại, 3 cấp, tổng kết, bán và thay",
        "Cấp nhận ra được, HP tách riêng, ngưng và tập hợp, hỗ trợ đúng quyền lợi",
        "30 lần bố trí/nâng cấp. 7 lớp hành động, 3 lớp hỗ trợ. Đối chứng từng tư thế trên bảng dựng riêng",
        comp,
        u + " roster + kiểm tra atlas",
        ["C04/roster", "C04/art-boards3", "C05/art-support2", "C05/art-exits2"],
        "D06",
        ("C04/roster/browser.json", "C04/art-boards3/results.json"),
        len(data("C04/roster", "browser.json")["waves"]) == 10,
    )
    row(
        "T06",
        "C04",
        "Khách",
        "15 đợt, 5 nhóm",
        "Mỗi nhóm có đi, phản hồi, giảm HP, rời. Có chặn và lọt",
        "252 bị chặn và 19 lọt trong lượt retry. Xem từng ID và từng chuyển động",
        comp,
        "events.mjs + art-exits",
        ["C05/art-exits2", "C06/retry-check", "C01/live"],
        "",
        ("C06/retry-check/comparison.json",),
        eq("C06/retry")
        and {e["visual"] for e in trial["events"] if e["pool"] == "unitHp"}
        == {"AIR", "TRACK", "WHEEL", "FOOT", "SCOUT"},
    )
    row(
        "T07",
        "C05",
        "Khách",
        "II.4–5, hai máy bay, xoay màn, thay cỡ và giảm chuyển động",
        "Chạm thân trên bóng, có chiều về và khớp HP",
        hits(air) + " HIT qua cả năm đợt mỗi lượt. Xem ca song song và bóng tách",
        comp,
        "tests/art-combat* + " + u + " air",
        [
            "C05/art-air4",
            "C05/art-phone5",
            "C05/art-city2",
            "C05/art-camera4",
            "C08/art-d-camera1",
            "C08/art-d-ground1",
            "C08/art-d-phone1",
            "C08/art-d-support1",
            "C08/art-d-air3",
            "C08/art-small5",
            layout_run,
            *eqs("C05/mobileE", *air),
        ],
        "D05 D17 D20 D21 D24 D27 D29",
        ("C05/art-air4/results.json", "C05/mobile-sync/film.json"),
        all(map(eq, [*air, "C05/mobileE"])),
    )
    row(
        "T08",
        "C02",
        "Luật",
        "Hết đơn vị hoạt động, hết chi phí, hỗ trợ trùng",
        "Tập hợp sàn 35% một lần khi còn căn cứ, không hồi sinh khi thua",
        "Đã thử sàn, quá trần, bán, không tự trừ tiền và giao dịch lặp",
        sim,
        "Vitest + hỗ trợ",
        ["C02/controlled1", "C02/authority1", "C05/art-support2", unit],
        "D06",
        ("C05/art-support2/results.json",),
    )
    row(
        "T09",
        "C06",
        "Chủ lượt và hai tab",
        "Trước và đúng lúc trúng, mất phản hồi, làm mới, tua hai chiều",
        "Đóng băng theo mốc đã chấp nhận, gửi lại không nhân đôi, tua giữ đúng HP",
        "Multitab giữ tick 38. Dừng đúng tick 13 khi đã mất 3 HP. Bản C dừng trước chạm ở 12, 20, 32 và 41, khớp 104/104 sau tiếp tục. Xem Bộ binh #3 trong danh sách.",
        ui,
        "tests/defense-resilience.mjs + " + u,
        [
            "C06/resilience",
            "C06/multitab",
            *eqs(ground),
            "C03/preimpact",
            "C03/preimpact-check",
            "C03/lateF",
            "C03/lateF-check",
            hand,
            fire,
            safari,
        ],
        "D12 D25 D28",
        (
            "C06/resilience/resilience.json",
            "C06/multitab/resilience.json",
            "C03/preimpact/screenshots/inspect-enemy.png",
            "C03/pause/browser.json",
            "C03/preimpact/browser.json",
        ),
        before(),
    )
    row(
        "T10",
        "C06",
        "Khách",
        "Chuỗi thắng 1×, cố ý sai 12 câu",
        "15 đợt, 45 câu, KDI cộng từ 3 thắng khớp kết quả máy chủ",
        bscore(),
        ui,
        u + " chain",
        eqs(chain),
        "",
        ("C09/chainF/browser.json", "C09/chainF-check/comparison.json"),
        complete(chain),
    )
    row(
        "T11",
        "C06",
        "Khách",
        "Mỗi chiến dịch bỏ trống cho thua rồi thử lại",
        "Đặt lại riêng bàn vừa thua, không có thưởng trùng",
        "3 thua, 3 thắng, 21 đợt, chỉ tính 4.080 + 2.767 + 417 = 7.264",
        sim,
        u + " retry",
        eqs("C06/retry"),
        "",
        ("C06/retry/browser.json",),
        complete("C06/retry") and len(trial["waves"]) == 21,
    )
    row(
        "T12",
        "C06",
        "Chủ, ba người chơi và quan sát",
        "Lớp riêng 1×, tạm dừng, nối lại, về đích và xuất",
        "795 s, cùng pha, HP riêng, quyền và kết quả nhất quán",
        "Chromium 466 HIT trong 449 nhóm. Đối soát CSV, XLSX và bản in. Kiểm thêm trên hai máy trình duyệt",
        roomsrc,
        "tests/room-v2-browser.mjs + room-v2-reader.py",
        [room, roomff, roomwk, roomapi],
        "D10",
        (room + "/readers.json", room + "/browser.json"),
    )
    row(
        "T13",
        "C07",
        "Biên tập và duyệt",
        "Công bố qua lưới giữa hai chiến dịch, thu hồi quyền",
        "Giữ bản ghim cũ cho lượt cũ, từ chối sai vai và không lộ đáp án",
        "Thử cả màn hình soạn, duyệt, công bố, người chơi và nội dung đã lưu",
        "apps/web/src/DefenseEditor.tsx",
        "CMS pin + kiểm quyền",
        [cms, legacy("roles"), legacy("cms-sdk")],
        "D11",
        (cms + "/result.json",),
    )
    row(
        "T14",
        "C06",
        "Khách và có tài khoản",
        "Nạp lưu V1, V2.0, phòng cũ, tutorial và chơi đơn",
        "Đọc theo phiên bản, tách bảng xếp hạng, giữ 675 s",
        "Giữ mã kiểm chứng cũ, tạo mới luật 2.1. Bốn dấu kiểm khôi phục bằng nhau theo cặp",
        sdk,
        "tests/recovery.mjs + legacy + browser",
        ["C00/save20b", "C02/legacy2", classics, "C09/restored", legacy("defense"), suite],
        "D03",
        ("C00/save20b/recovery.json", "C02/legacy2/recovery.json", "C09/restored/recovery.json"),
        gotback(),
    )
    row(
        "T15",
        "C08",
        "Người xem",
        "III.5 480 bước, mobile 3×, khởi tạo lại 13 lần",
        "Trung vị 55/28, không mất trúng, dọn tài nguyên",
        "30 lượt không quay. " + ", ".join(speed(g["median"]) for g in samples) + " hình/s. Đo phí ghi riêng",
        "packages/game-engine/src/defense/scene.ts",
        "Đo redraw và dọn cảnh",
        [
            "C08/art-perf1",
            "C08/art-life1",
            "C08/art-perf2",
            "C08/art-analysis2",
            "C08/art-perf4",
            "C08/art-analysis4",
            layout_run,
            "C08/art-analysis5",
            "C08/art-perf7",
            "C08/art-analysis7",
            "C09/scopeF",
        ],
        "D09 D17 D19 D20 D21 D24 D32 D33",
        (final_perf + "/campaign-performance.json", "C08/art-life1/life.json"),
        all(map(profilecheck, samples)) and portrait_pass(),
    )
    row(
        "T16",
        "C09",
        "Vận hành",
        "Cài mới, ghim phụ thuộc, khôi phục ở nhóm riêng",
        "Băm bản phục vụ bằng bản sạch, 7973 và 7974 đúng dịch vụ",
        "145 tệp giống nhau. Giữ nguyên nhóm V2.0. Kiểm tra khách mới và tải lại",
        "tools/defense/combat-lab.mjs",
        "fingerprint.mjs + recovery.mjs",
        [
            "C09/resumedC",
            "C03/lateF",
            "C03/lateF-check",
            "C07/recoverE2",
            "C07/reconcileF2",
            "C09/backupFinal",
            "C09/launchF",
            "C09/canonicalF",
            "C09/cleanOriginF",
            "C09/mirrorF",
            "C09/buildF",
            "C09/healthF",
            "C09/restored",
            "C09/legacyhash",
            fire,
            chain,
        ],
        "D03 D08 D22 D23 D25 D26 D28 D30",
        ("C09/buildF/bundle.json", "C09/healthF/origin.json"),
        digest("C09/mirrorF") == build and gotback() and complete(chain),
    )

    row(
        "J01",
        "C07",
        "Khách và đăng nhập",
        "Ba trình duyệt, mở và khôi phục hồ sơ",
        "Đúng danh tính, có phiên khôi phục",
        "ALL=1 trên Chromium, Firefox, WebKit",
        sdk,
        "pnpm.cmd test:e2e",
        [suite, legacy("integration")],
        "",
        (suite + "/metadata.json",),
    )
    row(
        "J02",
        "C06",
        "Khách",
        "Đợt đầu, mua, nâng, bán và nạp trang",
        "190→92→116, giữ 280 điểm",
        "116 sau nạp và có thể bắt đầu đợt. Tràn ngang bằng 0",
        ui,
        u + " slice",
        ["C06/slice2"],
        "D07",
        ("C06/slice2/browser.json",),
    )
    row(
        "J03",
        "C06",
        "Khách",
        "Chơi từ đầu đến hết lượt",
        "Đủ ba chiến dịch, kiểm tra lịch sử và phát lại",
        bscore(),
        ui,
        u + " chain",
        eqs(chain),
        "",
        ("C09/chainF/browser.json",),
        complete(chain),
    )
    row(
        "J04",
        "C06",
        "Khách",
        "Thua riêng từng chương",
        "Giữ các chương đã qua",
        "Thử lại 3/3. Kết quả cũ 7.997 chỉ dùng kiểm tra tương thích",
        ui,
        u + " retry",
        ["C06/retry"],
        "",
        ("C06/retry/browser.json",),
        complete("C06/retry"),
    )
    row(
        "J05",
        "C04",
        "Khách",
        "Mua, hai lần nâng, bán, mua lại cùng chỗ",
        "Mỗi lớp có tác dụng và trả đúng giá",
        "10/10 loại đã dùng, +20 quân phí, +15 thể lực, +8 HP cứ điểm",
        ui,
        u + " roster",
        ["C04/roster"],
        "",
        ("C04/roster/browser.json",),
    )
    row(
        "J06",
        "C06",
        "Chủ lượt",
        "Đứt ACK, hết giờ, chuyển tab, đổi chiều",
        "Giữ một kết quả, không lặp trừ tiền",
        "18 và 20 quan sát hai lượt. Khôi phục và chọn lại được",
        ui,
        "tests/defense-resilience.mjs",
        ["C06/resilience", "C06/multitab"],
        "",
        ("C06/resilience/resilience.json",),
    )
    row(
        "J07",
        "C07",
        "Tác giả và người duyệt",
        "Duyệt, gỡ, công bố bản riêng",
        "Bản ghim đang chơi không đổi",
        "Tự kiểm qua UI và đối chiếu dữ liệu qua API",
        "apps/web/src/DefenseEditor.tsx",
        "CMS pin",
        [cms, legacy("cms-review")],
        "D11",
        (cms + "/result.json",),
    )
    row(
        "J08",
        "C06",
        "Năm phiên tách biệt",
        "Chủ phòng tạo mã mới, ba người vào, một máy chiếu",
        "Chốt và đóng lớp, đọc cùng bảng",
        "Kết quả trong lớp, sau nối lại và khi xuất đã đối chiếu",
        roomsrc,
        "tests/room-v2-browser.mjs",
        [room],
        "",
        (room + "/readers.json",),
    )
    row(
        "J09",
        "C06",
        "Chủ, thành viên, người ngoài",
        "Lệnh sai quyền, sai biên, đọc sai phạm vi",
        "Bị từ chối đúng và không làm thay đổi dữ liệu",
        "Kiểm cả lệnh hợp lệ và bị chặn. 25 ID gồm hàng tuyến cha",
        roomsrc,
        "tests/room-v2-*",
        [denial, roomapi, roomsdk],
        "",
    )
    row(
        "J10",
        "C07",
        "Hồ sơ V1",
        "Học, chiến dịch, cá nhân và các thể thức cũ, tùy chỉnh",
        "Chơi và chốt đúng giao diện V1",
        str(sum(bool(d and green(d)) for d in j10)) + "/9 nhóm giao diện V1 có lần chạy đạt",
        sdk,
        "tools/defense-v2_1/api-run.mjs",
        j10 + [legacy("actions")],
    )
    row(
        "J11",
        "C08",
        "Trình duyệt",
        "13 chu kỳ vào và rời",
        "Không lưu cảnh, âm thanh, kết nối hoặc hẹn giờ cũ",
        "Sau ngắt 0 canvas, 0 board, 0 âm thanh, 0 socket, 0 timer",
        "packages/game-engine/src/defense/scene.ts",
        "Đo vòng đời",
        ["C08/art-life1"],
        "",
        ("C08/art-life1/life.json",),
    )
    row(
        "J12",
        "C08",
        "10/25/50 người + 2",
        "Xác thực riêng, chung lớp, 795 giây và tạm dừng",
        "p95 lần lượt dưới 500, 2000, 5000 ms. Đủ cập nhật cuối",
        "HTTP p95 đo theo cỡ "
        + ", ".join(speed(data(d)["http"]["p95"]) if data(d).get("http") else "đang đo" for d in loadfinal)
        + " ms",
        roomsrc,
        "tests/room-v2-load.mjs",
        loadfinal,
        "D09 D13 D17",
        (),
        all(loadok(x) for x in loadfinal),
    )
    row(
        "J13",
        "C09",
        "Vận hành",
        "Xuất tệp riêng, nạp cùng tài khoản mẫu vào cụm tách biệt",
        "Khôi phục V1 và ba giá trị V2.1 khớp",
        "4/4 băm theo từng cặp, đọc tiếp sau nạp",
        "scripts/local.mjs",
        "tests/recovery.mjs",
        ["C09/prepare2", "C09/export", "C09/restored", "C09/restoreexport"],
        "D08",
        ("C09/prepare2/recovery.json", "C09/restored/recovery.json"),
        gotback(),
    )
    row(
        "J14",
        "C07",
        "Các vai trò",
        "Tuyến, lệnh, biến thể và SDK",
        "Không bỏ sót lệnh hoặc quyết định quyền",
        "16 cặp HTTP, 203/203 đạt, 189 từ chối và 14 không áp dụng",
        sdk,
        "Tổng hợp OPERATION_INVENTORY",
        [
            opcheck,
            legacy("integration"),
            legacy("proof"),
            legacy("roles"),
            roomsdk,
            last_unit,
            "C07/static10",
        ],
        "D11 D14 D22 D26",
        (),
        op["status"] == "PASS"
        and api["expanded"] == api["complete"] == 203
        and api["denied"] == api["applicableDenials"]
        and not cov["failures"],
    )
    row(
        "J15",
        "C06",
        "Bàn phím và cảm ứng",
        "Điều hướng, 200%, thay cỡ cửa sổ, axe",
        "Có cách dùng không cần chuột, không tràn hoặc che nút",
        "21 thao tác, 6 lần quét tự động, 44 ảnh",
        field,
        "tests/defense-controls.mjs",
        ["C06/controls", "C06/multitab"],
        "",
        ("C06/controls/controls.json",),
    )
    table(QA / "REQUIREMENTS_TRACEABILITY_MATRIX.csv", cases)
    return {c["id"]: c for c in cases}


def defects():
    ds = []

    def record(i, severity, scope, cause, change, failed, check, note=""):
        x = dict(
            id=i,
            severity=severity,
            scope=scope,
            reproduction=cause,
            resolution=change,
            before=failed,
            retest=check,
            status=passedProof(check.split("|")),
            limit=note,
        )
        ds.append(x)

    record(
        "D01",
        "Cao",
        "T01 T02",
        "I.2 cũ ghi 13/13 và còn 4 s tại mốc 139. Không lưu HP đội.",
        "Ghim 2.1, tăng thời lượng di chuyển thật và giãn nhóm. Chốt khi hết việc.",
        "C00/reference2",
        "C01/timing1|C03/forest2-check|C03/phone4-check",
        "Phiên 2.0 vẫn đọc theo luật cũ.",
    )
    record(
        "D02",
        "Thấp",
        "C00",
        "Thử mua thêm ở đợt hai với một câu đúng làm thiếu 30.",
        "Chọn đủ hai câu đúng để giữ đội hình thử. Không thay giá.",
        "C00/reference|C00/phone",
        "C00/reference2|C00/phone2",
    )
    record(
        "D03",
        "Cao",
        "T14 T16",
        "Worker cũ tiếp tục phục vụ 2.0 sau dựng thử. Chỉ gọi health chưa phát hiện.",
        "Khởi động lại Functions riêng. Bắt buộc tạo mới thấy 2.1 trước khi đọc 2.0. Đo cả mã giao diện.",
        "C02/legacy1",
        "C00/save20b|C02/legacy2|C09/healthF",
        "Không tắt 6174.",
    )
    record(
        "D04",
        "Cao",
        "T01 T03",
        "Chụp đồng bộ ngắt vẽ. Lần ba trên điện thoại một lần phát chỉ ghi được hai vị trí. Lần một và hai vướng kiểm tra thao tác.",
        "Đợi bố cục ổn định, ghi video và lấy bản sao canvas ngay khi vẽ, mã hóa sau đợt.",
        "C03/phone1|C03/phone2|C03/phone3-check",
        "C03/phone4-check|C03/pause-check",
    )
    record(
        "D05",
        "Vừa",
        "T07",
        "Tọa độ chạm cũ sau khi đóng bảng trên điện thoại làm lỡ thao tác giữa trận.",
        "Chờ hai nhịp vẽ trước khi đọc vị trí từ canvas.",
        "C05/airtrial",
        "C05/mobile|C05/mobile-check",
    )
    record(
        "D06",
        "Cao",
        "T05 T08",
        "Hai nhãn +HP và +TL ở SETTLE trùng vùng. Tám cấu hình lỗi.",
        "Tách dòng và bố trí cả hai nhãn dương trong combat.ts và health.ts. Bản đối chứng 3 cố ý chạy mã cũ.",
        "C05/art-support1|C05/art-support3",
        "C05/art-support2|C09/finalbuild",
        "Đo đúng nhãn hồi phục, không gộp sang trừ HP.",
    )
    record(
        "D07",
        "Vừa",
        "J02",
        "Dev hết hạn 11 s khi bán trong khi máy tranh tài nguyên.",
        "Giữ nguyên chờ và ca. Chạy lại đúng thứ tự, kiểm tra số dư sau tải lại.",
        "C06/slice",
        "C06/slice2",
        "Có thể tái diễn nếu máy thiếu bộ nhớ.",
    )
    record(
        "D08",
        "Vừa",
        "J13",
        "Kiểm tra bảo mật nhận nhầm cấu trúc token thực thể bản đồ.",
        "Đối chiếu cấu trúc cho phép, giữ chặn chuỗi bí mật. Chạy lại và kiểm bốn băm.",
        "C09/prepare-restore",
        "C09/prepare2|C09/restored",
    )
    record(
        "D09",
        "Vừa",
        "T15",
        "Khi quay, ở 390 một tín hiệu chỉ có một vị trí. 1912 bị chậm.",
        "Tách khỏi 30 mẫu không quay. Xem việc dài, chạy lại phép đo chi phí quay riêng sau khi khởi tạo.",
        "C08/art-analysis1",
        "C08/art-perf2|C08/art-analysis2",
        "Cần đọc riêng chi phí ghi hình, không cộng vào trung vị chuẩn.",
    )
    record(
        "D10",
        "Vừa",
        "T12",
        "WebKit lớp học có lần chờ thao tác, lần kẹt sau khi đóng và lần gặp lỗi truyền khi mua. Xem báo cáo phòng để biết mốc cuối.",
        "Giữ nguyên yêu cầu thoát sạch, ghi lưu trước khi đóng và thêm hạn chờ đóng. Kiểm lại từ đầu.",
        "|".join(find("C06/room-ui-webkit-*")[:-1]),
        roomwk,
    )
    record(
        "D11",
        "Vừa",
        "T13 J14",
        "Thử phát hành và ma trận API ban đầu thiếu ca, lỗi chờ hoặc dữ liệu thử.",
        "Tách bản nháp thử, điều chỉnh chờ và kiểm chứng thao tác, bổ sung từ chối và bằng chứng SDK. Xem sổ C07.",
        "|".join(find("C07/api-cms-pin-*")[:3]),
        cms + "|" + opcheck,
    )
    record(
        "D12",
        "Vừa",
        "T09 T03 T07",
        "Ước lượng điểm chạm từ đồng hồ trang lệch PTS phim khi khởi động và tạm dừng.",
        "Ghép vùng khung với ảnh canvas. Lưu mốc PTS riêng. Không dùng đoạn cắt cũ để kết luận.",
        "C03/forest2-film|C05/mobile-film|C09/view1",
        "C03/pause-sync|C05/mobile-sync|C09/view2",
        "Mốc chụp và mốc video có thể lệch do mã hóa. Kiểm tick bằng canvas.",
    )
    record(
        "D13",
        "Cao",
        "J12",
        "HTTP p95 552,49 ms và 1330,10 ms khi máy đang chạy các bộ khác.",
        "Giữ cả lượt FAIL. Đo lại đủ 795 s, có đối soát kết thúc, tách tiến trình nặng.",
        "|".join(find("C08/room-load-" + n + "-*")[0] for n in ["25", "10"]),
        "|".join(loadfinal),
        "Tránh tranh bộ nhớ khi kiểm thử tải.",
    )
    record(
        "D14",
        "Thấp",
        "J14",
        "Kiểm định dạng tệp đối chiếu của phòng lỗi.",
        "Định dạng lại tệp và chạy lại ba bước.",
        "C07/static1",
        "C07/static2",
    )
    record(
        "D15",
        "Thấp",
        "C09",
        "qa:verify chưa tìm thấy báo cáo đang viết.",
        "Tạo đủ tài liệu và kiểm lại đường dẫn kể cả bộ cũ.",
        "C09/verifyV1",
        "C09/verifyV1b",
    )
    record(
        "D16",
        "Vừa",
        "T05 T07",
        "Mười lịch AIR có hai bước trùng hình alpha.",
        "Sửa nhịp đổi mặt cánh rồi kết xuất lại. Quét toàn bộ tấm và giữ nguyên điều kiện.",
        "C04/art-audit1",
        "C04/art-audit2",
    )
    record(
        "D17",
        "Vừa",
        "T07 T15 J15",
        "Bản ghi III.5 khổ 390×844 có nhãn Tạm ngưng bị cụm điều khiển che. Giữ ngang trùng ở 34/69 bố cục. Chỉ đổi thành cột dọc vẫn trùng ở 27/69.",
        "Giới hạn theo bố cục bản ghi dọc 2.1 và chừa 48 px bên trái cho nút. 69/69 bố cục không che 690 nhãn, đo lại trên trình duyệt thật.",
        "C05/art-occlusion1|C05/art-camera2",
        "C05/art-camera4|C08/art-perf4|C08/art-analysis4",
    )
    record(
        "D19",
        "Cao",
        "T15",
        "Lượt lạnh ở 390×844, 3× CPU, khoảng khựng 381,4 ms. Thiếu khung di chuyển của hai tác động 319 và 320. Phiên ngắt trong khi quay mẫu khác.",
        "Giữ lượt lỗi và tệp bị cắt. Sau khi kiểm đúng bản C, đo lại toàn bộ nhóm trên máy cô lập. Có 356/356 và 176/176, giây thấp nhất khi không quay còn 29 hình.",
        "C08/art-perf3|C08/art-analysis3",
        "C08/art-perf4|C08/art-analysis4",
        "Chưa xác lập được nguyên nhân của đột biến đầu. Tiếp tục theo dõi trên thiết bị thật.",
    )
    record(
        "D20",
        "Cao",
        "T07 T15 J15",
        "Màn 320×568 bị che 3 nhãn dưới nút camera ở bước 419. Có nguy cơ tương tự ở 844×390.",
        "Dùng dải nút riêng và rút gọn thanh phát lại của 2.1. Giữ cỡ chạm, thử ngang và dọc trên cả ba bản đồ.",
        "C08/art-perf4|C08/art-small2",
        "C08/art-small2|C08/art-small3|C08/art-perf5|C08/art-analysis5",
    )
    record(
        "D21",
        "Vừa",
        "T07 T15 J15",
        "Trong cảnh thử 10 đội ngưng, một số thanh HP của đội vẽ sau đè lên nhãn. Chỉ đổi chiều cao HUD còn 57/78 bố cục không đạt.",
        "Vẽ đủ thanh trước, rồi xếp chữ theo các vùng trống. Tránh đặt dưới thanh của đội khác. Đã kiểm lại các vùng giao và hình ảnh thực.",
        "C08/art-small4",
        "C08/art-small5|C08/art-d-camera1|C08/art-perf5",
    )
    record(
        "D22",
        "Vừa",
        "J14 T16",
        "Thư mục đối chứng dùng để dựng sạch không có tệp tài khoản cho Auth. Một phép kiểm backend không chạy xong.",
        "Giữ nguyên thư mục dựng. Kiểm trong play21 có cấu hình và Auth giả lập riêng.",
        "C07/unit3",
        last_unit,
    )
    record(
        "D23",
        "Thấp",
        "T16",
        "Đường dẫn ghi vào sổ HTTP tại thư mục gốc có hai dấu gạch chéo. So byte đạt nhưng so tên chính xác không đạt.",
        "Chuẩn hóa URL ngay khi lấy tệp và kiểm đủ 144 tệp HTTP hai lần.",
        "C09/healthD",
        "C09/healthF|C09/launchF",
    )
    record(
        "D24",
        "Vừa",
        "T07 T15",
        "Ảnh ở bước 320 tại 320×568 cho thấy ba con số cùng giao ở mép trên.",
        "Tìm khoảng trống sát điểm neo theo cả hai chiều ở tỉ lệ nhỏ. Tách ba số HP và số giáp rồi kiểm lại trên màn dọc.",
        "C08/art-perf5",
        "C08/art-small8|C08/art-perf7|C08/art-analysis7",
    )
    record(
        "D25",
        "Cao",
        "T09 T16 J03",
        "Ở II.2 bản D, UI đã tính Tổng kết nhưng chưa nhận READ trong 11 giây khi nhiều tác vụ cùng chạy. Khi thử đường lỗi ở E còn hai thông báo giống nhau.",
        "Hiện trạng thái đang xác nhận. Đọc quá 8 giây cho phép đồng bộ bằng cùng khóa, vẫn chờ kết quả máy chủ. Bỏ thông báo trùng, bỏ phản hồi muộn. Thử giữ phản hồi thật rồi đồng bộ và kiểm lại.",
        "C05/mobileD|C07/recoverE",
        "C07/recoverE2|C03/lateF|C03/lateF-check|C05/mobileE|C05/mobileE-check",
        "Lượt D thiếu thời điểm phản hồi, không suy ra nguyên nhân mạng từ riêng ảnh.",
    )
    record(
        "D26",
        "Thấp",
        "J14 T16",
        "C07/unit4 không thấy nút Đóng ngay sau khi tên Mây xuất hiện.",
        "Lặp lại ở unit5. Đợi nút có vai trò đúng khi dialog mở và kiểm lại cùng các khẳng định ở E.",
        "C07/unit4",
        "C07/unit5|C07/dialog-wait1|" + last_unit,
    )
    record(
        "D27",
        "Vừa",
        "T07",
        "Hai lượt ghi hoạt cảnh thử trên máy tính bắt đầu từ bước 41 và 45 khi máy bận.",
        "Đo lại khi ít tác vụ, giữ nguyên ngưỡng và đối chiếu cả hướng lên và về.",
        "C08/art-d-air1|C08/art-d-air2",
        "C08/art-d-air3|C05/mobileE-check",
    )
    record(
        "D28",
        "Vừa",
        "T09 T16",
        "Ảnh chậm xác nhận ở E có dòng báo lỗi tối trên nền đỏ. Cả hai nút còn đọc được.",
        "Ưu tiên màu chữ kem cho vùng thông báo. Đo lại độ tương phản theo màu thực ở trình duyệt và kiểm nội dung không vượt khung.",
        "C03/lateE",
        "C03/lateF|C03/lateF-check|C07/static10",
    )
    record(
        "D29",
        "Vừa",
        "T07",
        "Khi quay hai trình duyệt đồng thời ở bản F, kiểm tra WebKit II.1–5 thấy 35/472 tác động chỉ ghi được 1–2 vị trí giữa đường. Đợt đầu có 307 mẫu, khoảng cách lớn nhất 307 ms. Cả 472 số HP và điểm chạm đều khớp.",
        "Giữ nguyên bản dựng và yêu cầu ít nhất ba vị trí. Chạy riêng WebKit, cùng độ phân giải, quay đủ năm đợt và so sổ từng sự kiện từ máy chủ.",
        "C05/webkitF-check",
        "C05/webkitF2|C05/webkitF2-check",
        "Ghi nhiều tiến trình cùng lúc có thể làm thưa khung hình. Dữ liệu đối chứng trong C05/webkitF/combat-events và C05/webkitF2/combat-events.",
    )
    record(
        "D30",
        "Vừa",
        "T16",
        "Trình đối chiếu API cũ dừng ở ba băm giao diện bản C sau các sửa đổi D–F.",
        "Kiểm 172 nguồn, đối chiếu chính xác bốn tệp khác biệt với cả hai bản dựng F. Kiểm thêm READ bị trễ, 208 ca ứng dụng và chuỗi F, giữ nguyên các kiểm tra quyền, mã tương quan và thời gian.",
        "C07/reconcileF",
        "C07/reconcileF2|C07/reconcileF3|C07/api-proof-20261215091609475989|C03/lateF-check",
    )
    record(
        "D31",
        "Vừa",
        "T03",
        "Tìm theo màu trên vùng nhỏ chọn trúng lượt −3 HP kế tiếp ở 226 HP. Khi giới hạn cửa sổ, một ảnh chiều về còn trước lúc chạm một khung phim.",
        "Xem 12 mốc của phim đầy đủ, so thêm trạng thái đã cản, HUD và sổ từng lượt. Giới hạn vị trí lấy ảnh về khung 255 và 275. Kiểm cả đoạn trước và sau va chạm.",
        "C03/lateF-sync|C03/lateF-sync2",
        "C03/lateF-sync3|C03/lateF-check|C09/view12",
        "Dựa trên ảnh sạch 25 hình/s kèm sáu khung vẽ được ghi tại nguồn. Giữ cả hai lần cắt thử.",
    )
    # Retain the failed observer trial and the deferred UI issue separately
    # from the release checks specified in the C09 amendment.
    ds.extend(
        [
            dict(
                id="D32",
                severity="Vừa",
                scope="T15",
                reproduction="Khi ghi phim toàn cỡ 1912×901 trên F còn 42,95 hình/s. 176/176 lần chạm khớp. Lệnh đo kết hợp thoát 1.",
                resolution="Giữ nguyên 30 mẫu không ghi và kết quả ghi riêng. Dừng lượt lặp khi còn đang chờ, trước khi đo.",
                before="C08/art-perf6|C08/art-analysis6",
                retest="C08/art-perf8",
                status="FAIL",
                limit="Giới hạn đã biết khi ghi, ngoài điều kiện chặn theo cập nhật C09. Không đo lại.",
            ),
            dict(
                id="D33",
                severity="Thấp",
                scope="T15",
                reproduction="Ở III.5 trên màn rộng, −3 giáp chồng lên −27 HP tại khung 940 và 941 khi xe mờ đi. Hai dòng tách ở 19/21 khung. Không mất HP hay sai giao dịch.",
                resolution="Hoãn chỉnh cách xếp chữ ở mép trên theo yêu cầu tập trung vào chức năng.",
                before="C08/art-analysis6",
                retest="",
                status="DEFERRED",
                limit="Chưa sửa và chưa kiểm lại. Xem ảnh 37,60–37,64 giây.",
            ),
        ]
    )
    record(
        "D18",
        "Thấp",
        "T16",
        "Dòng cuối đoạn CSS thêm dùng CRLF.",
        "Chuẩn hóa LF, cùng bố cục, cùng kết quả dựng, thử lại toàn bộ kiểm tra tĩnh.",
        "C07/static5",
        "C07/static6|C05/art-camera4",
    )
    table(QA / "DEFECT_REGISTER.csv", ds)
    return ds


def rel(p):
    return Path(p).relative_to(OUT).as_posix()


oldstill = "C00/reference2/screenshots/c1-w2-active-139.png"
newstill = "C03/forest2-film/screenshots/c1-w2-active-139.png"
ownstill = "C03/pause/screenshots/c1-w2-tick-139.png"
firstr = "C03/pause-sync"
up = "C05/mobile-sync"


def evtTable(run, where=lambda s: True):
    r = run.split("-sync")[0]
    checks = data(r + "-check", "comparison.json")
    s = data(run, "film.json")
    allrows = []
    for f in s.get("strips", []):
        if not where(f):
            continue
        id = f["event"]["id"]
        e = next(x for x in checks["events"] if x["id"] == id)
        assert not e["flags"] and e["draw"] == f["draw"] and e["after"] == f["event"]["after"]
        clip = next(c for c in s["clips"] if c["ref"] == id)
        m = next(x for x in read(f["raw"]) if x["id"] == id)
        ticks = ", ".join(str(y["draw"]) for y in m["rows"])
        allrows.append(
            [
                id,
                e["visual"],
                e["source"],
                e["recipient"],
                e["launchTick"],
                e["resolveTick"],
                str(e["draw"]) + " / " + str(e["observed"]),
                str(e["before"]) + "→" + str(e["after"]),
                str(e["beforeFrame"]) + "→" + str(e["shown"]),
                e["text"],
                filelink(rel(clip["path"]), speed(f["at"]) + " s"),
                filelink(rel(f["path"]), ticks),
            ]
        )
    if not allrows:
        return "Chưa có dải khung."
    return md(
        [
            "Sự kiện",
            "Ký hiệu",
            "Nguồn",
            "Nhận",
            "Phát",
            "Chạm",
            "Khung / tick",
            "Luật",
            "Trên cảnh",
            "Nhãn",
            "Phim 1× ở mốc bản gốc",
            "Sáu khung canvas",
        ],
        allrows,
    )


def about(run, stem):
    return "\n\n".join(
        [
            image(run + "/screenshots/" + stem + ".png", "Khung sạch từ phim 1×"),
            image(run + "/frame-strips/" + stem + ".png", "Sáu khung lấy từ lần vẽ thật"),
            filelink(run + "/videos/" + stem + ".webm", "Xem đoạn 1×")
            + " · "
            + filelink(run + "/film.json", "Ghép PTS và khung"),
        ]
    )


def operation(opid):
    allops = rows(QA / "API_TEST_MATRIX.csv")
    pos = [r for r in allops if r["operationId"] == opid and r["actual"] == "200"]
    neg = [r for r in allops if r["operationId"] == opid and r["actual"].startswith("4")]

    def describe(r):
        path, sep, num = r["proof"].partition("#")
        return [
            r["operationId"],
            r["actor"],
            r["caseId"],
            r["expected"],
            r["actual"],
            r["dataAssertion"],
            filelink(rel(path), r["correlationId"] + " #" + num),
            r["verdict"],
        ]

    return md(
        ["Mã", "Vai", "Ca", "Cần", "Nhận", "Kiểm chứng", "Quan sát", "KQ"],
        [describe(x) for x in pos[:1] + neg[:1]],
    )


def roster():
    a = data("C04/roster", "browser.json")
    return md(
        ["Lớp", "Đã chi", "HP đội sau đợt", "HP cứ điểm", "Hoạt động hoặc quyền lợi", "Bố trí và thẻ"],
        [
            [
                t["kind"],
                t["paid"],
                str(t["units"][0]["unitHp"]) + "/" + str(t["units"][0]["unitMaxHp"]),
                t["hp"],
                t["units"][0]["actions"]
                or ", ".join(u["kind"] + " +" + str(u["amount"]) for u in t["events"]),
                " · ".join(
                    filelink("C04/roster/screenshots/" + t["kind"] + "-" + str(i) + ".png", str(i))
                    for i in (1, 2, 3)
                ),
            ]
            for t in a["waves"]
        ],
    )


def defenseScore():
    a = new if complete(chain) else got
    folder = chain if a is new else "C06/retry"
    b = a["final"]
    tx = []
    for w in b["wins"]:
        n = w["correct"]
        rows = w["waves"]
        k = sum(t * i for t, i in zip(n, [80, 120, 200]))
        d = sum((400 * i["prevented"] + i["total"]) // (2 * i["total"]) for i in rows)
        tx.append(
            [
                w["campaign"] + 1,
                "/".join(map(str, n)),
                k,
                ", ".join(str(t["prevented"]) + "/" + str(t["total"]) for t in rows),
                d,
                w["hp"],
            ]
        )
    s = b["score"]
    triple = [sum(r[j] for r in tx) for j in [2, 4]] + [(20 * sum(r[-1] for r in tx) + 3) // 6]
    assert triple == [s["knowledge"], s["defense"], s["integrity"]] and sum(triple) == s["total"]
    return (
        md(["Chiến dịch", "Đúng theo ba mức", "K", "Số chặn từng đợt", "D", "HP cứ điểm"], tx)
        + "\n\nĐếm "
        + str(sum(s["correct"]))
        + " câu đúng trong 45 ô. Lấy số câu nhân 80, 120, 200, làm tròn phần 200 × tỷ lệ chặn cho từng đợt, làm tròn 10 × HP trung bình cho I. Tính lại từ ba lần thắng bằng số nguyên cho kết quả **"
        + " + ".join(map(str, triple))
        + " = "
        + str(sum(triple))
        + "**. Trùng biên nhận "
        + filelink(folder + "/browser.json", "máy chủ")
        + ". Lượt thua và HP đội không tham gia phép cộng. Kiểm tra 7.997 riêng theo ví dụ 2.0."
    )


def phaseDesign():
    # key, title, trace rows, observed impact, acceptance conditions, development, environment, data tests, extra evidence, actions, limits, defect, independent runs
    return {
        "C00": (
            "Định vị bản gốc và tái hiện I.2",
            "T01 T14",
            "Bản đang mở ở 6174 vẫn là V2.0. Đã tái hiện đồng thời 13/13 và còn bốn giây. Bản thử 7174 tách riêng để giữ dữ liệu người dùng.",
            "Đầu vào là ứng dụng tại gốc và RC còn hoạt động. Yêu cầu nhận diện đúng hai cây tệp, đối chiếu P09, chụp trước thay đổi và chỉ ra phần trống. Không sửa dữ liệu gốc.",
            f"Gốc trùng băm P09. RC có 128 tệp. Hub 4500 trả đúng nhóm, trong khi 8088 và 9000 đã bị chiếm. Bản dựng trước sửa ở cổng thử có băm {digest('C00/build')}. Ba chế độ hiển thị HP riêng và tín hiệu chiều về còn thiếu. Đã lưu [hiện trạng](../BASELINE_AND_DELTA_VI.md), [lộ trình](../IMPLEMENTATION_PLAN_VI.md) và [cách phục hồi](../VERSIONING_AND_RECOVERY_VI.md).",
            "Chromium 148.0.7778.96. C00/reference2 dùng 1912×901 DPR 1, vùng vẽ 1530×799. C00/phone2 dùng 390×844 DPR 2. Hai lượt thật cùng ngân sách, hai câu đầu đúng tại I.2.",
            "API-HEALTH-read",
            "Health xác nhận sẵn sàng. Cần đối chiếu tệp chương trình và hub mới nhận diện phiên bản. Dòng từ chối CREATE minh họa bảo vệ ở phiên bản sau. Không kiểm quyền bằng ảnh.",
            "Đối chiếu 1.930 tệp P00–09 và 40 tài liệu. 16 cặp HTTP, 157 mã nghiệp vụ trong ma trận cũ. Bộ mini-2.2 có 674 ô, 293 lịch. Trong 170 tick I.2 cũ, cuối cùng có người đi là 138. Từ mốc 139 đến 170 chênh 3,1 giây.",
            "Mốc 133 mới 12/13. Mốc 139 đã đủ 13/13 và đồng hồ làm tròn còn 4 s. Giữ cả hai để tránh nhầm lẫn phép đo với thời điểm chụp.",
            "V1 và V2.0 tiếp tục có đường vào riêng. Bản cũ còn vấn đề hiển thị vốn có. Không gán cải tiến V2.1 cho ảnh cũ.",
            "D01 D02 D03",
            ["C00/build", "C00/art-base1", "C00/reference2", "C00/phone2", "C00/save20b", "C09/legacyhash"],
        ),
        "C01": (
            "Đổi vận tốc và lịch phòng",
            "T02",
            "Mỗi nhóm đối phương có tốc độ chuẩn hóa bằng một nửa trước đây. Năm đợt dài 36, 39, 42, 45, 48 giây.",
            "Dựa trên phép đo đường đi cũ và lịch trong contracts. Cần đúng cả 15 ô, không sinh bổ sung, đúng khoảng nửa mở, chuyển động thật nằm trong khoảng 45–55% vận tốc tham chiếu.",
            "Đã tách lịch theo phiên bản tại packages/contracts/src/defense.ts và defense-room.ts. Dùng nội suy theo quãng đường trong defense-maps.ts. Luật, đồng hồ máy chủ, thanh tiến trình và tua chia sẻ số bước. Xem [thời gian](../COMBAT_RULES_AND_TIMING_VI.md).",
            "Đo đường theo 3.000 đoạn trong Node. Đo tiếp dịch chuyển trên canvas ở Chromium và Firefox. Đổi về tọa độ thế giới, tách ra thời gian tạm dừng. Tua và mô phỏng được ghi tách khỏi lượt 1×.",
            "DEF-solo-START",
            "Chỉ máy chủ chuyển từ bố trí sang đếm ngược. Phiên phòng trước đây chốt ở 675 s, còn 2.1 tiếp tục đến 795 s. Các lệnh ở thời điểm kết thúc không còn thuộc pha cũ.",
            "271 lượt đi, 15 lần đo cùng mức bảo vệ và 21 kiểm tra phòng tập trung. 2.100 bước mỗi chiến dịch, 6.300 toàn bộ. Đạt yêu cầu tiếp xúc trong lượt thắng khi khoảng trống giữa ≤20 bước, đuôi ≤10 và có nhóm trên tuyến ít nhất 90%.",
            "Tách đuôi khỏi khoảng trống giữa trận. Số phần tử trên bản đồ vào những giây cuối giúp phát hiện kéo dài đồng hồ giả.",
            "Đường AIR đã đổi. Phép chuẩn hóa dùng cùng chiều dài. Không so sánh trực tiếp tốc độ theo pixel giữa hai cửa sổ.",
            "D01",
            ["C01/timing1", "C01/room-focused1", "C01/live", "C06/retry-check", classics],
        ),
        "C02": (
            "HP từng thực thể và kết cục xác định",
            "T04 T08",
            "Đội hình có thể bị tạm ngưng. Mất máu do đối phương độc lập với 15 thể lực sau đợt và HP cứ điểm.",
            "Bắt đầu từ lịch cố định. Kiểm tra tới hạn và trùng đòn, thay ô, giáp, chạm cuối, nguồn biến mất, kết toán đúng một lần. Thắng khi hết mọi việc, thua ngay ở 0 HP cứ điểm.",
            "Tại packages/game-rules/src/defense-combat.ts, combatStep dùng ID lần mua, đợt và số sự kiện. Áp dụng từng thay đổi theo thứ tự đã ghim. Nạn nhân bị thay thế làm hiệu ứng hết hạn. Không phát lại cú chạm khi một nguồn biến mất. Máy chủ lưu biên nhận và băm thay vì ghi theo từng bước. Phiên trước tiếp tục nhánh cũ. [Phiên bản và khôi phục](../VERSIONING_AND_RECOVERY_VI.md).",
            "Vitest dùng reducer thật với đầu vào cố định, điều khiển bước, giao dịch Firestore trên nhóm combat. Đối chứng bằng dữ liệu đã chốt và đoạn quay của bước tích hợp C03.",
            "DEF-solo-READ",
            "READ trả trạng thái thuộc người dùng và phiên bản ghim. Không có trường đầu vào tùy chỉnh HP hoặc tự báo thắng. Đã thử mã lệnh lặp và từ chối khi đổi nội dung, kiểm tra hồi sau mất ACK.",
            "9/9 kiểm tra luật tập trung, 10/10 giao dịch. Giáp tiêu hao riêng, hai lần danh nghĩa 5 trên HP 7 ghi đúng 5 và 2. Thuốc hồi tối đa 20 HP và 25 thể lực. Tập hợp miễn phí tới 35%, làm tròn lên. Cán cân 15 ô cho mỗi lần chạm chuẩn tăng 3 lên 17.",
            "Sửa cách xác minh worker. Dùng CREATE mới làm đối chứng trước khi nạp bản lưu cũ. Nhờ đó phát hiện được trường hợp endpoint sẵn sàng nhưng vẫn là mã 2.0.",
            "Tranh chấp đã thử cục bộ. Không suy rộng thời gian giao dịch sang hạ tầng khác. Bản ghi lịch sử bất biến.",
            "D03 D06",
            ["C02/controlled1", "C02/authority1", "C02/legacy2", "C03/pause-check", unit],
        ),
        "C03": (
            "Một trao đổi hai chiều trong rừng",
            "T01 T03",
            "Ở đợt đầu, khi vật màu tím chạm đội chủ lực, HP đổi 232→229. Chiều ngược lại làm nhóm đi bộ từ 32 xuống 12. Cả hai đều có nhiều vị trí trung gian.",
            "Cần hai biên nhận F3 và E7 ở cảnh cô lập rồi kiểm chứng trên lượt chơi có câu hỏi và ngân sách. Sai số chạm cho phép 4 px CSS. Mục tiêu mất HP ở khung chạm đầu tiên.",
            "DefenseField.tsx lấy hình chiếu từ luật. Máy vẽ giữ vị trí phát và tìm neo đích đã chiếu trên khung tới hạn. Phản hồi ở combat.ts và health.ts không tạo thay đổi trạng thái. Đếm lại sự kiện bằng tools/defense-v2_1/events.mjs.",
            "Chạy cảnh đo cục bộ 1540×812, sau đó rừng thật ở 1912×901 và 390×844. C03/pause tải lại cùng tình huống trên bản B 1440×900. Video 25 hình/s của trình duyệt bổ sung khung lấy trực tiếp từ canvas.",
            "DEF-solo-PAUSE",
            "Dừng qua lệnh của chủ lượt. Tick máy chủ chấp nhận có thể muộn hơn lúc nhấn. Ở lần xin dừng 12, máy chủ chốt 13 và HP 229, ổn định trước khi tiếp tục.",
            "Mỗi lượt rừng hai đợt có 104 HIT. 104/104 trên cả máy tính, điện thoại mô phỏng và bản B. Ở I.2 có đối phương 387/390 bước. Nhóm cuối xử lý ở bước 390. Hai mươi tám phản hồi HTTP của mỗi lượt forest2 và phone4 đều thành công.",
            "Lấy mẫu bằng cách gọi chụp toàn trang liên tục có thể làm chậm chính cảnh cần đo. Đã giữ nguyên điều kiện ba vị trí, dùng bản sao canvas gắn số lần vẽ và xác nhận mốc ghi phim độc lập.",
            "Số giây trên trang và WebM lệch nhau khi khởi tạo. Bấm vào số giây trong bảng để mở đoạn từ khoảng 2,2 giây trước tiếp xúc. Bản ghi đầy đủ có cả thao tác dừng.",
            "D01 D04 D12 D31",
            [
                "C03/art-ground3",
                "C03/forest2-check",
                "C03/phone4-check",
                "C03/lateF",
                "C03/lateF-check",
                "C03/lateF-sync3",
                "C03/pause",
                "C03/pause-check",
                "C03/pause-sync",
            ],
        ),
        "C04": (
            "Hình dáng, ba cấp và hỗ trợ",
            "T05 T06 J05",
            "Người chơi nhận biết cấp quân qua người đi kèm, cờ, vật dụng và chấm cấp. Có thể đọc đúng phần được hồi ngay khi tổng kết.",
            "Cần đủ mười lớp ở ba cấp và năm nhóm đối phương, mỗi loại có ảnh và dữ liệu diễn tiến. Tách bảng minh họa dựng riêng khỏi lượt mua bằng quân phí thật.",
            "Bổ sung mini-2.3, metadata tư thế, vùng neo, nhịp di chuyển và mất HP. Giữ nền, cứ điểm và bộ mini-2.2 cho phiên cũ. [Nguồn tranh](../../../apps/web/public/assets/manifests/ASSET_LICENSE_MANIFEST.md) · [Ma trận hoạt họa](../qa/UNIT_ANIMATION_MATRIX.csv).",
            "C04/roster ở 1366×768, Chromium DPR 1. Mười lượt mua từ giao diện tới cấp 3, chơi đợt, bán và thay. Bảng dựng cô lập kiểm đủ tư thế ở các cấp, gồm hỗ trợ, ngưng, hồi và biến mất.",
            "DEF-solo-UPGRADE",
            "Nâng cấp giữ tỷ lệ HP, làm tròn lên, không tự hồi quân tạm ngưng. Hoàn một nửa chi phí làm tròn xuống. Mua lại cùng chỗ nhận ID khác. Có 271 phản hồi trong hành trình roster.",
            "15 tấm mới chứa 1.452 khung, tính cả cứ điểm là 1.476. Kích thước nén mới 2.925.860 byte. Mười lịch AIR có khung trùng đã được chỉnh và quét lại. 35 hàng lớp/cấp và nhóm. Tám trường hợp nhãn hồi chồng trước sửa còn 0 sau sửa.",
            "Tách hai nhãn dương ở tổng kết sau khi thấy không đọc được đồng thời. Kết xuất đối chứng bằng mã trước sửa để bảo toàn tình huống. Đã kiểm lại mã B.",
            "Tư thế mất HP và ngưng của từng cấp dùng thêm cảnh cô lập. Không tuyên bố chơi đủ một chiến dịch cho từng cấp. Các cờ và phụ kiện khá nhỏ khi thu toàn màn hình dọc.",
            "D06 D16",
            [
                "C04/art-audit2",
                "C04/art-boards3",
                "C04/roster",
                "C04/views",
                "C04/highlights",
                "C05/art-support2",
                "C05/art-exits2",
            ],
        ),
        "C05": (
            "Tuyến bay, tiếp xúc và bóng",
            "T07",
            "Tín hiệu hướng lên kết thúc trên thân máy bay và giảm HP tại đó. Đợt II.4 có cả lượt về làm quân ta mất 13 HP.",
            "Đầu vào là lịch AIR của đợt 4–5 và bản đồ có tuyến riêng. Cần điểm chạm theo thân khi đổi hướng, quay màn, hai đối tượng bay và tín hiệu đi cả hai chiều.",
            "Tách thân khỏi bóng, đưa lớp trên không qua hành lang của bản đồ. Chiều cao, phép chiếu và vùng nhận điều khiển dùng chung phép biến đổi. Giá trị thay đổi gắn vào thực thể. Xem [thông số mỹ thuật](../ART_AND_ANIMATION_SPEC_VI.md).",
            "Chạy II.1–5, nạp lại từ bố trí rồi phát lại và tua. Chromium 390×844 DPR 2. Firefox và WebKit 1366×768 DPR 1. Tách riêng thử giảm chuyển động và chuyển góc nhìn.",
            "DEF-solo-REPLAY",
            "REPLAY lấy theo quyền sở hữu và phiên bản luật. Kiểm tra kết quả giống bản chốt. Lượt mobile và Firefox mỗi lượt ghi 65 phản hồi solo.",
            "Mỗi lượt chơi II có 472 thay đổi HP cần đối chiếu. Cả hai hướng phải đúng ID. So sai số neo với ngưỡng 4 px và kiểm tra thanh HP ở điểm chạm. Hai máy bay kiểm soát có định danh riêng.",
            "Chạm sau khi đóng bảng chọn cần đợi bố cục ổn định. Phim có thể bỏ khung khi ghi, dùng thêm dải gắn số thứ tự vẽ. Bảng cho cả đợt 4 và 5 nằm trong đánh giá hình ảnh.",
            "Chỉ có môi trường giả lập điện thoại. Không suy kết quả trình duyệt WebKit thành kết quả trên iPhone thật.",
            "D05 D12 D16 D17 D20 D21 D24 D27 D29",
            [
                "C05/art-air4",
                "C05/art-phone5",
                "C05/art-city2",
                "C05/mobile",
                "C05/mobile-check",
                "C05/mobileE-check",
                "C05/mobileF-check",
                "C05/firefoxF-check",
                "C05/webkitF2-check",
                "C05/mobile-sync",
                "C05/mobileF-sync",
                "C05/firefox-check",
                "C05/webkit-check",
            ],
        ),
        "C06": (
            "Chơi trọn lượt và lớp học",
            "T09 T10 T11 T12 T14 J02 J03 J04 J06 J08 J09 J15",
            "Đã chơi từ câu đầu đến kết quả, thua riêng từng chiến dịch và quay lại. Điểm dựa trên câu hỏi, số chặn và HP cứ điểm. Chủ phòng và máy chiếu dùng chung thời gian.",
            "Cần lượt thắng 1× đủ 45 ô, thử lại tách chương, nhiều tab, lớp 3 học viên và khán giả, hồ sơ cũ, bàn phím, phóng chữ, điện thoại và phát lại.",
            "Defense.tsx và defense.css hiển thị pha, bộ đếm mục tiêu cùng chi tiết HP và thể lực. Ở phòng, giữ cửa sổ chung khi thành viên thua hoặc kết thúc sớm. Tách chế độ xem và điều hành. [Thiết kế lớp](../CLASSROOM_VI.md).",
            "Preview 7974 cho lượt solo, dev 7973 cho slice. Lượt 15 đợt cuối chạy từ bản cài sạch F tại 7975 tạm, dùng đúng cùng API. Cả 144 tệp web tại 7974 và 7975 đã so từng byte trước khi bàn giao. Phòng riêng 8374, chủ tạo mới, ba phiên chơi và máy chiếu. Không dùng VNR202 để xác nhận lớp mới. 1440×900 cho lượt dài, 1901×908 cho slice2.",
            "DEF-solo-RETRY",
            "Máy chủ nhận lại cùng lệnh sau mất phản hồi. Chỉ có một lần thay đổi. Phiên thứ hai giữ tick 38. Đối chiếu thứ tự trạng thái và xuất báo cáo trong [kiểm tra lớp](CLASSROOM_AND_LOAD_VI.md).",
            "Lượt có thử lại ghi 252 phản hồi và 1.215 HIT, trong đó 291 lần giảm HP đội. Ba thất bại được loại khỏi phép tính điểm. 21 bước bàn phím. Sáu lần kiểm tra axe không phát hiện vi phạm trong phạm vi đã quét.",
            "Chỉ đánh giá lệnh bằng trạng thái máy chủ chấp nhận. Dùng thêm hai tab, thử lệnh trùng và kiểm tra lịch sử qua nhiều phiên để tránh chỉ dựa vào ảnh.",
            "Phép quét tự động chưa đánh giá trải nghiệm của người dùng công cụ hỗ trợ. Không có lớp học với học sinh thật. Tệp xuất thuộc dữ liệu mẫu.",
            "D03 D07 D10 D12 D25 D28",
            [
                "C06/retry",
                "C06/retry-check",
                "C06/controls",
                "C06/resilience",
                "C06/multitab",
                "C06/slice2",
                room,
                roomff,
                roomwk,
                chain,
                chain + "-check",
            ],
        ),
        "C08": (
            "Cân bằng, độ ổn định và sức tải",
            "T15 J11 J12",
            "Ba cấu hình không ghi đạt trung vị mục tiêu. Ghi hình làm tăng chi phí. Cần xem riêng các lượt tranh tài nguyên và từng kích thước phòng.",
            "Yêu cầu kiểm tra 4.800 lần trong lô chốt, 5 lần lạnh và 5 lần ấm mỗi cỡ, dọn cảnh, xác thực từng học viên, 795 giây thật và đối soát đầy đủ.",
            "Cân đối tần suất, nhóm cuối, HP đội và giới hạn hoạt động. Tái sử dụng phần tử và giảm chi tiết phụ khi cần. Thống kê trực tiếp số lần vẽ. Không thay thời gian phòng theo tải.",
            "Mô phỏng bốn lô bằng reducer không đợi. Đợt III.5 dựng lại từ dữ liệu thật trên Chromium. Cấu hình thấp 390×844 DPR 2 CPU 3×. Hai cấu hình DPR 1 ở 1440×900 và 1912×901. Tải qua 7374 bằng các tài khoản độc lập.",
            "API-DEF-class",
            "Giới hạn đo riêng là 500 ms HTTP, 2.000 ms RTDB, 5.000 ms phục hồi tại p95. Yêu cầu đủ số cập nhật cuối, 0 lỗi máy chủ bất ngờ. Người dùng logic không phải số cửa sổ mở.",
            "Lô cuối 3.159 đầu vào khác nhau, thắng 2.331 lần, 472 lượt thắng dù câu đầu sai. 1.068 lần đối chiếu trong nhóm đo đầu tiên. Chốt 30 mẫu trên F theo [phạm vi cập nhật](../../../artifacts/qa/defense-v2_1/C09/scopeF/scope.json). Tách riêng [lỗi ghi ở cỡ tham chiếu](../../../artifacts/qa/defense-v2_1/C08/art-perf6/run.json) và số liệu khi không quay. 13 chu kỳ vào ra. Đọc [các bảng đầy đủ](BALANCE_TIMING_AND_PERFORMANCE_VI.md)."
            + "\n\n"
            + portrait_stats(),
            "Sau khi thấy p95 cao khi máy phải chia RAM, đã tách lịch, giữ nguyên thất bại. Mọi con số trung vị chỉ dùng cho cùng điều kiện.",
            "Máy có thể chậm khi cùng lúc quay, xây dựng và chạy nhiều giả lập. Cần xem dải khung và vết công việc dài khi đánh giá độ mượt.",
            "D09 D13 D17 D19 D20 D21 D24 D32 D33",
            [
                "C08/pilot",
                "C08/trial2",
                "C08/finalbalance",
                "C08/series",
                "C08/art-life1",
                "C08/art-perf1",
                "C08/art-analysis1",
                "C08/art-analysis2",
                "C08/art-perf3",
                "C08/art-analysis3",
                "C08/art-perf4",
                "C08/art-analysis4",
                layout_run,
                "C08/art-analysis5",
                "C08/art-perf6",
                "C08/art-analysis6",
                "C08/art-perf8",
                "C09/scopeF",
                *loads,
            ],
        ),
        "C09": (
            "Dựng sạch, đối chiếu và bàn giao",
            "T16 J13",
            "Người chơi mở cổng 7974. Cổng 6174 dành cho bản lưu V2.0 khi chạy riêng. Tại lần kiểm cuối chỉ khởi động nhóm play21 sau khi xác nhận cổng trống.",
            "Bằng chứng chính phải có trên ứng viên chốt. Kiểm tra cài từ khóa, băm mã và tệp phục vụ, sao lưu, nhập kiểm chứng, quyền truy cập và báo cáo. Không thay cổng của bản gốc.",
            "Đối chiếu gốc với play21 và mirror bằng source.json và build.json, kể cả biến đổi project ID và cổng. Từ A sang B chỉ đổi nhãn dương khi SETTLE. Từ B sang C dành lề riêng cho camera khi phát lại trên máy dọc. D đưa cả màn hình nhỏ và ngang vào diện này, đổi thứ tự xếp chữ khi có đội tạm ngưng. [Cách mở, dừng, kiểm cổng](../LOCAL_OPERATIONS_VI.md).",
            "Nhóm demo-ht-play21 dev 7973, preview 7974, hub 11401. Lượt đủ ba chương trên đối chứng F dùng cổng 7975 tạm, chung giả lập. Chỉ chuyển 7974 sau khi các lượt cũ đã dừng. Phục hồi bằng nhóm riêng khi cụm nguồn đã đóng. Lượt mới vào bằng khách, tải lại, kiểm ảnh, máy chủ, lịch sử và bản phát lại.",
            "DEF-solo-CREATE",
            "Health, hai phụ thuộc khởi động, danh mục mini-2.3 và bộ phiên bản khi tạo lượt phải khớp. Kiểm bốn băm trước và sau xuất nhập, giữ tệp tài khoản ngoài thư mục bằng chứng.",
            "145 tệp dựng lại giống hệt. Tải và đối chiếu từng byte của 144 tệp web qua cổng 7974. Mô-đun Functions đối chiếu trên đĩa và kiểm qua HTTP. Mã kiểm 2.0 cũ và kiểm điểm 7.997 vẫn có ca riêng. Kiểm bằng chứng ngoài thư mục chạy để không tự băm.",
            "Ghim một địa chỉ chơi rõ ràng. Người đang dùng 6174 sẽ không tự nhảy sang bản mới. Đã ghi cách phân biệt bằng phiên bản trong Tùy chỉnh và kiểm tra cả hai đầu ứng dụng. Sau gián đoạn phiên kiểm, đã xác minh cổng trống, khôi phục riêng dữ liệu play21 từ bản xuất trước khi chuyển B sang C, so tệp tài khoản rồi kiểm lại preview và dev. Các phiên mẫu sau thời điểm xuất có thể chỉ còn trong hồ sơ. Không ghi đè dữ liệu cũ.",
            "Từ C sang D đổi bố cục phát lại và nhãn ngưng. Từ D sang E xử lý chậm xác nhận kết quả và chữ gần mép. F chỉ chỉnh độ tương phản cảnh báo. Có bản xuất riêng trước đổi và sau chạy. Ứng dụng ở loopback và dùng dữ liệu minh họa. Trước khi dừng cần xuất dữ liệu cá nhân phát sinh. Tệp sao lưu và tài khoản để riêng. Còn cảnh báo kích thước gói từ Vite.",
            "D03 D08 D15 D17 D18 D19 D20 D21 D22 D23 D25 D26 D28 D30 D31 D32 D33",
            [
                "C09/profile",
                "C09/cleanOriginF",
                "C09/mirrorF",
                "C09/buildF",
                "C09/healthF",
                "C09/canonicalF",
                "C09/prepare2",
                "C09/export",
                "C09/restored",
                "C09/restoreexport",
                "C09/legacyhash",
                "C09/verifyV1b",
                "C09/resumedC",
                "C09/playbackupE",
                "C09/playbackupC",
                "C09/playbackupD",
                "C03/lateF",
                "C03/lateF-check",
                "C07/recoverE2",
                "C09/launchF",
                "C07/reconcileF2",
                "C09/backupFinal",
                chain,
                chain + "-check",
            ],
        ),
    }


def fixture(r):
    a = data(r, "results.json")
    return md(
        ["ID", "Nguồn", "Nhận", "Phát", "Chạm", "Lần vẽ", "Ký hiệu", "Luật và quan sát", "Phim kiểm soát"],
        [
            [
                e["id"],
                e["source"],
                e["recipient"],
                e["launchTick"],
                e["resolveTick"],
                filelink(r + "/" + s["path"], str(s["draw"])),
                e["visual"],
                str(e["before"]) + "→" + str(e["after"]),
                filelink(video(r), "Xem"),
            ]
            for e in a["run"]["events"]
            for s in a["media"]
            if s.get("tick") == e["resolveTick"]
        ],
    )


def combatProof(phase):
    if phase == "C00":
        return (
            "Mốc trước thay đổi chỉ kiểm tái hiện. Chưa có HP đội hoặc biên nhận giao tranh theo luật mới ở 2.0.\n\n"
            + image(oldstill, "I.2, 13/13 và còn bốn giây")
            + "\n\n"
            + filelink(video("C00/reference2"), "Rừng trước sửa 1×")
            + " · "
            + filelink("C00/phone2/screenshots/c1-w2-active-139.png", "Màn hình dọc")
        )
    if phase == "C01":
        return (
            "Thay đổi lịch có thể đo bằng số bước. Dùng hồi quy sau tích hợp để nhìn thấy trạng thái thật tại mốc 139 và 389.\n\n"
            + image(ownstill, "Bản B, tick 139 trên canvas")
            + "\n\n"
            + filelink(ground + "/screenshots/c1-w2-tick-389.png", "Mốc 389")
            + " · "
            + filelink(video(ground), "Phim 1×")
            + "\n\n"
            + evtTable(firstr)
        )
    if phase == "C02":
        return (
            "Luật không phụ thuộc máy vẽ. Bảng trên cảnh kiểm soát dùng đúng hai ID. Ảnh và phim tiếp theo là hồi quy trên giao diện đã tích hợp.\n\n"
            + fixture("C03/art-ground3")
            + "\n\n"
            + evtTable(firstr)
            + "\n\n"
            + about(firstr, "c1-w1-FOOT")
        )
    if phase == "C03":
        return (
            fixture("C03/art-ground3")
            + "\n\n"
            + evtTable(firstr)
            + "\n\n"
            + about(firstr, "c1-w1-REGULAR")
            + "\n\nKiểm lại cổng 7974 ở F\n\n"
            + evtTable("C03/lateF-sync3")
            + "\n\n"
            + filelink(ground + "-check/comparison.json", "Tất cả sự kiện, vị trí và thay đổi HP")
        )
    if phase == "C04":
        return (
            roster()
            + "\n\n"
            + image("C04/views/level-1.png", "Vùng chọn và thẻ của 15 cấu hình thật")
            + "\n\n"
            + filelink("C04/views/level-0.png", "15 cấu hình còn lại")
            + " · "
            + filelink(video("C04/roster"), "Mười lượt 1×")
            + " · "
            + " · ".join(
                filelink("C04/highlights/videos/" + s + ".webm", s)
                for s in ("LOGISTICS", "MEDICAL", "ENGINEERS")
            )
            + "\n\n"
            + evtTable(firstr)
        )
    if phase == "C05":
        return (
            fixture("C05/art-air4")
            + "\n\n"
            + evtTable(up)
            + "\n\n"
            + about(up, "c2-w4-AIR_GUARD")
            + "\n\nKiểm lại cổng 7974 ở F\n\n"
            + evtTable("C05/mobileF-sync")
            + "\n\n"
            + filelink(hand + "-check/comparison.json", "Vị trí, bóng và thanh trong năm đợt")
        )
    if phase == "C06":
        return (
            defenseScore()
            + "\n\n"
            + image("C06/retry/screenshots/c3-w5-result.png", "Thắng chương III sau thử lại")
            + "\n\n"
            + filelink(video("C06/retry"), "Bản ghi có ba thất bại")
            + " · "
            + filelink("C04/highlights/videos/loss-retry.webm", "Mất cứ điểm và thử lại")
            + " · "
            + filelink(video(room), "Phòng 1×")
            + "\n\n"
            + evtTable(up)
        )
    if phase == "C08":
        return (
            "Đo tác động hiển thị riêng, xem [thống kê chi phí](../ART_AND_ANIMATION_SPEC_VI.md). Dải dưới là hồi quy máy dọc 1×, không dùng để chấm FPS khi không quay.\n\n"
            + evtTable(up)
            + "\n\n"
            + image(up + "/frame-strips/c2-w5-AIR.png", "Đợt 5 chiều về")
        )
    return (
        "Bước cài lại không đổi luật hoặc tranh. Ảnh bên dưới kiểm bước 139 ở lượt đủ 15 đợt. Dải hành động từng khung bên trên lấy từ ca rừng ở bản B, cùng bộ quy tắc.\n\n"
        + evtTable(firstr)
        + "\n\n"
        + show(chain + "/screenshots/c1-w2-tick-139.png", "Trạng thái I.2 tại bước 139")
        + "\n\n"
        + filelink(video(ground), "Rừng 1× bản B")
        + (" · " + filelink(video(chain), "Lượt cuối 1×") if video(chain) else "")
    )


def linkrun(run):
    return filelink(run + "/run.json", run) if (OUT / run / "run.json").exists() else (run or "chưa ghi")


def runlist(runs):
    rr = []
    for r in dict.fromkeys(runs):
        if not r:
            continue
        m = data(r)
        cmd = m.get("command") or m.get("operation") or "Chưa thu được lệnh"
        if isinstance(cmd, list):
            cmd = " ".join(cmd)
        parts = []
        for n, label in [
            ("command.log", "Nhật ký"),
            ("run.json", "Thông số"),
            ("browser.json", "Trình duyệt"),
            ("comparison.json", "Đối chiếu"),
            ("motion.json", "Vận tốc"),
            ("results.json", "Kiểm tra"),
            ("tests.json", "Kiểm tra"),
            ("film.json", "Hình"),
            ("evidence-index.json", "Sổ tệp"),
            ("SHA256SUMS.txt", "SHA"),
        ]:
            if (OUT / r / n).exists():
                parts.append(filelink(r + "/" + n, label))
        rr.append(
            [
                r,
                "\u0060" + cmd + "\u0060",
                m.get("exitCode", "không ghi"),
                m.get("status", passedProof([r])),
                " · ".join(parts),
            ]
        )
    return md(["Lượt", "Lệnh đã gọi", "Mã thoát", "Kết quả lệnh", "Tệp"], rr)


guide = "Tài liệu tham chiếu cấu trúc và nguyên tắc của ISO/IEC/IEEE 29148, ISO/IEC/IEEE 29119, ISO/IEC 25010, Scrum, WCAG và OWASP. Codex lập và tự kiểm kỹ thuật. Chưa có kiểm thử người dùng độc lập, chứng nhận hoặc phê duyệt chính thức."
machine = (
    "Windows 11 10.0.26300, i7-12700H, 20 luồng. Hệ điều hành nhận Intel Iris Xe và RTX 3050 Laptop. Chưa xác định GPU được trình duyệt chọn. Node 22.20.0, pnpm 11.1.3, JDK 21, Python 3.13.7. "
    + filelink("C09/profile/command.log", "Thông tin máy")
    + ". Firebase Auth, Functions, Firestore, RTDB và Storage giả lập cục bộ, danh tính demo tách theo nhóm."
)


def doc(name, title, sections):
    assert len(sections) == 15
    write(
        name,
        "# "
        + title
        + "\n\n"
        + "\n\n".join("## " + h + "\n\n" + s.strip() for h, s in zip(headings, sections)),
    )


def outcome(cases):
    return "PASS" if cases and all(x["status"] in ["PASS", "N/A"] for x in cases) else "PARTIAL"


def caseboard(cc):
    return md(
        ["Mã", "Vai và dữ liệu", "Yêu cầu", "Quan sát", "Trạng thái", "Bằng chứng"],
        [
            [
                c["id"],
                c["actor"] + " · " + c["input"],
                c["expected"],
                c["observed"],
                c["status"],
                " · ".join(linkrun(d) for d in c["run"].split("|") if d),
            ]
            for c in cc
        ],
    )


def tracking(cc):
    return md(
        ["ID", "Nơi xử lý", "Kiểm tra", "Lượt liên quan", "Lỗi", "Kết luận"],
        [
            [
                c["id"],
                "[" + c["source"] + "](../../../" + c["source"].split("#")[0] + ")",
                c["test"],
                ", ".join(c["run"].split("|")),
                c["defects"] or "—",
                c["status"],
            ]
            for c in cc
        ],
    )


def bugs(dd):
    return md(
        ["Mã", "Mức", "Tái hiện", "Xử lý", "Trước", "Kiểm lại", "KQ", "Lưu ý"],
        [
            [
                d["id"],
                d["severity"],
                d["reproduction"],
                d["resolution"],
                " · ".join(linkrun(n) for n in d["before"].split("|")),
                " · ".join(linkrun(n) for n in d["retest"].split("|") if n) or "Hoãn",
                d["status"],
                d["limit"],
            ]
            for d in dd
        ],
    )


def tag(p):
    return f"HSG-COMBAT-021-{p} · lần 1 · {today} · UTC+07\n\n" + guide


pins = f"""Nguồn trước đổi {data("C00/source", "source.json")["sum"]}. RC lịch sử {old}. Mẫu A {first}. Mẫu B {digest("C09/finalbuild")}. Mẫu C {digest("C09/buildC")}. Mẫu D {digest("C09/buildD")}. Mẫu E {digest("C09/buildE")}. Bản chốt F {build}. Băm tập nguồn tại đồng bộ F {snap["sum"]}. Xem {filelink("C09/buildF/source.json", "từng tệp và phép thay cổng")} và {filelink("C09/mirrorF/bundle.json", "bản dựng đối chứng")}. Hai tệp khác giữa A và B là combat.ts và health.ts, ở phần xếp nhãn hồi phục lúc SETTLE. C chỉ thêm CSS trong defense.css dành riêng bản ghi 2.1 khi dựng máy dọc hẹp. D bổ sung bố cục phát lại ở 320×568 và 844×390, vẽ các thanh trước khi xếp nhãn Tạm ngưng để không bị che. Thay đổi nằm trong defense.css, health.ts và combat.ts. E chỉnh ba tệp Defense.tsx, defense.css và health.ts. Hiện xác nhận khi chốt đợt, mở lại đường đồng bộ khi lỗi và dời chữ khi nhiều số gần rìa. Dùng cùng đồng hồ, phép tính HP, đường bay, giao dịch, nội dung và dữ liệu. F chỉ đổi màu chữ cảnh báo khi chờ kết quả trong defense.css. Ảnh A–E chứng minh các hành vi tương ứng ở phiên bản ghi trong sổ. Kiểm lại trên F bằng toàn trận 1×, lớp hình, lần phát lại và lượt đo hiệu năng mới. Các lượt kiểm trên máy chủ riêng có mã dựng theo cổng riêng."""


def cover():
    return (
        f"V8 đo {pc(tests['numPassedTests'], tests['numTotalTests'])} kiểm tra đạt. Ngưỡng tổng 90% câu lệnh, hàm và dòng, 85% nhánh. {len(cov['critical'])} mô-đun quan trọng cần ≥95% từng chỉ số. Có {len(cov['failures'])} lỗi ngưỡng. {filelink(unit + '/package-coverage.json', 'Số liệu theo mô-đun')} · [Giải thích phạm vi và phần chưa phủ](C07_ACCEPTANCE_VI.md). Tỷ lệ theo gói có thể dưới ngưỡng tổng. Tỷ lệ là số đếm chia tổng làm tròn hai chữ số.\n\n"
        + coverage
    )


amendment = "Theo cập nhật C09, bản F được xét theo chức năng và 30 lượt không quay. D32 ghi hình 1912×901 đạt 42,95 hình/s, FAIL ở chế độ ghi. D33 hai khung chồng số giáp và HP khi xe mờ đi, DEFERRED. Giữ nguyên dữ liệu, không coi hai mục này là đạt. Phim, kiểm từng khung và ảnh bổ sung là tài liệu tham chiếu. [Phạm vi](../../../artifacts/qa/defense-v2_1/C09/scopeF/scope.json) · [Giới hạn](../ART_AND_ANIMATION_SPEC_VI.md)."


def byphase(cs, ds, overall):
    for p, args in phaseDesign().items():
        title, ids, desc, scope, impl, env, opid, apiwords, numbers, learn, limits, issues, runs = args
        cc = [cs[t] for t in ids.split()]
        dd = [d for d in ds if d["id"] in issues.split()]
        verdict = outcome(cc)
        if p == "C09":
            verdict = overall
        elif p == "C08" and (not green("C08/art-analysis2") or not green("C08/finalbalance")):
            verdict = "PARTIAL"
        if not final and verdict == "PASS" and p in ["C03", "C04", "C05", "C06", "C08", "C09"]:
            verdict = "PARTIAL"
        if p in ("C08", "C09"):
            limits += " " + amendment
        extra = ""
        if p == "C01":
            extra = encounter()
        if p == "C08":
            extra = ptable() + "\n\n" + observer_cost() + "\n\n" + rtable()
        if p == "C06":
            extra = defenseScore()
        if p == "C09":
            extra = cover()
        met = (
            "Tổng hợp ca đóng góp cho "
            + p
            + ". Những ca xuất hiện ở nhiều pha chỉ cộng một lần trong báo cáo toàn hệ thống. "
            + tally(c["status"] for c in cc)
        )
        apirows = operation(opid)
        if p == "C00":
            apirows += "\n\n" + operation("DEF-solo-CREATE")
        doc(
            p + "_ACCEPTANCE_VI",
            "HSG-COMBAT-021 · " + p + " · " + title,
            [
                tag(p) + "\n\n" + pins,
                "**" + verdict + "** · " + desc + " " + limits.split(".")[0] + ".",
                ids
                + " · "
                + scope
                + " Ngoài phạm vi có môi trường công khai, dữ liệu thật và phát hành từ xa.",
                impl,
                env + " " + machine,
                caseboard(cc) + "\n\n" + met,
                apiwords
                + "\n\n"
                + apirows
                + "\n\n[Ma trận API có ID yêu cầu](../qa/API_TEST_MATRIX.csv) · [Kiểm quyền](../qa/PERMISSION_MATRIX.csv). Các ví dụ API lấy từ hồi quy C07. Mã trạng thái được đối chiếu với vai trò và tác dụng trên dữ liệu.",
                numbers
                + "\n\n"
                + extra
                + "\n\n[Chỉ số V8 theo gói](C07_ACCEPTANCE_VI.md) · [Độ trễ, cỡ mẫu, phân vị và trường hợp chậm nhất](BALANCE_TIMING_AND_PERFORMANCE_VI.md).",
                combatProof(p),
                bugs(dd),
                tracking(cc)
                + "\n\n[Liên kết ca, lệnh và tệp bằng chứng](../qa/REQUIREMENTS_TRACEABILITY_MATRIX.csv).",
                learn
                + " Các điều chỉnh dựa trên quan sát kỹ thuật. Chưa thu phản hồi từ người chơi bên ngoài.",
                limits
                + " Chưa thử trên thiết bị cầm tay vật lý. Khi thay đổi mã phụ thuộc cần chạy lại các ca tương ứng với ID mới.",
                "**"
                + verdict
                + "** · "
                + (
                    "Các phép kiểm thuộc phạm vi này đạt cho phần bắt buộc của bản cục bộ. Xem riêng các giới hạn ở mục 13."
                    if verdict == "PASS"
                    else "Còn bước kiểm chưa xong hoặc cần xem lại. Kết quả từng lần vẫn được giữ ở mục 6, 10 và trong sổ bằng chứng."
                )
                + " Đây là tự đánh giá kỹ thuật cục bộ.",
                runlist(runs)
                + "\n\n[Chỉ mục chung](FINAL_QA_AND_EVIDENCE_INDEX_VI.md) · [Nhận xét khung và video](COMBAT_VISUAL_REVIEW_VI.md) · [Danh sách ảnh và SHA-256](../qa/VISUAL_EVIDENCE_REGISTER.csv).",
            ],
        )


def pathname(r):
    return (OUT / r).as_posix()


def mandatory():
    mm = [
        *portrait_media(),
        oldstill,
        newstill,
        ownstill,
        "C00/phone2/screenshots/c1-w2-active-139.png",
        "C03/phone4-film/screenshots/c1-w2-active-139.png",
        ground + "/screenshots/c1-w2-tick-389.png",
    ]
    mm += [
        "C03/lateF/screenshots/confirming.png",
        "C03/lateF/screenshots/late-read.png",
        "C03/lateF/screenshots/recovered.png",
        "C08/art-perf7/screenshots/replay-320x568-320.png",
        "C08/art-perf7/screenshots/replay-844x390-419.png",
        chain + "/screenshots/c3-w5-dense.png",
    ]
    mm += [
        "C04/views/level-0.png",
        "C04/views/level-1.png",
        "C06/retry/screenshots/c3-w5-result.png",
        "C05/art-camera4/screenshots/camera-current.png",
        "C03/preimpact/screenshots/inspect-enemy.png",
    ]
    mm += [
        "C04/roster/screenshots/" + k["kind"] + "-" + str(i) + ".png"
        for k in data("C04/roster", "browser.json")["waves"]
        for i in (1, 2, 3)
    ]
    mm += [
        "C04/highlights/videos/" + s + ".webm" for s in ["loss-retry", "LOGISTICS", "MEDICAL", "ENGINEERS"]
    ]
    mm += [
        chain + "/screenshots/" + s + ".png"
        for s in [
            "c1-w2-tick-139",
            "c2-w2-critical",
            "c2-w2-disabled",
            "c2-w3-board",
            "c3-w5-cross",
            "c3-w5-result",
        ]
    ]
    for r in [
        "C00/reference2",
        "C00/phone2",
        "C03/preimpact",
        "C09/chain",
        "C09/chainC",
        "C05/mobileE",
        "C05/mobileF",
        "C05/firefoxF",
        "C05/webkitF2",
        "C03/lateF",
        initial,
        "C03/phone4",
        ground,
        hand,
        fire,
        safari,
        chain,
        "C04/roster",
        "C06/retry",
        room,
        roomff,
        roomwk,
    ]:
        mm.append(video(r) or r + "/videos/missing.webm")
    for r in [firstr, up, "C05/firefox-sync", "C03/lateF-sync3", "C05/mobileF-sync"]:
        for stem in (
            ["c1-w1-FOOT", "c1-w1-REGULAR"]
            if r in (firstr, "C03/lateF-sync3")
            else ["c2-w4-AIR_GUARD", "c2-w4-AIR", "c2-w5-AIR_GUARD", "c2-w5-AIR"]
        ):
            mm.extend([r + "/frame-strips/" + stem + ".png", r + "/videos/" + stem + ".webm"])
    mm.extend(
        [
            "C03/lateF-sync3/screenshots/c1-w1-FOOT.png",
            "C03/lateF-sync3/screenshots/c1-w1-REGULAR.png",
            "C05/mobileF-sync/screenshots/c2-w4-AIR_GUARD.png",
            "C05/mobileF-sync/screenshots/c2-w4-AIR.png",
            firstr + "/screenshots/c1-w1-FOOT.png",
            up + "/screenshots/c2-w4-AIR_GUARD.png",
            up + "/screenshots/c2-w4-AIR.png",
            "C05/firefox-sync/screenshots/c2-w4-AIR_GUARD.png",
        ]
    )
    for name in ["host-create", "host-paused", "projector-watch", "host-report", "host-archived"]:
        mm.append(room + "/screenshots/" + name + ".png")
    for r, count in [
        ("C04/art-audit2", 15),
        ("C04/art-boards3", 24),
        ("C03/art-ground3", 9),
        ("C05/art-air4", 10),
        ("C05/art-exits2", 12),
        ("C05/art-phone5", 10),
        ("C05/art-support2", 1),
        ("C05/art-webkit3", 10),
        ("C05/art-firefox3", 10),
    ]:
        rr = data(r, "reviews.json")
        assert len(rr) >= count, r
        mm.extend(rel(x["path"]) for x in rr)
    return sorted(set(pathname(x) for x in mm))


def show(p, caption=""):
    return image(p, caption or p) if (OUT / p).is_file() else "Đang chờ ảnh " + p


def webkit_comparison():
    result = []
    for run in ("C05/webkitF", "C05/webkitF2"):
        detail = data(run + "-check", "comparison.json")
        for w in detail.get("waves", []):
            name = "combat-events/" + w["tag"] + "-frames.json"
            frames = data(run, name)
            dt = [b["epoch"] - a["epoch"] for a, b in zip(frames, frames[1:])]
            hits = [e for e in detail["events"] if e["tag"] == w["tag"]]
            result.append(
                [
                    filelink(run + "/" + name, run + " · " + w["tag"]),
                    len(frames),
                    speed(st.median(dt)),
                    max(dt),
                    len(hits),
                    sum("travel" in e["flags"] for e in hits),
                    sum(bool(set(e["flags"]) - {"travel"}) for e in hits),
                ]
            )
    return md(["Lượt và đợt", "Mẫu", "Giữa mẫu p50 ms", "Max ms", "HIT", "Thiếu vị trí", "Lỗi khác"], result)


def visual(mm):
    vmap = {m["path"]: m for m in media}
    choices = [vmap[x] for x in mm if x in vmap]
    films = [m for m in choices if m["path"].endswith((".webm", ".mp4"))]
    frames = (
        md(
            ["Ca", "Bản ghi", "Mốc đã xem, s", "Nhận xét", "Đánh giá"],
            [
                [m["case"], filelink(rel(m["path"]), m["id"]), m["seconds"], m["note"], m["status"]]
                for m in films
            ],
        )
        if films
        else "Đang chờ tổng hợp nhận xét."
    )
    sky = ""
    if (OUT / "C05/firefox-sync/film.json").is_file():
        sky = evtTable("C05/firefox-sync") + "\n\n" + about("C05/firefox-sync", "c2-w4-AIR_GUARD")
    checks = []
    for r in [
        initial,
        "C03/phone4",
        ground,
        "C03/preimpact",
        hand,
        fire,
        safari,
        "C06/retry",
        "C09/chain",
        "C09/chainC",
        "C09/chainD",
        "C09/chainE",
        "C05/mobileE",
        "C03/lateE",
        "C03/lateF",
        "C05/mobileF",
        "C05/firefoxF",
        "C05/webkitF",
        "C05/webkitF2",
        chain,
    ]:
        detail = data(r + "-check", "comparison.json")
        if not detail.get("events"):
            continue
        bb = data(r, "browser.json")
        es = detail["events"]
        checks.append(
            [
                filelink(r + "-check/comparison.json", r),
                bb["browser"],
                " × ".join(map(str, bb["viewport"])),
                bb["dpr"],
                len(es),
                sum(t["pool"] == "unitHp" for t in es),
                max(t.get("px", 0) or 0 for t in es),
                sum(t["observed"] != t["resolveTick"] for t in es if t.get("observed") is not None),
                len(detail["issues"]),
                "PASS" if eq(r) else "FAIL",
            ]
        )
    totals = md(
        [
            "Lượt",
            "Trình duyệt",
            "Kích cỡ CSS",
            "DPR",
            "HIT",
            "Vào đội",
            "Lệch lớn nhất px",
            "Khác tick",
            "Lỗi",
            "KQ",
        ],
        checks,
    )
    write(
        "COMBAT_VISUAL_REVIEW_VI",
        f"""# Đối chiếu hành động, biến động HP và hình ảnh

{tag("VIS")}

{pins}

## Hai ảnh tại cùng mốc I.2

Cùng tuyến, cùng đội và hai câu đúng ở đợt hai. Ảnh rộng 1912×901, DPR 1. Ở V2.0 còn 4 s, đã cản hết 13/13, vẫn ghi đang phòng thủ. Ảnh lấy từ video V2.1 gần mốc 139 hiện 25 s và vẫn có đoàn trên đường. Số −34 HP gộp 7 ở bước 138 với 27 ở bước 142. Mục mới nhất bên phải ghi −27 HP và còn 5. Thanh chính đã cập nhật, không cộng hai lần.

{image(oldstill, "Trước, lịch 17 giây")}

{image(newstill, "Sau, lịch 39 giây")}

Nguồn {filelink(video("C00/reference2"), "2.0 ở 7174")} và {filelink(video(initial), "2.1 bản A tại 7974")}. Mốc chụp trong video có sai số. Đối chứng 1440×900 bản B là canvas đúng bước 139, lần vẽ 3117, HUD ghi 26 s, 1 đang đi, 5 đã cản, 0 lọt, HP Dân quân 125/141, Chủ lực 236/280 và Xe tăng 230/230. Xem {filelink("C03/pause/browser.json", "exact và HUD")} và {filelink("C03/pause/screenshots/c1-w2-tick-389.png", "bước 389")}. So trên máy dọc 390×844 DPR 2 bằng {filelink("C00/phone2/screenshots/c1-w2-active-139.png", "ảnh trước")} và {filelink("C03/phone4-film/screenshots/c1-w2-active-139.png", "ảnh sau")}. Vùng vẽ hẹp tự xoay, phím thao tác ở ngoài đường đi.

{image(ownstill, "Ảnh canvas đúng mốc 139")}

## Kiểm tra từng thời điểm

Các lượt 1× dùng trình duyệt thật với dữ liệu mẫu. [Chương trình đối chiếu](../../../tools/defense-v2_1/events.mjs) chạy lại một bước mỗi lần từ ảnh đếm ngược của API, so sổ tích lũy, kết toán, HP, biến động, người nhận và số trên giao diện. Với mỗi ID, so nguồn và đích, thời điểm bay, không trừ sớm, kiểm tra khung trước, neo trên thân, số thực trừ và nhãn. Sai số cho phép 4 px CSS. Sự kiện nhóm dùng một vật chung. Vị trí cuối không lấy điểm chân hoặc bóng làm đích trên không. Sổ có cả trường hợp ứng dụng gộp nhãn. Cột khác tick đếm lần nhìn thấy ở bước hiển thị khác mốc luật. So với khung đủ điều kiện đầu tiên và kiểm tra tổng thay đổi khi gộp.

{totals}

Đây là số lần kiểm theo mỗi lượt, không cộng các lần phát lại thành tình huống khác nhau. Mỗi dải dưới có sáu cột từ trước khi phát tới khung sau va chạm. Cột thứ năm vừa là chạm vừa là HP mới. Dòng dưới dải ghi thời gian thu mẫu trang, số lần vẽ và HP tại điểm đang phóng to. Ở đầu dải là HP nguồn. Cột luật và trên cảnh trong bảng đều nói về HP đích. Số giây trong bảng là PTS ở bản phim đầy đủ, liên kết dẫn tới trích đoạn có lần chạm gần 2,2 giây. Thời gian ước lượng và sai khác điểm ảnh nằm trong film.json. Thời gian đo khung hình của trang và PTS của tệp không có một độ lệch cố định.

### D29 · WebKit khi quay đồng thời và khi chạy riêng

Cùng WebKit 26.4, 1366×768, DPR 1, cùng 5 đợt và bản dựng. {filelink(video("C05/webkitF"), "Lượt thứ nhất")} chạy cùng phim Chromium trên cổng 7975. {filelink(video("C05/webkitF2"), "Lượt sau")} chạy riêng trên 7974. Hai cổng trả cùng 144 tệp. Đếm các lần chỉ thấy dưới ba vị trí khác nhau của vật đang bay đối với hiệu ứng riêng. Các khoảng dưới đây tính từ mẫu của trình ghi giao tranh, không thay cho phép đo tốc độ vẽ không quay ở C08. Chênh lệch tải là yếu tố cần lưu ý khi tái lập, chưa đủ để quy nguyên nhân riêng cho trình duyệt.

{webkit_comparison()}

## Kiểm lại trên bản giao F

D31 · Chọn ảnh đầu tiên theo điểm ảnh cục bộ đã lấy nhầm lần trừ sau có cùng hình, HUD còn 226. Sau khi xem [12 mốc của phim](../../../artifacts/qa/defense-v2_1/C09/view14/samples.json), giới hạn thời gian và kiểm tra HUD, dùng khung sạch 255 (229 HP) và 275 (đối phương còn 12 HP). Đã giữ [lần cắt đầu](../../../artifacts/qa/defense-v2_1/C03/lateF-sync/film.json) và [lần lấy sớm một khung](../../../artifacts/qa/defense-v2_1/C03/lateF-sync2/film.json) cho chẩn đoán. Mốc, số thứ tự khung và mã sự kiện của sáu ảnh canvas không đổi.

Xem [toàn bộ chuỗi F 1×](../../../artifacts/qa/defense-v2_1/C09/chainF/browser.json) và {filelink(video(chain), "phim 15 đợt") if video(chain) else "đang ghi"}. Ở cổng chính 7974 đã quay lại đợt đầu trên máy tính, đợt 4 và 5 trên màn hình dọc ở cùng bản dựng. Dải có số thứ tự khung của canvas, gồm cả khung hình không lưu được trong luồng WebM 25 hình/s. Dùng sổ đối chiếu để biết khi nào HP giảm trên từng phía.

{evtTable("C03/lateF-sync3")}

{about("C03/lateF-sync3", "c1-w1-FOOT")}

{about("C03/lateF-sync3", "c1-w1-REGULAR")}

{evtTable("C05/mobileF-sync")}

{about("C05/mobileF-sync", "c2-w4-AIR_GUARD")}

{about("C05/mobileF-sync", "c2-w4-AIR")}

## Hai chiều ở rừng

{evtTable(firstr)}

{about(firstr, "c1-w1-FOOT")}

{about(firstr, "c1-w1-REGULAR")}

Có thể thấy đầu dấu tím rời nhóm áo nâu, đi qua ô trống đến Chủ lực. Hình phản hồi nằm bên trong hình quân. Dòng −3 phía trên còn đọc được sau tiếp xúc. Ở chiều còn lại dấu ấm hướng xuống nhóm di chuyển. Lượt thật có hai lần dừng. Xem {filelink(video(ground), "phim đủ")} và {filelink("C03/pause/browser.json", "trạng thái lúc dừng")}. 

### Cảnh kiểm soát có ID cố định

{fixture("C03/art-ground3")}

{fixture("C05/art-air4")}

Cảnh kiểm soát dùng cùng luật và máy vẽ, không tính là một lần chơi. Mục đích là tách hai lượt đến gần nhau, kiểm tra di chuyển, mất nguồn, đứng yên, xoay camera và độ cao.

## Trên không ở II.4 và II.5

{evtTable(up)}

{about(up, "c2-w4-AIR_GUARD")}

{about(up, "c2-w4-AIR")}

Khung hẹp vẫn phân biệt bóng bên dưới và thân sáng ở phía trên. Lượt lên làm HP máy bay 54→24, lượt về làm HP người nhận 43→30. Đợt 5 tương ứng 57→27 và 32→18. [Hai thân cùng tuyến trong cảnh kiểm soát](../../../artifacts/qa/defense-v2_1/C05/art-air4/results.json) là bài thử độc lập. Xem thêm {filelink(video(hand), "điện thoại 1× cả chương")}.

### Đối chiếu ở máy tính

{sky}

## Các cấp quân và hỗ trợ

{roster()}

{image("C04/views/level-0.png", "Năm lớp đầu, vùng ảnh 1:1")}

{image("C04/views/level-1.png", "Năm lớp sau, vùng ảnh 1:1")}

Hai bảng là phần hình và thẻ được cắt đúng tỉ lệ từ 30 ảnh mua thật, không vẽ lại. Chỉ phần mô hình và thẻ của cả 30 ảnh được kiểm ở tỉ lệ gốc. [Ma trận 35 cấu hình](../qa/UNIT_ANIMATION_MATRIX.csv) và [tư thế trong các cảnh dựng riêng](../ART_AND_ANIMATION_SPEC_VI.md) bổ sung ngưng, tập hợp, rời, chữ đơn sắc và mép khung. Bản A ghép hai phần thưởng cùng dòng. Xem {filelink("C05/art-support3/screenshots/recovery.png", "đối chứng lỗi")} và {filelink("C05/art-support2/screenshots/recovery.png", "bản sửa")}. Chỉ ghi dấu cộng đúng loại được hưởng.

## Điều khiển khi phát lại trên màn hình dọc

Bản B che nhãn tạm ngưng tại III.5 trong bố cục 390×844. Cột nút riêng vẫn che một phần thông tin ở 27/69 bố cục. Bản C chừa thêm 48 px, chỉ với bản ghi 2.1 ở màn hình dọc đủ cao. [Đo cùng mười vị trí trên ba bản đồ và 23 khổ](../../../artifacts/qa/defense-v2_1/C05/art-camera4/run.json). Kiểm ở 690 nhãn không còn chồng. Ảnh kiểm bố cục dùng bảng thử toàn đội tạm ngưng.

{show("C05/art-occlusion1/screenshots/b-39.png", "Bản B ở giây 39 của đoạn phát lại, vị trí nút cũ")}

{show("C05/art-camera4/screenshots/camera-current.png", "Bản C với 10 nhãn trong cảnh kiểm soát")}

{portrait_review()}

## Đội yếu, tạm ngưng, tập hợp và cuối chiến dịch

{show(chain + "/screenshots/c2-w2-critical.png", "Còn dưới 15% HP")}

{show(chain + "/screenshots/c2-w2-disabled.png", "Có quân tạm ngưng")}

{show(chain + "/screenshots/c2-w3-board.png", "Bố trí tiếp theo")}

{show(chain + "/screenshots/c3-w5-cross.png", "Mở đầu trên bản đồ cuối")}

{show(chain + "/screenshots/c3-w5-dense.png", "Giao tranh hỗn hợp ở III.5")}

{show(chain + "/screenshots/c3-w5-result.png", "Kết quả sau đợt cuối")}

{defenseScore()}

## Khung đã xem trong các phim đối chiếu

{frames}

Xem [sổ theo từng ảnh](../qa/VISUAL_EVIDENCE_REGISTER.csv). CAPTURED chỉ có tệp. DECODED đã mở và giải mã. REVIEWED có nhận xét kỹ thuật nhưng chưa duyệt làm minh chứng đạt. ACCEPTED có nhận xét được chấp nhận cho mục đích đã ghi. Ảnh tái hiện lỗi bản cũ được chấp nhận làm mốc so sánh. Đoạn cắt sai mốc giữ ở nhóm chẩn đoán. Không có tuyên bố đã xem từng khung toàn phim hoặc đã kiểm thử người thật.
""",
    )


def systemindex(cs, ds, overall, mm, bad):
    stats = manifest.get("stats", {})
    current = stats.get("stages", {})
    main = sorted(
        [m for m in media if m["path"] in mm and m["path"].endswith(".webm")], key=lambda m: m["path"]
    )
    clips = (
        md(
            ["Pha", "Lượt", "Tệp tham chiếu", "Thời lượng s", "Duyệt"],
            [
                [m["phase"], m["run"], filelink(rel(m["path"]), m["id"]), m["duration"], m["status"]]
                for m in main
            ],
        )
        if main
        else "Chờ lập sổ."
    )
    dirs = [("C0" + str(i)) for i in range(10)]
    titles = {k: g[0] for k, g in phaseDesign().items()}
    titles["C07"] = "API, phân quyền và hồi quy"
    rc = []
    for p in dirs:
        path = ROOT / (p + "_ACCEPTANCE_VI.md")
        s = path.read_text("utf8")
        k = re.search(r"\*\*(PASS|FAIL|PARTIAL|BLOCKED|NOT_RUN)\*\*", s.split(headings[1])[1])
        rc.append(
            [
                f"[{p}]({path.name})",
                titles[p],
                k[1] if k else "Xem mục 14",
                sum(m["phase"] == p for m in media),
                sum(m["phase"] == p and m["status"] == "ACCEPTED" for m in media),
            ]
        )
    index = md(["Giai đoạn", "Nội dung", "Kết luận", "Ảnh và phim", "Đã duyệt"], rc)
    counts = tally(r["status"] for r in cs.values())
    apitxt = f"""Ghi nhận {api["pairs"]} cặp HTTP, {api["v1"]} mã V1 và {api["v2"]} mã V2. Thêm {api["added"]} biến thể, không xóa mã. {pc(api["complete"], api["expanded"])} nghiệp vụ có thành công. Từ chối {pc(api["denied"], api["applicableDenials"])}. 14 trường hợp không áp dụng. Với hai hướng, dự kiến 406, áp dụng và đã chạy 392, đạt 392/392, hoàn thành 392/392. Trong 91 dòng cũ, 86 đã có chứng cứ từ chối và 5 không áp dụng có lý do. {api["distinct"]} quan sát riêng gồm {api["channels"]["HTTP"]["total"]} HTTP, {api["channels"]["SDK"]["total"]} SDK và {api["channels"]["Browser"]["total"]} trình duyệt. Không cộng số bí danh. Đọc [danh mục nghiệp vụ](../qa/OPERATION_INVENTORY.json), [ma trận](../qa/API_TEST_MATRIX.csv), [ca cụ thể](../qa/API_CASES.csv) và [phân quyền](../qa/PERMISSION_MATRIX.csv)."""
    mediatxt = f"""Có {stats.get("runs", "—")} thư mục chạy, {stats.get("items", "—")} tệp nội dung, {stats.get("bytes", "—")} byte, chưa gồm sổ tự sinh và {stats.get("looseFiles", "—")} tệp tham chiếu rời. {stats.get("media", "—")} tệp hình ảnh và phim, trong đó {stats.get("videos", "—")} phim. Trạng thái cuối cùng theo mỗi tệp gồm {current.get("CAPTURED", 0)} CAPTURED, {current.get("DECODED", 0)} DECODED, {current.get("REVIEWED", 0)} REVIEWED và {current.get("ACCEPTED", 0)} ACCEPTED. Tổng đã xem có nhận xét là {current.get("REVIEWED", 0) + current.get("ACCEPTED", 0)}. Nhóm tham chiếu được duyệt {pc(len(mm) - len(bad), len(mm))}. Có {len(stats.get("invalid", []))} tệp không giải mã, danh sách nằm ở stats.invalid. Có {len(stats.get("incomplete", []))} đoạn đọc được một phần, liệt kê ở stats.incomplete. Không tính tệp chẩn đoán hỏng vào kết quả đạt. Lượt art-exits1 có video hỏng, đã ghi lại ở art-exits2. Đoạn art-perf3 bị cắt đọc được một phần và chỉ dùng chẩn đoán. Kiểm tra tệp theo byte và SHA-256, đường dẫn, mốc sửa, phần tử trong sổ, cỡ ảnh và mốc khung với video. Giải mã lấy mẫu tại đầu và các thời điểm xem, không tuyên bố đã xem mọi khung."""
    indexlinks = """[Đăng ký ảnh và video](../qa/VISUAL_EVIDENCE_REGISTER.csv) · [Nhóm tham chiếu](../qa/MANDATORY_MEDIA.json) · [Nhận xét](COMBAT_VISUAL_REVIEW_VI.md) · [Truy vết](../qa/REQUIREMENTS_TRACEABILITY_MATRIX.csv) · [Lỗi](../qa/DEFECT_REGISTER.csv) · [Quyết định](../qa/FINAL_ACCEPTANCE_CHECKLIST.md) · [Trạng thái](../EXECUTION_STATE.json)."""
    reglink = (
        (filelink("evidence-index.json", "Sổ băm theo lượt") if manifest else "Chưa lập sổ băm cuối")
        + " · "
        + (
            filelink("verification.json", "Xác minh độc lập bằng chương trình")
            if (OUT / "verification.json").exists()
            else "Kết quả ghi ở artifacts/qa/defense-v2_1/verification.json sau khi kiểm."
        )
    )
    resume_text = (
        "Sau gián đoạn, đã kiểm tra cổng trống và khôi phục riêng play21 từ bản xuất trước khi đổi preview, so khớp tệp tài khoản. Các lượt QA sau lần xuất đó có thể chỉ còn trong hồ sơ. "
        + rv("Kiểm tra khi nối lại", "C09/resumedC")
        + " · "
        + rv("Dịch vụ sau lượt cuối", "C09/launchF")
        + " · "
        + rv("Kết quả sao lưu riêng", "C09/backupFinal")
        + "."
    )
    resume_text += " Lượt F đầy đủ chạy ở cổng đối chứng tạm 7975 với cùng API. Bàn giao 7974 sau khi đối chiếu đủ 144 tệp web, đọc lại lượt và thử đồng bộ khi chậm. Cổng 7975 đã đóng."
    primary = " · ".join(
        filelink(video(r), label)
        for r, label in [
            (chain, "Ba chiến dịch"),
            ("C06/retry", "Ba lần thua và thử lại"),
            (room, "Lớp 1×"),
            ("C03/lateF", "Rừng · F"),
            ("C05/mobileF", "Màn hình dọc · F"),
            ("C05/firefoxF", "Firefox · F"),
            ("C05/webkitF2", "WebKit · F"),
        ]
        if video(r)
    )
    write(
        "FINAL_QA_AND_EVIDENCE_INDEX_VI",
        f"""# Chỉ mục kiểm thử và bằng chứng V2.1

{tag("INDEX")}

**{overall}** · [Quyết định tổng](FINAL_SYSTEM_ACCEPTANCE_REPORT_VI.md) · [Chơi cục bộ](http://127.0.0.1:7974/defense)

{index}

## Cách đọc

{indexlinks}

{amendment}

{reglink}

{counts}

{apitxt}

{mediatxt}

## Xem trận đấu

{primary}

{clips}

## Cách đối chiếu

Từ gốc dự án, dùng Python 3.13, UTF-8, trước hết chạy `python tools/defense-v2_1/verify.py` để kiểm dữ liệu đã lưu. Lệnh đối chiếu nguồn ứng dụng cần giữ bản dựng ở .local/defense-play21. Có thể kiểm lịch sử riêng với --history. Không cần khởi động cụm mới để kiểm sổ. Mỗi thư mục thử giữ run.json và tệp gốc. Đọc thông số và lệnh thực trong đó. Các bước kiểm kê bổ sung chỉ ghi trạng thái INVENTORY và mốc tệp, không tạo mã thoát giả. Với bước chạy lâu ở nền, giờ ghi và giờ kết thúc dịch vụ có thể khác nhau.

Khi bổ sung lượt mới, lưu thư mục chưa dùng, chạy lại đối chiếu, xem các tập tin bổ sung và thêm nhận xét. Dùng `python tools/defense-v2_1/verify.py --index` để dựng lại danh sách sau khi ngừng ghi, sau đó `python tools/defense-v2_1/reports.py --final` rồi kiểm lại không có --index. Index toàn phần dùng verification-index.json và verification-SHA256SUMS.txt nếu nơi thu đã có sổ riêng. Với các lượt khác dùng evidence-index.json và SHA256SUMS.txt. Hai tệp chỉ mục mỗi lượt không tự băm. Chỉ mục cấp trên băm cả hai. Kết quả xác minh nằm ngoài tập đã băm. Bộ đệm giải mã ở .local khóa theo băm nội dung và các mốc cần xem.

## Phiên bản và tái lập

{pins}

{resume_text}

{machine}

[Hướng dẫn](../LOCAL_OPERATIONS_VI.md) · [Khôi phục](../VERSIONING_AND_RECOVERY_VI.md) · [Kế hoạch kiểm thử](../qa/TEST_PLAN_VI.md) · [Kiểm tải](CLASSROOM_AND_LOAD_VI.md) · [Chỉ số](BALANCE_TIMING_AND_PERFORMANCE_VI.md) · [Hồ sơ P09 trước cập nhật](../../defense-v2/reports/P09_ACCEPTANCE_VI.md).
""",
    )
    checks = [
        ("T01 T02", "Vận tốc, lịch và kết thúc không chờ thừa"),
        ("T03 T04 T05 T06 T08 J05", "Hai chiều, HP, hỗ trợ, đủ mười lớp và năm nhóm"),
        ("T07", "Tiếp xúc trên không, thay đổi góc và màn hình"),
        (
            "T09 T10 T11 T12 T13 T14 J01 J02 J03 J04 J06 J07 J08 J09 J10 J15",
            "Đồng hồ, phục hồi, tiến độ, giáo viên và giao diện cũ",
        ),
        ("T15 J11 J12 J14", "Độ bao phủ, API và quyền, sức tải, hiệu năng"),
        ("T16 J13", "Đúng bản dựng và phục hồi trong nhóm riêng"),
    ]
    chk = [(outcome([cs[v] for v in ids.split()]), txt + " · " + ids) for ids, txt in checks] + [
        ("PASS" if not bad else "PARTIAL", f"Đã duyệt {len(mm) - len(bad)}/{len(mm)} hình và phim đối chiếu"),
        (overall, "Đủ hồ sơ, kiểm băm và xác nhận cuối"),
    ]
    (QA / "FINAL_ACCEPTANCE_CHECKLIST.md").write_text(
        "# "
        + overall
        + " · HSG-COMBAT-021\n\n"
        + today
        + "\n\n"
        + "\n".join("- [" + ("x" if o == "PASS" else " ") + "] " + o + " · " + s for o, s in chk)
        + "\n\n"
        + counts
        + "\n\n[Hồ sơ](../reports/FINAL_SYSTEM_ACCEPTANCE_REPORT_VI.md) · [Truy vết](REQUIREMENTS_TRACEABILITY_MATRIX.csv)\n\n"
        + (
            "Chưa xong\n\n" + "\n".join("- " + x for x in bad)
            if bad
            else "Đánh giá kỹ thuật tại máy. Chưa có kết quả kiểm thử trên điện thoại vật lý hoặc người dùng độc lập. D32 FAIL khi ghi hình, D33 DEFERRED vì chồng nhãn trong hai khung. Cả hai ngoài tiêu chí chặn theo yêu cầu bổ sung C09."
        )
        + "\n",
        encoding="utf8",
    )
    intro = (
        "**"
        + overall
        + "** · "
        + (
            "Đủ điều kiện kỹ thuật trong phạm vi đã đo."
            if overall == "PASS"
            else "Có điều kiện chưa xác nhận. Xem kết quả riêng từng dòng và phần việc còn mở."
        )
        + " Chưa có đánh giá con người độc lập và thử nghiệm trên điện thoại vật lý. Nhịp vẽ có thể giảm khi vừa ghi hình vừa sử dụng các giả lập khác."
    )
    intro += "\n\n" + amendment
    doc(
        "FINAL_SYSTEM_ACCEPTANCE_REPORT_VI",
        "Hành trình thống nhất · kết quả V2.1",
        [
            tag("FINAL") + "\n\n" + pins,
            intro
            + "\n\nMở [bản đã kiểm tra](http://127.0.0.1:7974/defense). Ngay đợt đầu có thể thấy rõ hai hướng và HP từng đội. Các chương kết thúc với 53, 52 và 20 HP trong hành trình có thử lại. Có thể xem "
            + primary
            + ". "
            + resume_text,
            "C00 đến C09, T01–T16 và J01–J15. Bắt đầu từ [bản nền](../BASELINE_AND_DELTA_VI.md) và [đặc tả](../../../MASTER_PROMPT_HANH_TRINH_THONG_NHAT_V2_1_COMBAT_EN.md). Chỉ chấp nhận khi có đủ kiểm tra luật, trình duyệt, dịch vụ, hiệu năng, hình và dữ liệu. Phạm vi chạy trên máy. Không triển khai CI/CD, hạ tầng, cấu hình vận hành công khai hoặc Git từ xa.",
            "Từ 16–20 giây lên 36–48 giây. Giữ một bước 100 ms, đổi lịch vào và quãng đường, 795 s mỗi lớp mới. Dữ liệu 2.0 vẫn dùng 675 s. Không chuyển điểm qua nhóm cân bằng. Bộ mini-2.3 có 1.452 ô hình mới. Từng hành động có thời điểm phát, đến và lượng thay đổi thực. Cứ điểm được theo dõi riêng. [Luật](../COMBAT_RULES_AND_TIMING_VI.md) · [Nghệ thuật](../ART_AND_ANIMATION_SPEC_VI.md) · [Lớp](../CLASSROOM_VI.md) · [Phiên bản](../VERSIONING_AND_RECOVERY_VI.md).",
            machine
            + " Chromium 148 ở 1912×901, 1440×900, 1366×768 DPR 1 và 390×844 DPR 2. Firefox và WebKit 1366×768 DPR 1. Chi tiết phiên bản theo dòng trong sổ. Các trận UI dùng tốc độ thật. Mô phỏng và thử giao dịch có điều khiển thời gian được đếm riêng. [Kế hoạch](../qa/TEST_PLAN_VI.md).",
            counts + "\n\n" + index + "\n\n" + caseboard(cs.values()) + "\n\n" + defenseScore(),
            apitxt
            + "\n\n"
            + operation("DEF-solo-READ")
            + "\n\n"
            + operation("API-DEF-class")
            + "\n\nĐã kiểm quyền sở hữu và thử nghiệm nhận lại sau mất phản hồi trên giả lập. Dữ liệu đối chiếu là mẫu. Tệp tài khoản và bản xuất riêng không đưa vào báo cáo.",
            cover()
            + "\n\n"
            + ptable()
            + "\n\n"
            + portrait_stats()
            + "\n\n"
            + rtable()
            + "\n\nLô cuối 4.800 phép, 3.159 đầu vào riêng, 2.331 thắng, 472 thắng sau sai câu đầu. Không có thắng khi để trống đội hình. Không trộn lượt tranh tài nguyên, lỗi hoặc quay phim vào phân vị chính. [Bảng theo từng chiến dịch, cấu hình, chính sách và lượt đo](BALANCE_TIMING_AND_PERFORMANCE_VI.md).",
            mediatxt
            + "\n\n"
            + image(oldstill, "I.2 bản 2.0")
            + "\n\n"
            + image(newstill, "I.2 bản 2.1, khớp lựa chọn bản cũ")
            + "\n\n"
            + evtTable("C03/lateF-sync3")
            + "\n\n"
            + evtTable("C05/mobileF-sync")
            + "\n\n[Toàn cảnh và ảnh phóng to khớp khung](COMBAT_VISUAL_REVIEW_VI.md).",
            bugs(ds) + "\n\n[Chi tiết điều kiện tranh tài nguyên và lỗi phòng](CLASSROOM_AND_LOAD_VI.md).",
            tracking(cs.values()) + "\n\n" + indexlinks,
            "Điều chỉnh dựa trên sổ biên nhận và ảnh quan sát. Việc ngắt nhịp quay trên máy dọc dẫn đến thu trực tiếp số lần vẽ. Đã tách phần thưởng để thấy rõ đồng thời HP và thể lực. Giữ phép đo tốc độ thường và tốc độ lúc ghi thành hai nhóm. Không có phản hồi của lớp học thực tế.",
            intro
            + " Khi kiểm theo tải, dành tài nguyên riêng cho phiên đo. Thư mục xuất riêng cần được giữ an toàn. Kiểm tra trực tiếp máy cầm tay và người dùng độc lập vẫn là bước đánh giá bổ sung. Không có chữ ký hoặc xác nhận sư phạm."
            + "\n\n"
            + str(", ".join(x["id"] + " " + x["status"] for x in cs.values() if x["status"] != "PASS")),
            intro
            + "\n\n[Quyết định theo điều kiện](../qa/FINAL_ACCEPTANCE_CHECKLIST.md). Chỉ áp dụng đúng bản dựng và phạm vi dẫn ở trên. Không thay kết quả của lượt lỗi bằng trung bình.",
            "[Vận hành và cổng](../LOCAL_OPERATIONS_VI.md) · [Bằng chứng và lệnh](FINAL_QA_AND_EVIDENCE_INDEX_VI.md) · [Quá trình](../EXECUTION_STATE.json) · "
            + reglink
            + "\n\n"
            + runlist(
                [
                    "C09/cleanOriginF",
                    "C09/mirrorF",
                    "C09/healthF",
                    chain,
                    chain + "-check",
                    "C07/static10",
                    unit,
                    "C09/verifyV1b",
                ]
            ),
        ],
    )


if __name__ == "__main__":
    mm = mandatory()
    dump(QA / "MANDATORY_MEDIA.json", mm)
    accepted = {m["path"] for m in media if m["status"] == "ACCEPTED"}
    bad = sorted(set(mm) - accepted)
    cs = trace()
    ds = defects()
    passed = (
        outcome(cs.values()) == "PASS"
        and green("C08/art-analysis2")
        and green("C08/art-analysis4")
        and green("C08/art-analysis7")
        and green("C08/art-analysis5")
        and green("C09/scopeF")
        and all(profilecheck(g) for g in samples)
        and len(samples) == 3
        and not manifest.get("stats", {}).get("risks")
        and all(d["status"] == "PASS" for d in ds if d["id"] not in {"D32", "D33"})
        and green(last_unit)
        and green("C08/finalbalance")
        and green("C09/verifyV1b")
        and eq("C03/lateF")
        and data("C03/lateF", "browser.json").get("delay", {}).get("sameKey")
        and data("C03/lateF", "browser.json").get("delay", {}).get("alert", {}).get("contrast", 0) >= 4.5
        and green("C03/lateF-sync3")
        and green("C05/mobileF-sync")
        and green("C09/playbackupE")
        and green("C09/resumedC")
        and green("C09/backupFinal")
        and green("C09/launchF")
    )
    overall = "PASS" if final and passed else "PARTIAL"
    balance_report()
    visual(mm)
    byphase(cs, ds, overall)
    systemindex(cs, ds, overall, mm, bad)
    print(
        overall,
        "cases",
        Counter(x["status"] for x in cs.values()),
        "open",
        [x["id"] for x in cs.values() if x["status"] != "PASS"],
        "defects",
        [x["id"] for x in ds if x["status"] != "PASS"],
        "media",
        len(mm) - len(bad),
        len(mm),
    )
