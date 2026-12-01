import argparse
import json
import re
import zipfile
from pathlib import Path


parser = argparse.ArgumentParser()
parser.add_argument("previous", type=Path, help="Previous texture-text.json or an older release ZIP")
parser.add_argument("current", type=Path)
args = parser.parse_args()

if args.previous.suffix.lower() == ".zip":
    with zipfile.ZipFile(args.previous) as archive, archive.open("texture-text.json") as previous_file:
        previous = json.load(previous_file)
else:
    previous = json.loads(args.previous.read_text(encoding="utf-8"))
current = json.loads(args.current.read_text(encoding="utf-8"))


def packed_area(mark):
    x, y, width, height = mark["area"]
    if "frame" not in mark:
        return x, y, width, height
    left, top, _, frame_height, rotated = mark["frame"]
    if rotated:
        return left + frame_height - y - height, top + x, height, width
    return left + x, top + y, width, height


def intersects(a, b):
    return a[0] < b[0] + b[2] and b[0] < a[0] + a[2] and a[1] < b[1] + b[3] and b[1] < a[1] + a[3]


bad_text = re.compile(r"⁇|(?:一\s*){8,}|(成本){4,}|现在[，, ]*(?:我知道|我们要做什么|我很难)")
retained = 0
for file, marks in previous.items():
    layer = current.setdefault(file, [])
    areas = [packed_area(mark) for mark in layer]
    for mark in marks:
        area = packed_area(mark)
        if bad_text.search(mark["text"]) or any(intersects(area, updated) for updated in areas):
            continue
        layer.append(mark)
        areas.append(area)
        retained += 1

current = {file: marks for file, marks in current.items() if marks}
args.current.write_text(json.dumps(current, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
audit_path = args.current.with_suffix(".audit.json")
audit = json.loads(audit_path.read_text(encoding="utf-8")) if audit_path.exists() else {}
audit.update(imagesPatched=len(current), totalAreas=sum(map(len, current.values())), retainedPriorAreas=retained)
audit_path.write_text(json.dumps(audit, indent=2), encoding="utf-8")
print(json.dumps(audit))
