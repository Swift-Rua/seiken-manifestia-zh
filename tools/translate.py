import argparse
import json
import re
import time
from collections import Counter
from pathlib import Path

import ctranslate2
import sentencepiece


parser = argparse.ArgumentParser()
parser.add_argument("input", type=Path)
parser.add_argument("model", type=Path)
parser.add_argument("output", type=Path)
parser.add_argument("--device", choices=("cpu", "cuda"), default="cpu")
parser.add_argument("--normalize-game-terms", action="store_true")
parser.add_argument("--pivot", type=Path, help="Translate through a second OPUS-MT model from English to Chinese.")
parser.add_argument("--preserve-numbers", action="store_true")
args = parser.parse_args()

japanese = re.compile(r"[\u3041-\u3096\u30a1-\u30fa\u3400-\u9fff]")
controls = r"\r\n|\r|\n|[【】♪☆★]|</?[a-zA-Z][\w:=#\-\s]*>|\[[a-zA-Z][^\[\]\n]*\]|\{\w+\}|%(?:\d+\$)?[sdif]|/[A-Za-z][\w&:+.-]*/|\\[a-zA-Z]\b"
if args.preserve_numbers:
    controls += r"|\d+(?:[.．,，]\d+)*(?:[%％倍])?"
chunks = re.compile(f"({controls})")
game_terms = (
    ("マナコストダウン", "魔力消費の軽減"), ("モチベウェーブ", "士気の波動"),
    ("マナ", "魔力"), ("戦挙区", "戦闘エリア"), ("戦挙", "戦闘"),
    ("ナイカク", "内閣"), ("シノブ", "忍"), ("ヤトー", "野党"),
    ("コッカ", "国家"), ("ブースト", "強化"), ("政霊", "精霊"),
    ("政剣", "国家の剣"), ("砦", "要塞"), ("クールタイム", "再使用までの待ち時間"),
)


def priority(groups):
    if any(group in {"interface", "wordInfo.js", "helpInfo.js", "itemInfo.js", "skillInfo.js", "m_unit.json", "playerCommonInfo.js", "stageInfo.js", "enemyInfo.js", "texture"} for group in groups):
        return 0
    if "scenarioInfo.js" in groups:
        return 1
    return 2


def read_existing(file):
    rows = {}
    if file.exists():
        for line in file.read_text(encoding="utf-8").split("\n"):
            try:
                original, translated = json.loads(line)
                rows[original] = translated
            except ValueError:
                continue
    return rows


def normalize(text, source):
    text = text.replace("政灵魂", "政灵").replace("政治灵魂", "政灵").replace("政霊", "政灵")
    if "政霊" in source:
        text = text.replace("精灵", "政灵")
    if "マナ" in source:
        text = text.replace("魔力", "法力").replace("魔法值", "法力值").replace("玛纳", "法力").replace("马纳", "法力")
    if "砦" in source:
        text = text.replace("要塞", "堡垒")
    if "政剣" in source:
        text = text.replace("国家之剑", "政剑").replace("国家的剑", "政剑")
    if "モチベウェーブ" in source:
        for term in ("动机波", "摩蒂贝波", "激励波", "动力波", "动机浪潮", "士气波动", "士气波"):
            text = text.replace(term, "斗志波")
    return text


def prepare(source):
    if not args.normalize_game_terms:
        return source
    for original, common_term in game_terms:
        source = source.replace(original, common_term)
    return source.replace("～", "ー").replace("〜", "ー").replace("…", "...").replace("　", " ")


rows = sorted(json.loads(args.input.read_text(encoding="utf-8")), key=lambda row: priority(row[1]))
cache_file = args.output.with_suffix(".segments.jsonl")
done = read_existing(cache_file)
segments = {}
for text, groups in rows:
    for part in chunks.split(text)[::2]:
        part = part.strip()
        if part and japanese.search(part) and part not in done:
            segments.setdefault(part, priority(groups))

def load_model(model):
    return ctranslate2.Translator(str(model), device=args.device,
                                  compute_type="int8_float16" if args.device == "cuda" else "int8",
                                  intra_threads=8 if args.device == "cpu" else 1)


def sp(model, file):
    return sentencepiece.SentencePieceProcessor(model_file=str(model / file))


class Marian:
    def __init__(self, model):
        self.translator = load_model(model)
        self.source = sp(model, "source.spm")
        self.target = sp(model, "target.spm")

    def translate(self, sources):
        encoded = [self.source.encode(source, out_type=str) + ["</s>"] for source in sources]
        results = self.translator.translate_batch(encoded, beam_size=1, max_input_length=256,
                                                  max_decoding_length=min(256, max(map(len, encoded)) * 2 + 18))
        return [self.target.decode(result.hypotheses[0]).strip() for result in results]


if args.pivot:
    first = Marian(args.model)
    second = Marian(args.pivot)

    def translate_batch(sources):
        return second.translate(first.translate(sources))
else:
    tokenizer = sp(args.model, "sentencepiece.bpe.model")
    translator = load_model(args.model)

    def translate_batch(sources):
        encoded = [tokenizer.encode(source, out_type=str) + ["</s>", "jpn_Jpan"] for source in sources]
        results = translator.translate_batch(encoded, target_prefix=[["zho_Hans"]] * len(sources),
                                             beam_size=1, max_input_length=256,
                                             max_decoding_length=min(256, max(map(len, encoded)) * 2 + 10),
                                             repetition_penalty=1.08, no_repeat_ngram_size=4)
        return [tokenizer.decode(result.hypotheses[0][1:]).strip() for result in results]


ordered = sorted(segments.items(), key=lambda item: (item[1], len(item[0])))
print(f"Translating {len(ordered)} segments on {args.device}, checkpoint has {len(done)}", flush=True)
started = time.monotonic()
batch_size = 64 if args.device == "cuda" else 32
with cache_file.open("a", encoding="utf-8", buffering=1) as cache:
    for start in range(0, len(ordered), batch_size):
        sources = [source for source, group in ordered[start:start + batch_size]]
        results = translate_batch([prepare(source) for source in sources])
        for source, translated in zip(sources, results):
            translated = normalize(translated, source)
            cache.write(json.dumps([source, translated], ensure_ascii=False) + "\n")
            done[source] = translated
        if start % (batch_size * 8) == 0:
            print(f"Segments translated: {min(start + batch_size, len(ordered))}/{len(ordered)} in {time.monotonic() - started:.1f}s", flush=True)

translated_rows = {}
counts = Counter()
for text, groups in rows:
    parts = chunks.split(text)
    for index in range(0, len(parts), 2):
        part = parts[index]
        key = part.strip()
        translated = done.get(key)
        if translated and japanese.search(translated):
            left = len(part) - len(part.lstrip())
            right = len(part.rstrip())
            parts[index] = part[:left] + translated + part[right:]
    result = "".join(parts)
    if result != text:
        translated_rows[text] = result
        counts.update(groups)
args.output.write_text(json.dumps(translated_rows, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
print(f"Translated dictionary: {len(translated_rows)}/{len(rows)} entries, {len(counts)} source groups", flush=True)
