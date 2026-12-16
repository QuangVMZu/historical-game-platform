"""File-only P11 reconciliation. This program never probes, starts or stops a process."""
import csv
import json
import re
from datetime import datetime
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
EVIDENCE = ROOT / "artifacts/qa/defense-v2_3"
QA = ROOT / "docs/defense-v2_3/qa"
PROFILES = {
    "local": "demo-ht-local23",
    "test": "demo-hanh-trinh",
    "hybrid-local": "demo-ht-hybrid23",
}
BUILD = json.loads((EVIDENCE / "P02/build2/build.json").read_text("utf-8-sig"))["buildId"]
issues = []
records = []


def read(path):
    return json.loads((EVIDENCE / path).read_text("utf-8-sig"))


def transcript(name):
    payload = (EVIDENCE / "P11" / name / "command.log").read_bytes()
    return payload.decode("utf-16" if payload.startswith((b"\xff\xfe", b"\xfe\xff")) else "utf-8-sig")


def stamp(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def require(condition, code):
    if not condition and code not in issues:
        issues.append(code)


def run_ok(name):
    run = read(f"P11/{name}/run.json")
    require(run["exitCode"] == 0 and run["phase"] == "P11", name + "-exit")
    return run


def add(version, component, identity, action, final, evidence, *, process=None, ports=(), backup=""):
    row = process or {}
    records.append(dict(
        version=version, component=component, pid=row.get("pid", ""),
        started=row.get("started", ""), ports=" ".join(map(str, ports)),
        identity=identity, action=action, backup=backup, final=final,
        parent=row.get("parent", ""), ended=row.get("ended", ""), evidence=evidence,
    ))


def closed_tree(root, entry, profile, label, evidence, latest=False):
    """A recorded supervisor with children is stronger evidence than an idle port."""
    before = len(issues)
    require(
        Path(entry["root"]).resolve() == root
        and entry["profile"] == profile and entry["projectId"] == PROFILES[profile]
        and entry["buildId"] == BUILD and entry["state"] == "STOPPED"
        and bool(entry.get("ended")) and bool(entry.get("snapshot")),
        label + "-identity",
    )
    ports = entry["ports"]
    require(len(set(ports)) == len(ports) == 9, label + "-ports")
    roles = {"firebase", "api"} if entry["apiOnly"] else {"firebase", "api", "web"}
    require(set(entry["children"]) == roles, label + "-worker-set")
    members = {"supervisor": entry, **entry["children"]}
    require(len({m["pid"] for m in members.values()}) == len(members), label + "-pid-uniqueness")
    if entry.get("ended"):
        require(stamp(entry["ended"]) <= audit_start, label + "-audit-before-stop")
        for role, child in entry["children"].items():
            require(
                child.get("exit") == 0 and child.get("parent") == entry["pid"]
                and child.get("role") == role and child.get("command") == "scripts/v23/worker.mjs"
                and child.get("ended")
                and stamp(entry["started"]) <= stamp(child["started"])
                <= stamp(child["ended"]) <= stamp(entry["ended"]),
                label + "-" + role + "-exit",
            )
    if latest:
        runtime = root / ".local/v23/runtime" / profile
        current = root / ".local/v23/private" / profile / "current.json"
        require(not (runtime / "running.lock").exists(), label + "-lock")
        require(read(runtime / "instance.json") == entry, label + "-manifest")
        require(read(current)["id"] == entry.get("snapshot"), label + "-snapshot")
    verdict = "STOPPED" if len(issues) == before else "UNRESOLVED"
    for role, child in members.items():
        add(label, role, "supervisor receipt, parent and child exits; instance port set",
            "v23:stop", verdict, evidence, process=child, ports=ports, backup=entry.get("snapshot", ""))
    return {
        "profile": profile, "pid": entry["pid"], "status": verdict,
        "children": len(entry["children"]), "ended": entry.get("ended"),
        "snapshot": entry.get("snapshot"), "evidence": evidence,
    }


def clean_copy():
    fixture = read("P11/prepare-clean/clean.json")
    name = fixture["fixture"]
    if not re.fullmatch(r"rehearsal-\d{13}", name):
        raise ValueError("Unexpected fixture name")
    root = (ROOT / ".local/v23/private" / name).resolve()
    if root.parent != (ROOT / ".local/v23/private").resolve():
        raise ValueError("Unexpected rehearsal location")
    run_ok("prepare-clean")
    require(
        fixture["buildId"] == BUILD and fixture["rootReplacedOnly"]
        and not any(fixture[k] for k in ("dependencies", "adminFiles", "output"))
        and fixture["privateBank"] and fixture["localJars"],
        "clean-starting-state",
    )
    cycles = []
    history = []
    for index, (launch, info, stop, smoke) in enumerate([
        ("clean-start", "clean-inspect", "clean-stop", "clean-room"),
        ("clean-daily", "clean-info", "clean-stop2", "clean-verify"),
    ], start=1):
        for receipt in (launch, info, stop):
            command = run_ok(receipt)["command"].replace("\\", "/")
            require(name + "/tools/v23/" in command, receipt + "-copy-binding")
        run_ok(smoke)
        started = transcript(launch)
        status = transcript(info)
        stopped = transcript(stop)
        ready = next(json.loads(line) for line in status.splitlines() if line.startswith('{"profile":'))
        closed = next(json.loads(line) for line in stopped.splitlines() if line.startswith('{"profile":'))
        require(
            ready["state"] == "READY"
            and all(ready[k] == closed[k] for k in ("pid", "root", "started", "projectId", "buildId", "ports"))
            and all(ready["children"][k]["pid"] == v["pid"] for k, v in closed["children"].items()),
            info + "-running-instance",
        )
        for role in ("host", "admin", "editor", "reviewer", "spectator"):
            require(all(f"{role} {step} 200 OK {value} " in status for step, value in
                        [("auth/login", "-"), ("me", role), ("auth/logout", "-")]), info + "-" + role)
        require(
            f"STARTING local {PROFILES['local']} {BUILD}" in started
            and f"READY {closed['origin']}" in started
            and f"SAVED {closed['snapshot']}" in started and "STOPPED local" in started
            and f"STOPPED local {PROFILES['local']}" in stopped,
            launch + "-cycle",
        )
        if index == 1:
            require(
                "Lockfile is up to date" in started
                and "STOPPED build PREPARE_REQUIRED private PREPARE_REQUIRED" in started
                and f"PREPARED local {BUILD}" in started,
                "clean-setup",
            )
        else:
            require("PREPARED local" not in started and "Lockfile is up to date" not in started,
                    "clean-daily-no-reinstall")
        check = read(f"P11/{smoke}/retention.json")
        labels = {x["label"] for x in check["observations"] if x["ok"]}
        expected = {"membership", "default 45", "incomplete result"} if index == 1 else {
            "unchanged release + homes + sealed room results", "host results after restart"
        }
        require(
            check["buildId"] == BUILD and check["status"] == "PASS" and check["profile"] == "local"
            and expected <= labels and all(x["ok"] for x in check["observations"])
            and stamp(closed["started"]) <= stamp(check["at"]) <= stamp(check["end"]) <= stamp(closed["ended"]),
            smoke + "-retention",
        )
        history.append(check["history"])
        cycle = closed_tree(root, closed, "local", "clean-copy-" + str(index),
                            f"P11/{stop}/command.log", latest=(index == 2))
        cycle.update(start=launch, staff=info, retention=smoke, stop=stop)
        cycles.append(cycle)
    require(history[0] == history[1] and history[1]["closed"] == 1, "clean-history")
    require(cycles[0]["snapshot"] != cycles[1]["snapshot"], "clean-restart-snapshot")
    return dict(cycles=cycles, historyRetained=history[0] == history[1], freshInstall=True)


def lifecycle():
    run_ok("lifecycle1")
    trial = read("P11/lifecycle1/lifecycle.json")
    checks = trial["checks"]
    names = [re.sub(r"^verified disposable child \d+$", "child", c["name"]) for c in checks]
    expected = [
        "test idle", "start 1", "stop 1", "PID reuse collision preserved", "child",
        "early cancellation prior to ready", "cancel request", "worker joined",
        "no orphan or active port", "prior snapshot after cancel", "child", "backend without SPA",
        "backend ready", "worker joined", "no orphan or active port", "export on SIGINT",
        "stop 0", "status 0",
    ]
    valid = trial["buildId"] == BUILD and trial["status"] == "PASS" and names == expected
    valid = valid and all(x["ok"] for x in checks) and stamp(trial["end"]) < audit_start
    require(valid, "lifecycle-receipt")
    if valid:
        for point, done, reason in [(4, 7, "cancel during startup"), (10, 13, "simulated SIGINT event")]:
            add("test-lifecycle", "disposable-supervisor", "IPC ownership, worker joined and idle ports",
                reason, "STOPPED", "P11/lifecycle1/lifecycle.json",
                process={"pid": int(checks[point]["name"].split()[-1]), "ended": checks[done]["at"]})
    return dict(
        status="PASS" if valid else "FAIL", checks=len(checks), passed=sum(x["ok"] for x in checks),
        signal="simulated SIGINT in isolated child", evidence="P11/lifecycle1/lifecycle.json",
    )


initial = read("P00/dry2/inventory.json")
action = read("P00/stopped1/inventory.json")
old = read("P00/verify2/inventory.json")
exports = read("P00/backup2/legacy.json")["exports"]
active = read("P11/final-active2/inventory.json")
a = read("P11/final-scan1/inventory.json")
b = read("P11/final-scan2/inventory.json")
audits = [read(f) for f in (EVIDENCE / "P11").glob("final-ownership*/result.json")]
audit = max(audits, key=lambda x: stamp(x["ended"]))
audit_start = stamp(audit["started"])
audit_ref = "P11/" + audit["id"] + "/result.json"
inspected = all(x["hostInspected"] for x in (initial, old, active, audit, a, b))
delta = (stamp(b["utc"]) - stamp(a["utc"])).total_seconds()
require(delta >= 3 and stamp(audit["ended"]) <= stamp(a["utc"]), "scan-order")
require(not old["hosts"] and not a["actions"] and not b["actions"], "not-passive-or-legacy")
require(
    audit["status"] == "PASS" and audit["buildId"] == BUILD and not audit["flags"]
    and audit["final"] == "STOPPED" and audit["writesToServices"] == 0
    and all(audit["sources"].get(k) == "READ" for k in ("prior", "processes", "services", "tasks", "startupCommands"))
    and all(s["activeMatches"] == 0 for s in audit["startup"].values())
    and all(item["stopped"] and not item["lock"] for item in audit["leases"])
    and {(item["scope"], item["profile"]) for item in audit["leases"]}
    == {("canonical", name) for name in PROFILES} | {("clean-copy", "local")},
    "supplementary-audit",
)
for inv in (a, b):
    require(Path(inv["root"]).resolve() == ROOT, "wrong-root")
    require({s["profile"] for s in inv["services"]} == set(PROFILES), "missing-profile")
    require(all(s["buildId"] == BUILD and s["projectId"] == PROFILES.get(s["profile"])
                for s in inv["services"]), "wrong-service-build")
left = [r for x in (a, b) for r in x["hosts"]]
stale = [r for x in (a, b) for r in x["services"]
         if r["state"] != "STOPPED" or r["lock"] or r["verifiedChildren"]]
killed = {r["pid"] for r in action["actions"]}
require(killed.issubset({v["pid"] for v in initial["hosts"] if v["verified"]}), "legacy-process-identity")
backups = {v["lab"]: v["backup"] for v in exports}
for r in initial["hosts"]:
    remains = any(i["started"] == r["started"] and i["pid"] == r["pid"] for i in left)
    add(r["lab"], r["role"], r["basis"],
        "verified handle after export" if r["pid"] in killed else "exited as dependency",
        "UNRESOLVED" if remains else "STOPPED", "P00/dry2/inventory.json",
        process=r, ports=r["ports"], backup=backups[r["lab"]])
for name, lab in initial["labs"].items():
    if name not in backups:
        add(name, "lab", "lab config and CIM inventory", "unchanged",
            "ALREADY_STOPPED", "P00/dry2/inventory.json", ports=lab["ports"])
profile_runs = []
for row in b["services"]:
    profile = row["profile"]
    if profile not in PROFILES:
        continue
    meta = read(ROOT / ".local/v23/runtime" / profile / "instance.json")
    profile_runs.append(closed_tree(ROOT, meta, profile, profile, audit_ref, latest=True))
clean = clean_copy()
cycle = lifecycle()

# A process with a different creation time may reuse a PID. A foreign listener still
# needs independent positive ownership assessment before being cleared in this report.
allowed = {(x["pid"], x["port"]) for x in audit["candidateListeners"] if x["classification"] == "FOREIGN_UNTOUCHED"}
known_bindings = {
    int(addr.rsplit(":", 1)[1]) for sample in (initial, active)
    for item in sample["hosts"] if item["verified"] for addr in item["ports"]
}
foreign = {}
for inv in (a, b):
    for r in inv["foreign"]:
        key = (r["pid"], r["port"])
        require(key in allowed, "listener-owner-unresolved")
        foreign[key] = r
    for raw in inv["untouchedListeners"]:
        owner, port = map(int, raw.split(":"))
        if port in known_bindings:
            require((owner, port) in allowed, "historical-dynamic-port-owner-unresolved")
for key, r in foreign.items():
    add("other", "external", "separate ownership assessment", "none",
        "FOREIGN_UNTOUCHED" if key in allowed else "UNRESOLVED", audit_ref,
        process=r, ports=[r["port"]])
for r in left:
    add(r["lab"], r["role"], r["basis"], "manual review", "UNRESOLVED",
        "P11/final-scan1 or P11/final-scan2", process=r, ports=r["ports"])

tree = [r for r in active["hosts"] if r["lab"] == "v23-hybrid-local" and r["verified"]]
parents = {r["role"]: r["pid"] for r in tree if r["role"] != "emulator-child"}
java = [r for r in tree if r["role"] == "emulator-child"]
require(
    len(java) == 3 and set(parents) == {"supervisor", "firebase", "api", "web"}
    and all(r["parent"] == parents["firebase"] and r["executable"] == "java.exe" for r in java)
    and all(r["parent"] == parents["supervisor"] for r in tree if r["role"] in {"firebase", "api", "web"}),
    "hybrid-tree",
)
for child in java:
    unresolved = any(h["pid"] == child["pid"] and h["started"] == child["started"] for h in left)
    add("hybrid-local", "emulator-child", child["basis"], "interrupted hybrid run; absence checked in P11/interrupted + final scans",
        "UNRESOLVED" if unresolved else "STOPPED", "P11/final-active2/inventory.json",
        process=child, ports=child["ports"])
state = ("HOST_NOT_INSPECTED" if not inspected else
         "UNRESOLVED" if left or stale or issues else "STOPPED")
with (QA / "PROCESS_MATRIX.csv").open("w", encoding="utf-8-sig", newline="") as stream:
    writer = csv.DictWriter(stream, fieldnames=list(records[0]), quoting=csv.QUOTE_ALL)
    writer.writeheader()
    writer.writerows(records)
data = dict(
    buildId=BUILD, hostInspected=inspected, initial="P00/dry2", exports=list(backups.values()),
    initialOwned=len(initial["hosts"]), fallback=len(killed), initialUntouched=len(initial["untouchedListeners"]),
    unchangedAfterP00=len(set(initial["untouchedListeners"]) & set(old["untouchedListeners"])),
    finalScans=["P11/final-scan1", "P11/final-scan2"], times=[a["utc"], b["utc"]],
    seconds=delta, projectHosts=[len(a["hosts"]), len(b["hosts"])],
    foreign=[a["foreign"], b["foreign"]], activeLeases=stale, services=b["services"],
    cleanCopy=clean, lifecycle=cycle, profileRuns=profile_runs, observedJavaChildren=len(java),
    supplementaryAudit=audit_ref, supplementaryCounts=audit["counts"], startup=audit["startup"],
    matrixRows=len(records), issues=issues, final=state,
)
(QA / "PORT_INVENTORY.json").write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(state, data["projectHosts"], delta, issues)
if state != "STOPPED":
    raise SystemExit(1)
