import argparse
import concurrent.futures
import io
import json
import logging
import re
import threading
from pathlib import Path

import numpy as np
from PIL import Image
from rapidocr import RapidOCR


work = threading.local()
image_extension = re.compile(r"\.(?:png|webp|jpe?g)$", re.I)
japanese = re.compile(r"[\u3041-\u3096\u30a1-\u30fa\u3400-\u9fff]")


def scan(entry):
    if not hasattr(work, "ocr"):
        work.ocr = RapidOCR(params={
            "Global.use_cls": False,
            "EngineConfig.onnxruntime.use_cuda": args.device == "cuda",
            "EngineConfig.onnxruntime.intra_op_num_threads": 2,
            "EngineConfig.onnxruntime.inter_op_num_threads": 1,
            "Det.limit_type": "max",
            "Det.limit_side_len": 1280,
        })
        work.archive = args.archive.open("rb")
    work.archive.seek(index["base"] + int(entry["offset"]))
    with Image.open(io.BytesIO(work.archive.read(entry["size"]))) as source:
        if min(source.size) < 10:
            return entry["path"], []
        pixels = source.convert("RGBA")
    original_width = pixels.width
    if args.rotated_atlases:
        pixels = pixels.transpose(Image.Transpose.ROTATE_90)
    background = Image.new("RGBA", pixels.size, (78, 80, 86, 255))
    background.alpha_composite(pixels)
    image = np.asarray(background.convert("RGB"))[:, :, ::-1].copy()
    result = work.ocr(image)
    if result.txts is None:
        return entry["path"], []
    matches = []
    for text, score, box in zip(result.txts, result.scores, result.boxes):
        if japanese.search(text) and score >= 0.63:
            points = box.astype(int).tolist()
            if args.rotated_atlases:
                points = [[original_width - 1 - y, x] for x, y in points]
            matches.append({"text": text, "score": round(float(score), 3), "box": points,
                            "rotation": 90 if args.rotated_atlases else 0})
    return entry["path"], matches


def priority(entry):
    name = entry["path"].split("/")[-1]
    if re.search(r"(?:^tt-|^df-|^hm-|^cm-).*(?:if-|tutorial|result|title|menu|panel|help|dialog|button|board)", name):
        return 0
    if re.search(r"map-|anime|anim-|sound|font|chara|illust", name):
        return 2
    return 1


parser = argparse.ArgumentParser()
parser.add_argument("archive", type=Path)
parser.add_argument("index", type=Path)
parser.add_argument("output", type=Path)
parser.add_argument("--workers", type=int, default=4)
parser.add_argument("--device", choices=("cpu", "cuda"), default="cpu")
parser.add_argument("--rotated-atlases", action="store_true")
args = parser.parse_args()
logging.getLogger("RapidOCR").setLevel(logging.ERROR)
index = json.loads(args.index.read_text(encoding="utf-8"))
done = set()
if args.output.exists():
    for line in args.output.read_text(encoding="utf-8").split("\n"):
        try:
            done.add(json.loads(line)[0])
        except json.JSONDecodeError:
            continue
rotated = set()
if args.rotated_atlases:
    with args.archive.open("rb") as archive:
        for item in index["files"]:
            if not item["path"].startswith("res/texture/") or not item["path"].endswith(".plist") or "offset" not in item:
                continue
            archive.seek(index["base"] + int(item["offset"]))
            data = archive.read(item["size"])
            if re.search(rb"<key>textureRotated</key>\s*<true\s*/>", data):
                rotated.add(item["path"][:-6])

images = sorted((item for item in index["files"] if item["path"].startswith("res/")
                 and image_extension.search(item["path"]) and "offset" in item and item["path"] not in done
                 and (not args.rotated_atlases or item["path"].rsplit(".", 1)[0] in rotated)), key=priority)

with args.output.open("a", encoding="utf-8", buffering=1) as out, concurrent.futures.ThreadPoolExecutor(args.workers) as pool:
    for start in range(0, len(images), 32):
        futures = {pool.submit(scan, entry): entry for entry in images[start:start + 32]}
        for future in concurrent.futures.as_completed(futures):
            entry = futures[future]
            try:
                row = future.result()
            except Exception as error:
                row = (entry["path"], {"error": str(error)})
            out.write(json.dumps(row, ensure_ascii=False) + "\n")
        if start % 128 == 0 or start + 32 >= len(images):
            print(f"Images scanned: {len(done) + min(start + 32, len(images))}/{len(done) + len(images)}", flush=True)
