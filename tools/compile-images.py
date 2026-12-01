import argparse
import json
import plistlib
import re
from collections import defaultdict
from pathlib import Path, PurePosixPath


parser = argparse.ArgumentParser()
parser.add_argument("archive", type=Path)
parser.add_argument("index", type=Path)
parser.add_argument("ocr", type=Path)
parser.add_argument("ocr_candidates", type=Path)
parser.add_argument("translations", type=Path)
parser.add_argument("output", type=Path)
parser.add_argument("--rotated", type=Path)
args = parser.parse_args()

index = json.loads(args.index.read_text(encoding="utf-8"))
files = {entry["path"]: entry for entry in index["files"]}
image_names = {str(PurePosixPath(name).with_suffix("")): PurePosixPath(name).name for name in files
               if name.startswith("res/texture/") and name.endswith((".webp", ".png", ".jpg"))}
translated = json.loads(args.translations.read_text(encoding="utf-8")) if args.translations.exists() else {}
glossary = json.loads((Path(__file__).resolve().parents[1] / "localization" / "glossary.json").read_text(encoding="utf-8"))
translated.update(glossary)
image_review = json.loads((Path(__file__).resolve().parent / "image-review.json").read_text(encoding="utf-8"))
translated.update(image_review)
marks = defaultdict(list)
frame_regions = defaultdict(list)
kana = re.compile(r"[\u3041-\u3096\u30a1-\u30fa]")
han = re.compile(r"[\u3400-\u9fff]")
short_sentence = re.compile(r"^(?:现在[，, ]*)?(?:我们|我|你|它们)[^。！？.!?]{0,25}[。！？.!?]$")
conversational = re.compile(r"私|僕|俺|あなた|わたし|きみ|君|たち|よう|ください|です|かな|だぞ|だよ")


def mark(name, shape, area, text, **style):
    x, y, width, height, rotated = shape
    left, top, text_width, text_height = area
    if min(left, top) < 0 or left + text_width > width or top + text_height > height:
        raise ValueError(f"Text area exceeds sprite dimensions: {name} {shape} {area}")
    marks[name].append({"frame": shape, "area": area, "text": text, **style})
    if rotated:
        frame_regions[name].append((x + height - top - text_height, y + left, text_height, text_width))
    else:
        frame_regions[name].append((x + left, y + top, text_width, text_height))


battle = {
    "df-if-util-fastfoward-btn": ([12, 3, 40, 18], "快进"),
    "df-if-util-pause-btn": ([14, 3, 36, 18], "暂停"),
    "df-if-util-play-btn": ([14, 3, 36, 18], "继续"),
    "df-if-util-sortie-change": ([7, 9, 34, 20], "切换"),
    "df-if-util-sortie-point": ([9, 6, 35, 34], "出战\n地点"),
    "df-if-util-sortie-point-enable": ([13, 8, 35, 34], "出战\n地点"),
    "df-if-util-unit-close-mouseover-btn": ([0, 0, 70, 36], "关闭"),
}
wide_battle = {
    "giveup-btn": "撤退", "rematch-btn": "重新挑战", "resume-btn": "返回战斗", "retry-btn": "重开",
    "move-cancel-btn": "取消\n移动", "move-disabled-btn": "无法\n移动", "select-cancel-btn": "取消\n选择",
    "shortcut-action-btn": "操作键", "shortcut-select-btn": "选择键", "shortcut-btn": "查看快捷键",
    "start": "战斗开始", "end": "战斗结束", "repatriate-btn": "归队", "repatriate-btn-S": "归队",
    "repatriate-btn-XS": "归队",
}
skill_types = ["攻击", "减益", "强化", "支援", "特殊", "变化"]
boosts = {
    "1-2": "强化 I › II", "2-3": "强化 II › III", "3-4": "强化 III › IV",
    "3-4-max": "强化 III › 满", "4-5-max": "强化 IV › 满", "full": "强化已满！",
}
for key, text in boosts.items():
    battle[f"df-if-util-boost-{key}-btn"] = ([8, 8, 82, 25], text)

guides = [
    ([253, 163, 192, 83], "消耗法力\n派政灵出战"),
    ([19, 181, 181, 84], "选择政灵\n准备移动"),
    ([124, 234, 170, 85], "前往摧毁\n堡垒！"),
    ([194, 264, 260, 87], "法力已足够\n再派一名政灵出战"),
    ([49, 53, 525, 120], "已经攻下堡垒！\n乘势进攻，拿下敌城。"),
]
titles = {
    "tt-if-util-book-read": ([7, 22, 69, 28], "游戏手册"),
    "tt-if-util-game-start": ([133, 35, 239, 36], "开始游戏"),
    "tt-if-util-press-start": ([31, 17, 219, 42], "点击开始"),
    "tt-if-util-sound-caution": ([117, 3, 408, 23], "游戏会播放声音，请留意音量。"),
    "tt-if-util-data-repair": ([16, 12, 52, 42], "修复\n数据"),
    "tt-if-util-main-title": ([386, 389, 361, 65], "政剑宣言"),
}
home_arrows = {
    "go-to-exchange-btn": "兑换处", "go-to-party-btn": "前往编队", "go-to-shop-btn": "前往商店",
    "go-to-trade-btn": "前往国库",
}
home_buttons = {
    "info-help-view-image-btn": "查看图片", "open-btn-costume-exchange": "前往兑换处",
    "open-btn-item-detail-list": "查看详情", "open-btn-item-select-player": "选择政灵",
    "open-btn-scout-entrance-disable": "定向招募", "open-btn-scout-entrance": "定向招募",
    "open-btn-special-stage-entrance-disable": "特别战斗", "open-btn-special-stage-entrance": "特别战斗",
    "stored-party-call-btn": "载入预设", "stored-party-register-btn": "保存预设",
}
home_overlays = {
    "affair": ([0, 0, 1, 1], "城镇\n振兴"),
    "party": ([0, 0, 1, 1], "编队"),
    "shop": ([0, 0, 1, 1], "商店"),
    "info-help": ([0.08, 0.64, 0.84, 0.36], "帮助"),
    "info-picture-book": ([0.10, 0.63, 0.80, 0.37], "图鉴"),
    "info-quest": ([0.03, 0.61, 0.94, 0.39], "任务"),
    "info-setting": ([0.07, 0.64, 0.86, 0.36], "设置"),
    "submenu-end": ([0.035, 0.02, 0.93, 0.94], "退出\n游戏"),
}


def relative_area(width, height, parts):
    return [round(width * parts[0]), round(height * parts[1]),
            round(width * parts[2]), round(height * parts[3])]

with args.archive.open("rb") as archive:
    for name, image in image_names.items():
        leaf = PurePosixPath(name).name
        if not (leaf in {"df-if-util", "df-map-effecter-common-00", "df-map-stage-path-00-01-01", "tt-if-util",
                          "cm-scenario-0001", "hm-if-util-01", "hm-if-util-02"}
                or leaf.startswith("df-player-")):
            continue
        entry = files.get(name + ".plist")
        if not entry or "offset" not in entry:
            continue
        archive.seek(index["base"] + int(entry["offset"]))
        frames = plistlib.loads(archive.read(entry["size"])).get("frames", {})
        for frame, spec in frames.items():
            key = PurePosixPath(frame).stem
            if "textureRect" not in spec:
                continue
            shape = [*map(int, re.findall(r"-?\d+", spec["textureRect"])), bool(spec.get("textureRotated"))]
            width, height = shape[2:4]
            if key in battle:
                area, text = battle[key]
                mark(image, shape, area, text, erase="clear" if key.endswith("close-mouseover-btn") else "auto")
            suffix = key.removeprefix("df-if-util-")
            if suffix in wide_battle:
                area = [round(width * 0.11), round(height * 0.23), round(width * 0.78), round(height * 0.57)]
                mark(image, shape, area, wide_battle[suffix])
            skill = re.fullmatch(r"(?:party-leader-)?skill-([1-6])-btn(-XS|-S)?", suffix)
            if skill:
                kind, small = skill.groups()
                word = skill_types[int(kind) - 1]
                if suffix.startswith("party-leader"):
                    mark(image, shape, [5, 9, width - 10, height - 17], word + "技能", vertical=True, erase="horizontal")
                else:
                    mark(image, shape, [3, 9, width - 6, height - 18], word if small else word + "技能")
            if key in titles:
                area, text = titles[key]
                if key.endswith("main-title"):
                    mark(image, shape, area, text, color="#fff6d9", stroke="#172c70", size=44,
                         panel="#152d59", panelBorder="#dfb85c")
                else:
                    mark(image, shape, area, text, color="#171310" if key.endswith("book-read") else "#fff4d1",
                         stroke="#fff6d9" if key.endswith("book-read") else "#37200e")
            if leaf.startswith("hm-if-util-"):
                suffix = key.removeprefix("hm-if-util-")
                if suffix in home_arrows:
                    area = relative_area(width, height, [0.17, 0.12, 0.74, 0.74])
                    mark(image, shape, area, home_arrows[suffix], color="#4a310d", stroke="#fff5cb")
                if suffix in home_buttons:
                    area = relative_area(width, height, [0.08, 0.19, 0.84, 0.63])
                    mark(image, shape, area, home_buttons[suffix], color="#e4d8b4" if suffix.endswith("disable") else "#fff5d6",
                         stroke="#382100")
                if suffix in home_overlays:
                    ratios, text = home_overlays[suffix]
                    mark(image, shape, relative_area(width, height, ratios), text, color="#fff5d6", stroke="#362316", erase="clear")
                if suffix in {"home-on", "home-off"}:
                    mark(image, shape, [5, 3, width - 10, 16], "设为陪伴", size=11, color="#221a10", stroke="#fff3cb")
                if suffix == "info-help-and-tutorial":
                    mark(image, shape, [17, 0, 47, 18], "帮助", erase="clear")
                    mark(image, shape, [0, 48, 64, 16], "教学", erase="clear")
                if suffix in {"sortie", "sortie2", "sortie2-disable"}:
                    area = relative_area(width, height, [0.06, 0.21 if suffix == "sortie" else 0.19, 0.88, 0.59 if suffix == "sortie" else 0.77])
                    mark(image, shape, area, "战斗" if suffix == "sortie" else "出战", color="#adbded" if suffix.endswith("disable") else "#fff1a3",
                         stroke="#142356", panel="#152d59" if suffix == "sortie" else "#192950", panelBorder="#ae8948")
            if key in {"df-if-player-ready-sortie", "df-if-player-party-leader-ready-sortie"}:
                mark(image, shape, [8, 13, 25, 74], "可出战", vertical=True, erase="horizontal",
                     color="#142122", stroke="#f3fff2")
            if key.startswith("df-map-effecter-mark-mana-"):
                mark(image, shape, [5, 29, 42, 17], "当前法力", size=12, erase="vertical")
            if key.startswith("hm-scenario-battle-guide-") and key[-2:].isdigit() and 1 <= int(key[-2:]) <= 5:
                area, text = guides[int(key[-2:]) - 1]
                mark(image, shape, area, text, erase="vertical")
            if key in {"hm-scenario-telop-01", "hm-scenario-telop-02"}:
                text = ("本游戏纯属虚构。\n与现实中的人物和团体无关。" if key.endswith("01")
                        else "真的没有任何关系。\n这只是一个少女们并肩战斗的奇幻故事。")
                mark(image, shape, [0, 0, width, height], text, erase="clear", size=35)
            if (leaf.startswith("df-player-") and re.fullmatch(r"df-if-player-.+-(?:00|01|03|04)", key)
                    and 96 <= width <= 104 and height == 100):
                mark(image, shape, [0, 73, 24, 26], "所需\n法力", size=10, erase="vertical")


def intersects(first, second):
    x, y, w, h = first
    a, b, c, d = second
    return x < a+c and a < x+w and y < b+d and b < y+h


def packed_frames(file, source):
    plist = str(PurePosixPath(file).with_suffix(".plist"))
    entry = files.get(plist)
    if not entry or "offset" not in entry:
        return []
    source.seek(index["base"] + int(entry["offset"]))
    try:
        frames = plistlib.loads(source.read(entry["size"])).get("frames", {})
    except (plistlib.InvalidFileException, ValueError):
        return []
    return [[*map(int, re.findall(r"-?\d+", frame["textureRect"])), bool(frame.get("textureRotated"))]
            for frame in frames.values() if "textureRect" in frame]


def fits_in_frame(area, shape):
    x, y, w, h = area
    left, top, width, height, rotated = shape
    packed_width, packed_height = (height, width) if rotated else (width, height)
    return x >= left and y >= top and x + w <= left + packed_width and y + h <= top + packed_height


def crop_to_frame(area, frame):
    x, y, width, height = area
    left, top, frame_width, frame_height, rotated = frame
    packed_width, packed_height = (frame_height, frame_width) if rotated else (frame_width, frame_height)
    right = min(x + width, left + packed_width)
    bottom = min(y + height, top + packed_height)
    x, y = max(x, left), max(y, top)
    return x, y, max(0, right - x), max(0, bottom - y)


def fitting_area(area, layout):
    for frame in layout:
        if fits_in_frame(area, frame):
            return area, frame
    size = area[2] * area[3]
    best_area, best_frame, best_size = area, None, size * 0.77
    for frame in layout:
        cropped = crop_to_frame(area, frame)
        cropped_size = cropped[2] * cropped[3]
        if cropped_size > best_size:
            best_area, best_frame, best_size = cropped, frame, cropped_size
    return best_area, best_frame


def image_translation(text):
    tickets = re.fullmatch(r"1回任命券(\d+)枚を使用", text)
    if tickets:
        return f"每次消耗 {tickets[1]} 张任命券"
    points = re.fullmatch(r"1回(\d+)ポイントを使用", text)
    if points:
        return f"每次消耗 {points[1]} 点"
    return translated.get(text)


manual_rectangles = sum(map(len, marks.values()))
candidates = set()
ocr_by_file = defaultdict(list)
regular_coverage = set()
rotated_coverage = set()
errors = 0
for ocr_file, coverage in [(args.ocr, regular_coverage), (args.rotated, rotated_coverage)]:
    if not ocr_file or not ocr_file.exists():
        continue
    rows = ocr_file.read_text(encoding="utf-8").split("\n")
    for row in rows:
        try:
            file, found = json.loads(row)
        except json.JSONDecodeError:
            continue
        if not isinstance(found, list):
            errors += 1
            continue
        coverage.add(file)
        if file.startswith("res/texture/"):
            ocr_by_file[file].extend(found)

with args.archive.open("rb") as ocr_source:
    for file, found in ocr_by_file.items():
        name = PurePosixPath(file).name
        layout = packed_frames(file, ocr_source) if found else []
        for entry in sorted(found, key=lambda row: row["score"] + (0.04 if row.get("rotation") else 0), reverse=True):
            text, score, box = entry["text"], entry["score"], entry["box"]
            if (score < 0.91 or len(text.strip()) < 2 or re.search(r"https?://|\.com\b", text)
                    or (not kana.search(text) and text not in glossary and (score < 0.985 or len(han.findall(text)) < 3))):
                continue
            x = max(0, min(point[0] for point in box) - 1)
            y = max(0, min(point[1] for point in box) - 1)
            width = max(point[0] for point in box) - x + 2
            height = max(point[1] for point in box) - y + 2
            area = (x, y, width, height)
            if width < 10 or height < 8 or any(intersects(area, previous) for previous in frame_regions[name]):
                continue
            area, frame = fitting_area(area, layout)
            if layout and frame is None:
                continue
            if entry.get("rotation") and (not frame or not frame[4]):
                continue
            x, y, width, height = area
            candidates.add(text)
            translation = image_translation(text)
            if not translation or translation == text or kana.search(translation) or not han.search(translation):
                continue
            if len(text) <= 18 and short_sentence.fullmatch(translation) and not conversational.search(text):
                continue
            if frame and frame[4]:
                left, top, _, frame_height, _ = frame
                local = [y - top, frame_height - (x - left) - width, height, width]
                mark(name, frame, local, translation, vertical=width > height * 1.5, erase="auto")
            else:
                marks[name].append({"area": area, "text": translation,
                                    "vertical": height > width * 1.5, "erase": "auto"})
                frame_regions[name].append(area)

args.output.write_text(json.dumps(dict(marks), ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
args.ocr_candidates.write_text(json.dumps([[text, ["texture"]] for text in sorted(candidates)], ensure_ascii=False), encoding="utf-8")
stats = dict(imagesScanned=len(regular_coverage), rotatedAtlasesScanned=len(rotated_coverage), errors=errors, candidateStrings=len(candidates),
             manualAreas=manual_rectangles, totalAreas=sum(map(len, marks.values())), imagesPatched=len(marks))
args.output.with_suffix(".audit.json").write_text(json.dumps(stats, indent=2), encoding="utf-8")
print(stats)
