import argparse
import hashlib
import io
import json
import os
import struct
import tempfile
from contextlib import ExitStack
from pathlib import Path

from PIL import Image, ImageChops


PROJECT = Path(__file__).resolve().parents[1]
STOCK_HASH = "11919957c3dddb0a3c6c6378252c3728a5e8f18dcb68a3e5bad1704c92f8a3e9"
WEAPON_ATLAS = {"res/texture/zh-roster-weapons.webp", "res/texture/zh-roster-weapons.plist"}


def digest(file):
    file.seek(0)
    return hashlib.file_digest(file, "sha256").hexdigest()


def packed_entries(file):
    file.seek(0)
    _, header_size, _, json_size = struct.unpack("<4I", file.read(16))
    tree = json.loads(file.read(json_size))["files"]
    body = header_size + 8

    def walk(folder, prefix):
        for name, item in folder.items():
            path = prefix + name
            if "files" in item:
                yield from walk(item["files"], path + "/")
            elif "offset" in item and not item.get("unpacked"):
                yield path, (body + int(item["offset"]), item["size"])

    return dict(walk(tree, ""))


def read(file, entry):
    start, size = entry
    file.seek(start)
    data = file.read(size)
    if len(data) != size:
        raise ValueError(f"Truncated ASAR entry at {start}")
    return data


def make_header(entries):
    tree = {"files": {"res": {"files": {"texture": {"files": {}}}}}}
    textures = tree["files"]["res"]["files"]["texture"]["files"]
    offset = 0
    for name, (_, size) in entries.items():
        parts = name.split("/")[2:]
        folder = textures
        for part in parts[:-1]:
            folder = folder.setdefault(part, {"files": {}})["files"]
        folder[parts[-1]] = {"size": size, "offset": str(offset)}
        offset += size
    raw = json.dumps(tree, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    padding = (-len(raw)) % 4
    padded = len(raw) + padding
    return struct.pack("<4I", 4, 8 + padded, 4 + padded, len(raw)) + raw + bytes(padding)


def packed_box(mark):
    x, y, width, height = mark["area"]
    if "frame" in mark:
        left, top, _, frame_height, rotated = mark["frame"]
        if rotated:
            x, y = left + frame_height - y - height, top + x
            width, height = height, width
        else:
            x, y = left + x, top + y
    return x, y, x + width, y + height


def visible_changes(before, after):
    with Image.open(io.BytesIO(before)) as original, Image.open(io.BytesIO(after)) as localized:
        if original.size != localized.size:
            return None
        original, localized = original.convert("RGBA"), localized.convert("RGBA")
    # Ignore the hidden RGB values of fully transparent pixels.
    background = Image.new("RGBA", original.size, (0, 0, 0, 255))
    rgb = ImageChops.difference(Image.alpha_composite(background, original).convert("RGB"),
                               Image.alpha_composite(background, localized).convert("RGB"))
    red, green, blue = rgb.split()
    alpha = ImageChops.difference(original.getchannel("A"), localized.getchannel("A"))
    return ImageChops.lighter(ImageChops.lighter(red, green), ImageChops.lighter(blue, alpha))


def import_art(original, localized):
    if digest(original) != STOCK_HASH:
        raise ValueError("The original ASAR must be from Steam Windows 1.2.1 build 7941201")
    source_hash = digest(localized)
    base, modified = packed_entries(original), packed_entries(localized)
    marks = json.loads((PROJECT / "texture-text.json").read_text(encoding="utf-8"))
    entries, suppressed = {}, {}
    for name, target in sorted(modified.items()):
        if not name.startswith("res/texture/") or Path(name).suffix not in {".png", ".webp", ".jpg", ".jpeg", ".plist"}:
            continue
        previous = base.get(name)
        before = read(original, previous) if previous and previous[1] == target[1] else None
        after = read(localized, target) if before is not None or Path(name).name in marks else None
        if before == after and before is not None:
            continue
        entries[name] = target
        filename = Path(name).name
        if filename in marks:
            if previous and before is None:
                before = read(original, previous)
            difference = visible_changes(before, after) if before is not None else None
            covered = [mark for mark in marks[filename]
                       if difference is None or difference.crop(packed_box(mark)).getbbox()]
            if covered:
                suppressed[filename] = [[mark.get("frame"), mark["area"]] for mark in covered]

    if not entries:
        raise ValueError("No localized artwork was found")
    if WEAPON_ATLAS & entries.keys() and not WEAPON_ATLAS <= entries.keys():
        raise ValueError("The localized weapon atlas is incomplete")

    folder = PROJECT / "artwork"
    folder.mkdir(exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=folder, delete=False) as output:
        temp_archive = Path(output.name)
    try:
        with temp_archive.open("w+b") as output:
            output.write(make_header(entries))
            for entry in entries.values():
                output.write(read(localized, entry))
            output.flush()
            artwork_hash = digest(output)
        artwork_file = folder / f"downloaded-art-{artwork_hash[:16]}.asar"
        os.replace(temp_archive, artwork_file)
    finally:
        temp_archive.unlink(missing_ok=True)

    manifest = {"sourceSha256": source_hash, "artworkSha256": artwork_hash,
                "files": list(entries), "suppressed": suppressed}
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=PROJECT, delete=False) as output:
        json.dump(manifest, output, ensure_ascii=False, separators=(",", ":"))
        output.write("\n")
    os.replace(output.name, PROJECT / "artwork.json")
    print(f"Imported {len(entries)} artwork files to {artwork_file}")
    print(f"Skipped {sum(map(len, suppressed.values()))} overlapping overlay areas")


def main():
    parser = argparse.ArgumentParser(description="Import localized textures from an already patched game ASAR.")
    parser.add_argument("game", type=Path, help="Steam game installation folder")
    args = parser.parse_args()
    resources = args.game / "resources"
    with ExitStack() as stack:
        original = stack.enter_context((resources / "app.asar.seiken-zh.original").open("rb"))
        localized = stack.enter_context((resources / "app.asar").open("rb"))
        import_art(original, localized)


if __name__ == "__main__":
    main()
