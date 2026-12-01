import argparse
import hashlib
import json
import re
import unicodedata
from collections import Counter
from pathlib import Path

from opencc import OpenCC
from structured_text import recruitment_notice, reward_notice


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def identifier(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:24]


def digits(text):
    text = unicodedata.normalize("NFKC", text)
    text = re.sub(r"(?<=\d),(?=\d{3}(?:\D|$))", "", text)
    return Counter(re.findall(r"\d+(?:\.\d+)?", text))


parser = argparse.ArgumentParser()
parser.add_argument("baseline", type=Path)
parser.add_argument("candidates", type=Path)
parser.add_argument("fallback", type=Path)
parser.add_argument("segments", type=Path)
parser.add_argument("output", type=Path)
args = parser.parse_args()

baseline = read_json(args.baseline)
candidates = read_json(args.candidates)
fallback = read_json(args.fallback)
segments = dict(json.loads(line) for line in args.segments.read_text(encoding="utf-8").split("\n") if line)
tool_dir = Path(__file__).resolve().parent
help_review = read_json(tool_dir / "help-review.json")
unit_review = read_json(tool_dir / "unit-review.json")
extra_review = read_json(tool_dir / "extra-review.json")
help_sources = [source for source, groups in candidates if "helpInfo.js" in groups]
assert set(map(int, help_review)) == set(range(len(help_sources))), "Help translations and source inventory differ"

source_names = {source for source, groups in candidates if "m_unit.json" in groups}
assert set(unit_review) <= source_names, "Unit translations contain unmatched keys"
assert len(unit_review) == 161, "Expected all 161 unit names"

simplified = OpenCC("t2s")
kana = re.compile(r"[\u3041-\u3096\u30a1-\u30fa]")
han = re.compile(r"[\u3400-\u9fff]")
tags = re.compile(r"\[[A-Za-z][^\[\]\n]*\]|</?[A-Za-z][\w:=#\-\s]*>|\{\w+\}|%(?:\d+\$)?[sdif]|/[A-Za-z][\w&:+.-]*/")
bad_text = re.compile(r"⁇|\ufffd|\b(?:undefined|unknown|<unk>)\b|(?:一\s*){8,}|(成本){4,}|(\S{2,7})(?:[\s，。,.]*\1){4,}")
never_translate = re.compile(r"https?://|[a-zA-Z0-9]+\.(?:png|webp|jpg|js|json|mp3)\b")
short_aliases = {"シノブ": "忍", "リューナ": "琉娜", "ゾーイ": "佐伊"}


def usable(original, value):
    if not value:
        return None
    value = simplified.convert(value)
    if (value == original or kana.search(value) or not han.search(value) or bad_text.search(value)
            or never_translate.search(original) or Counter(tags.findall(value)) != Counter(tags.findall(original))
            or digits(value) != digits(original)):
        return None
    if not 0.18 * len(original.strip()) <= len(value.strip()) <= max(len(original.strip()) * 2.25, 10):
        return None
    return value


base_count = len(baseline)
for original, value in fallback.items():
    key = identifier(original)
    translated = usable(original, value)
    if key not in baseline and translated:
        baseline[key] = translated
full_added = len(baseline) - base_count
for original, value in segments.items():
    key = identifier(original)
    translated = usable(original, value)
    if key not in baseline and translated:
        baseline[key] = translated
segments_added = len(baseline) - base_count - full_added

for original, translation in unit_review.items():
    baseline[identifier(original)] = translation
    if "・" in original and not original.endswith("EX"):
        short_aliases.setdefault(original.split("・")[0], translation.split("·")[0])
for original, translation in short_aliases.items():
    baseline[identifier(original)] = translation
    baseline[identifier(original + "さん")] = translation

for index, original in enumerate(help_sources):
    translation = help_review[str(index)]
    if original.count("[page]") != translation.count("[page]"):
        raise ValueError(f"Page break count differs on help entry {index}")
    baseline[identifier(original)] = translation

all_sources = {source for source, _ in candidates}
unmatched = set(extra_review) - all_sources
if unmatched:
    raise ValueError(f"Extra reviewed translations have {len(unmatched)} unmatched source strings")
for original, translation in extra_review.items():
    if Counter(tags.findall(translation)) != Counter(tags.findall(original)):
        raise ValueError(f"Formatting tags differ in a manually reviewed string: {identifier(original)}")
    baseline[identifier(original)] = translation

structured = 0
for original, groups in candidates:
    notice = (reward_notice(original) if "m_gift_content.json" in groups else
              recruitment_notice(original) if "gachaEntranceInfo.js" in groups else None)
    if not notice:
        continue
    baseline[identifier(original)] = notice.replace("\n", "\\n") if "\\n" in original else notice
    if "\\n" in original:
        baseline[identifier(original.replace("\\n", "\n"))] = notice
    structured += 1

args.output.write_text(json.dumps(baseline, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
print(json.dumps({"priorEntries": base_count, "newFullEntries": full_added, "newFragments": segments_added,
                  "helpReviewed": len(help_sources), "unitNamesReviewed": len(unit_review),
                  "otherReviewed": len(extra_review), "structuredNotices": structured, "entries": len(baseline)}))
