import argparse
import hashlib
import json
import re
from pathlib import Path

from opencc import OpenCC


parser = argparse.ArgumentParser()
parser.add_argument("input", type=Path)
parser.add_argument("output", type=Path)
parser.add_argument("--alternative", type=Path)
parser.add_argument("--candidates", type=Path)
parser.add_argument("--segments", type=Path, action="append", default=[])
args = parser.parse_args()

raw = json.loads(args.input.read_text(encoding="utf-8"))
alternative = json.loads(args.alternative.read_text(encoding="utf-8")) if args.alternative else {}
sources = {source for source, _ in json.loads(args.candidates.read_text(encoding="utf-8"))} if args.candidates else set(raw)
base_segments, alternate_segments = {}, {}
for file, destination in zip(args.segments, [base_segments, alternate_segments]):
    for line in file.read_text(encoding="utf-8").split("\n"):
        try:
            source, translation = json.loads(line)
        except ValueError:
            continue
        destination[source] = translation
simplifiable = sources | set(base_segments) | set(alternate_segments)
simplified = OpenCC("t2s")
map_out = {}
rejects = re.compile(r"⁇|\ufffd|现在[，, ]*我们要做什么[?？]|现在[，, ]*我们需要一个方法|现在[，, ]*我知道[。.]$")
kana = re.compile(r"[\u3041-\u3096\u30a1-\u30fa]")
han = re.compile(r"[\u3400-\u9fff]")
glyphs = str.maketrans({"霊": "灵", "剣": "剑", "挙": "举", "桜": "樱", "円": "圆", "値": "值", "験": "验", "獲": "获", "撃": "击", "沢": "泽", "栄": "荣", "団": "团", "辺": "边", "変": "变", "仮": "假", "図": "图"})

def clean(original, value):
    if not value:
        return None
    value = simplified.convert(value).translate(glyphs)
    if rejects.search(value) or kana.search(value) or not han.search(value) or value == original:
        return None
    if len(original) > 12 and not 0.2 * len(original) <= len(value) <= 3 * len(original):
        return None
    return value


def confidence(original, value):
    digits = re.findall(r"[0-9]+", original)
    correct_digits = sum(digit in value for digit in digits)
    match_length = -abs(len(value.strip()) / max(1, len(original.strip())) - 0.68)
    return 2 * correct_digits + match_length


full = 0
for original in sorted(simplifiable):
    choices = [clean(original, value) for value in (alternative.get(original), raw.get(original),
                                                    alternate_segments.get(original), base_segments.get(original))]
    choices = [value for value in choices if value]
    translation = max(choices, key=lambda value: confidence(original, value)) if choices else clean(original, original)
    if not translation:
        continue
    identifier = hashlib.sha256(original.encode("utf-8")).hexdigest()[:24]
    if identifier in map_out:
        raise ValueError(f"Translation key collision: {identifier}")
    map_out[identifier] = translation
    if original in sources:
        full += 1

args.output.write_text(json.dumps(map_out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
print(f"Packaged localized entries: {len(map_out):,}; complete source strings: {full:,}/{len(sources):,}")
