"""Independent readback of immutable P10 runs. No access to app state or services."""
import csv
import gzip
import hashlib
import json
import math
from pathlib import Path
import re
import sys
import uuid
from datetime import datetime, timezone

import fitz
import openpyxl

ROOT = Path('artifacts/qa/defense-v2_3')
STATUS = {'WON': 'Hoàn thành', 'LOST': 'Thất bại', 'ABANDONED': 'Đã dừng'}
COUNTS = ['correct', 'wrong', 'skipped', 'expired', 'unanswered', 'unissued']
LONG = ('L40', 'L45', 'L50')


def read(p):
    return json.loads(p.read_text(encoding='utf-8'))


def digest(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


def stats(values):
    sequence = sorted(values)
    labels = ('p50', 'p95', 'p99', 'max')
    result = {'n': len(sequence)}
    for label, q in zip(labels, [0.50, 0.95, 0.99, 1]):
        result[label] = sequence[math.ceil(q * len(sequence)) - 1] if sequence else None
    return result


def export(path):
    if path.suffix == '.csv':
        assert path.read_bytes().startswith(b'\xef\xbb\xbf')
        with path.open(encoding='utf-8-sig', newline='') as stream:
            values = list(csv.reader(stream, strict=True))
        assert not any(re.match(r'^\s*[=+@-]', v) for row in values for v in row)
        return values
    sheet = openpyxl.load_workbook(path, read_only=True, data_only=False)
    try:
        records = []
        for row in sheet.active:
            text = []
            for cell in row:
                assert cell.data_type != 'f'
                value = str(cell.value)
                if re.match(r'^\s*[=+@-]', value):
                    assert cell.data_type == 's'
                    value = "'" + value
                text.append(value)
            records.append(text)
        return records
    finally:
        sheet.close()


def printed(values):
    return ''.join(''.join(values).split())


def room(folder, file):
    suffix = file.stem[5:]
    event = read(file)
    oracle = read(folder / ('ledger' + suffix + '.json'))
    n = len(event['rows'])
    assert n == oracle['participants'] == len(oracle['verified']) == len(event['teacher'])
    assert len({r['id'] for r in event['rows']}) == n
    slots = oracle['slots'] // n
    assert n * slots == oracle['slots'] and slots in (15, 45)
    files = [folder / ('class' + suffix + ext) for ext in ('.csv', '.xlsx')]
    if not suffix:
        files += [folder / ('browser' + ext) for ext in ('.csv', '.xlsx')]
    metadata, summary, labels, *records = export(files[0])
    assert all(export(f) == [metadata, summary, labels, *records] for f in files[1:])
    assert (metadata[2], metadata[7], metadata[9], int(metadata[11])) == (
        event['code'], event['version'], event['id'], event['resultRevision'])
    assert len(records) == n and len(labels) == 24
    outcomes = {k: sum(r['status'] == k for r in event['rows']) for k in STATUS}
    assert list(map(int, summary[1::2])) == [n, *outcomes.values()]
    screens = []
    for row, expected, record in zip(event['rows'], oracle['verified'], records):
        for field in expected.keys() - {'children'}:
            assert row[field] == expected[field], field
        assert sum(row[k] for k in COUNTS) == slots
        assert len(expected['children']) * 15 == slots
        cells = [
            row['rank'] or '—', row['name'], STATUS[row['status']],
            '—' if row['score'] is None else row['score'],
            row['knowledge'], row['defense'], row['hp'], row['wave'] + 1,
            *[row[k] for k in COUNTS], slots, row['prevented'], row['leaked'],
            row['digest'], row['subtotal'], row['correct'] + row['wrong'], slots - row['unissued']
        ]
        parts = ['—'] * 3
        for child in expected['children']:
            parts[child['chapter']] = ' / '.join(map(str, (
                child['knowledge'], child['defense'], child['hp'], STATUS[child['status']])))
        fields = list(map(str, cells + parts))
        screens.append(fields[:14] + fields[15:17] + [fields[19], fields[20] + '/' + fields[14], fields[18]])
        if re.match(r'^\s*[=+@-]', fields[1]):
            fields[1] = "'" + fields[1]
        assert fields == record
    pdf_pages = None
    if not suffix:
        capture = read(folder / 'print.json')
        assert capture['id'] == event['id'] and screens == capture['rows']
        with fitz.open(folder / 'browser.pdf') as pdf:
            text = printed(page.get_text() for page in pdf)
            pdf_pages = len(pdf)
        assert printed([event['id']]) in text and printed([event['code']]) in text
        position = 0
        for row in screens:
            term = printed(row)
            assert len(row) == 19
            position = text.index(term, position) + len(term)
        files.append(folder / 'browser.pdf')
    return {
        'room': event['id'], 'resultRevision': event['resultRevision'],
        'rows': n, 'outcomes': outcomes, 'issued': oracle['issued'], 'slots': oracle['slots'],
        'top': sum(row['rank'] == 1 for row in event['rows']),
        'commands': oracle['commands'], 'events': oracle['eventDigests'],
        'children': oracle['childDigests'],
        'counts': {k: sum(row[k] for row in event['rows']) for k in COUNTS},
        'cellsPerExport': 24 * n, 'pdfCells': 19 * n if pdf_pages else None,
        'pdfPages': pdf_pages, 'sha256': {f.name: digest(f) for f in files}
    }


def performance(folder, details):
    latencies = read(folder / 'latencies.json')
    browser = read(folder / 'browser.json')
    first_rows = stats(r['rendered'] for r in browser['screenChanges'] if r['n'] <= 5)
    for k, field in (('delivered', 'delivered'), ('painted', 'dashboard'), ('recovered', 'recovery')):
        assert stats(latencies[k]) == details[field]
    commands = []
    server = []
    answers = []
    negative, seen = 0, set()
    with gzip.open(folder / 'traffic.ndjson.gz', 'rt', encoding='utf-8') as stream:
        for raw in stream:
            row = json.loads(raw)
            assert row['valid'] and row['requestId']
            assert row['requestId'] not in seen
            seen.add(row['requestId'])
            if row['status'] >= 400:
                negative += 1
                continue
            if row['kind'] != 'command':
                continue
            commands.append(row['elapsed'])
            server.append(row['server'])
            if row['label'] == 'ANSWER':
                answers.append(row['elapsed'])
    assert len(seen) == details['requests'] and negative == details['rejected']
    assert stats(commands) == details['http']['command']['http']
    assert stats(server) == details['http']['command']['server']
    assert not details['failures'] and not details['unexpected5xx']
    if details['suite'] in (*LONG, 'L10'):
        n = int(details['suite'][1:])
        assert details['wirePeak'] >= n and details['burstPeak'] >= n
        assert details['http']['command']['http']['p95'] <= 500
        assert details['dashboard']['p95'] <= 2000 and details['recovery']['p95'] <= 5000
        assert first_rows['p95'] <= 2000
        count = sum(s['submissions'] for s in details['steps'] if s['name'] == 'question')
        assert count == details['dashboard']['n'] == details['delivered']['n']
    if details['suite'] in LONG:
        chapters = 3 if details['suite'] == 'L45' else 1
        closed = [s for s in details['steps'] if s['name'] == 'closed']
        assert len(closed) == chapters
        assert all(s['closed'] - s['starts'] - s['frozen'] == 795000 for s in closed)
        assert [s['name'] for s in details['steps']].count('settle') == chapters * 5
        assert [s['name'] for s in details['steps']].count('question') == chapters * 15
    samples = read(folder / 'resources.json')
    cpu = []
    for old, new in zip(samples, samples[1:]):
        time = (datetime.fromisoformat(new['at']) - datetime.fromisoformat(old['at'])).total_seconds()
        used = sum(new['cpuUsage'].values()) - sum(old['cpuUsage'].values())
        if used >= 0 and time > 0:
            cpu.append(used / (10000 * time))
    return {
        'http': details['http'], 'answers': stats(answers),
        'delivered': details['delivered'], 'dashboard': details['dashboard'],
        'firstFiveRows': first_rows,
        'recovery': details['recovery'], 'rafPerSecond': details.get('animationFrames'),
        'requests': len(seen), 'expectedDenials': negative,
        'peakDispatch': details['burstPeak'], 'peakBodyToHeaders': details['wirePeak'],
        'cpuOneCorePercent': stats(cpu),
        'rssMiB': stats(s['memoryUsage']['rss'] / 1048576 for s in samples),
        'eventLoopMs': stats(s['eventLoopMs'] for s in samples),
        'connections': stats(s['connections'] for s in samples)
    }


def verify(name):
    assert re.fullmatch(r'L(?:10|40|45|50|NET|2R)-[0-9TZ-]+-[0-9a-f]{6}', name)
    folder = ROOT / 'P10' / name
    details = read(folder / 'run.json')
    assert details['run'] == name and details['status'] == 'PASS'
    data = {
        'run': name, 'profile': details['profile'], 'suite': details['suite'],
        'source': details['source'], 'buildId': details['buildId'],
        'servedIndex': details['servedIndex'], 'durationMs': details['durationMs'],
        'sha256': {f.name: digest(f) for f in folder.iterdir() if f.is_file()},
        'rooms': [room(folder, f) for f in sorted(folder.glob('final*.json'))],
        'measurements': performance(folder, details)
    }
    assert len(data['rooms']) == (2 if details['suite'] == 'L2R' else 1)
    return data


if __name__ == '__main__':
    assert __debug__ and len(sys.argv) > 1
    now = datetime.now(timezone.utc)
    run = 'reconcile-' + now.strftime('%Y-%m-%dT%H-%M-%SZ-') + uuid.uuid4().hex[:6]
    folder = ROOT / 'P06' / run
    folder.mkdir()
    obj = {
        'run': run, 'phase': 'P06', 'start': now.isoformat(), 'status': 'FAIL',
        'toolSha256': digest(Path(__file__)), 'command': ['python', *sys.argv], 'checks': []
    }
    try:
        for name in sys.argv[1:]:
            obj['checks'].append(verify(name))
        ids = {r['buildId'] for r in obj['checks']}
        assert len(ids) == 1 and len({r['suite'] for r in obj['checks']}) == len(obj['checks'])
        obj['buildId'] = ids.pop()
        obj['status'] = 'PASS'
    finally:
        obj['end'] = datetime.now(timezone.utc).isoformat()
        (folder / 'run.json').write_text(json.dumps(obj, indent=2, ensure_ascii=False), encoding='utf-8')
        print(run, obj['status'], len(obj['checks']))
