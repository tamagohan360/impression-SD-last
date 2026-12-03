"""round2/images に入れた画像から追加調査専用の一覧を作成する。"""
import argparse
import json
from pathlib import Path
import re

COLORS = {"red", "blue", "yellow", "green", "black", "white"}
EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}
HERE = Path(__file__).resolve().parent


def build(images_dir):
    if not images_dir.is_dir():
        raise ValueError(f"画像フォルダが見つかりません: {images_dir}")
    manifest = []
    seen = set()
    for image in sorted(images_dir.rglob("*")):
        if not image.is_file() or image.suffix.lower() not in EXTENSIONS:
            continue
        parts = image.relative_to(images_dir).parts
        if any(p.startswith(".") or p == "__MACOSX" for p in parts):
            continue
        if "original" in image.stem.lower() or any(p.lower() == "original" for p in parts[:-1]):
            continue
        if len(parts) == 3:
            colors = COLORS.intersection(re.split(r"[^a-z]+", image.stem.lower()))
            if len(colors) != 1:
                raise ValueError(f"ファイル名から色を1つ特定できません: {image}")
            color = colors.pop()
        elif len(parts) == 4 and parts[2].lower() in COLORS:
            color = parts[2].lower()
        else:
            raise ValueError(f"画像の配置を確認してください: {image}")
        category, original_id = parts[:2]
        image_id = f"{category}__{original_id}__{color}"
        if image_id in seen:
            raise ValueError(f"同じ服・元画像・色のファイルが複数あります: {image}")
        seen.add(image_id)
        manifest.append(dict(imageId=image_id, category=category, originalId=original_id,
                             color=color, path="/".join(["images", *parts])))
    if len(manifest) != 180:
        raise ValueError(f"9グループ×20枚で180枚必要です。現在は {len(manifest)} 枚です。")
    return manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--images-dir", type=Path, default=HERE / "images",
                        help="アップロード時に round2/images として配置するフォルダ")
    parser.add_argument("--output", type=Path, default=HERE / "manifest.json")
    args = parser.parse_args()
    try:
        manifest = build(args.images_dir)
    except ValueError as e:
        parser.exit(1, f"エラー: {e}\n")
    args.output.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{args.output.name} を作成しました（{len(manifest)}枚）。")


if __name__ == "__main__":
    main()
