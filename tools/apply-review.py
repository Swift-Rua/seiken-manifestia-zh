import argparse
import hashlib
import json
from pathlib import Path


parser = argparse.ArgumentParser()
parser.add_argument("pending", type=Path)
parser.add_argument("review", type=Path)
parser.add_argument("dictionary", type=Path)
args = parser.parse_args()

rows = json.loads(args.pending.read_text(encoding="utf-8"))
review = json.loads(args.review.read_text(encoding="utf-8"))
dictionary = json.loads(args.dictionary.read_text(encoding="utf-8"))
if set(map(int, review)) != set(range(len(rows))):
    raise ValueError("Manual review must include one translation for every pending row")

for index, (source, _) in enumerate(rows):
    key = hashlib.sha256(source.encode("utf-8")).hexdigest()[:24]
    dictionary[key] = review[str(index)]
args.dictionary.write_text(json.dumps(dictionary, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
print(f"Applied {len(review)} final reviewed strings.")
