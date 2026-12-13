#!/usr/bin/env python3

from __future__ import annotations

from dataclasses import dataclass
import io
from pathlib import Path
import subprocess
from typing import Literal

from PIL import Image

SOURCE_GIT_COMMIT = "3bc2dc8"
WEBP_METHOD = 4

REPO_ROOT = Path(__file__).resolve().parent.parent
TEXTURES_DIR = REPO_ROOT / "public" / "textures"

SUPERSEDED_JPGS: tuple[str, ...] = (
    "earth_day_8k.jpg",
    "earth_night_8k.jpg",
    "earth_clouds_8k.jpg",
    "earth_normal_2k.jpg",
    "earth_specular_2k.jpg",
    "moon_2k.jpg",
)


@dataclass(frozen=True)
class TextureTarget:
    output_name: str
    source_jpg: str
    width: int
    height: int
    mode: Literal["RGB", "L"]
    quality: int
    tier: Literal["boot", "hd"]


TARGETS: tuple[TextureTarget, ...] = (
    TextureTarget(
        output_name="earth_day_2k_preview.webp",
        source_jpg="earth_day_8k.jpg",
        width=2048,
        height=1024,
        mode="RGB",
        quality=78,
        tier="boot",
    ),
    TextureTarget(
        output_name="earth_night_1k_preview.webp",
        source_jpg="earth_night_8k.jpg",
        width=1024,
        height=512,
        mode="RGB",
        quality=75,
        tier="boot",
    ),
    TextureTarget(
        output_name="earth_clouds_1k_preview.webp",
        source_jpg="earth_clouds_8k.jpg",
        width=1024,
        height=512,
        mode="L",
        quality=75,
        tier="boot",
    ),
    TextureTarget(
        output_name="earth_normal_2k.webp",
        source_jpg="earth_normal_2k.jpg",
        width=2048,
        height=1024,
        mode="RGB",
        quality=85,
        tier="boot",
    ),
    TextureTarget(
        output_name="earth_specular_2k.webp",
        source_jpg="earth_specular_2k.jpg",
        width=2048,
        height=1024,
        mode="L",
        quality=82,
        tier="boot",
    ),
    TextureTarget(
        output_name="moon_1k.webp",
        source_jpg="moon_2k.jpg",
        width=1024,
        height=512,
        mode="RGB",
        quality=82,
        tier="boot",
    ),
    TextureTarget(
        output_name="earth_day_4k.webp",
        source_jpg="earth_day_8k.jpg",
        width=4096,
        height=2048,
        mode="RGB",
        quality=85,
        tier="hd",
    ),
    TextureTarget(
        output_name="earth_night_4k.webp",
        source_jpg="earth_night_8k.jpg",
        width=4096,
        height=2048,
        mode="RGB",
        quality=82,
        tier="hd",
    ),
    TextureTarget(
        output_name="earth_clouds_4k.webp",
        source_jpg="earth_clouds_8k.jpg",
        width=4096,
        height=2048,
        mode="L",
        quality=82,
        tier="hd",
    ),
)


def read_source_bytes(jpg_name: str) -> tuple[bytes, str]:
    disk_path = TEXTURES_DIR / jpg_name
    if disk_path.is_file() and disk_path.stat().st_size > 0:
        return disk_path.read_bytes(), "disk"

    git_spec = f"{SOURCE_GIT_COMMIT}:public/textures/{jpg_name}"
    raw = subprocess.check_output(
        ["git", "show", git_spec],
        cwd=REPO_ROOT,
    )
    if not raw:
        raise RuntimeError(f"Empty payload extracted from git for {git_spec}")
    return raw, f"git:{SOURCE_GIT_COMMIT}"


def clean_stale_temp_files() -> None:
    if not TEXTURES_DIR.is_dir():
        return
    for stale in TEXTURES_DIR.glob("*.webp.tmp"):
        stale.unlink(missing_ok=True)


def build_all_textures() -> None:
    TEXTURES_DIR.mkdir(parents=True, exist_ok=True)
    clean_stale_temp_files()

    targets_by_source: dict[str, list[TextureTarget]] = {}
    for target in TARGETS:
        targets_by_source.setdefault(target.source_jpg, []).append(target)

    origins: dict[str, str] = {}
    for source_jpg, group in targets_by_source.items():
        raw_bytes, origin = read_source_bytes(source_jpg)
        origins[source_jpg] = origin
        with Image.open(io.BytesIO(raw_bytes)) as src_img:
            src_img.load()
            for target in group:
                converted = (
                    src_img if src_img.mode == target.mode else src_img.convert(target.mode)
                )
                if converted.size != (target.width, target.height):
                    resized = converted.resize(
                        (target.width, target.height),
                        resample=Image.Resampling.LANCZOS,
                    )
                else:
                    resized = converted

                out_path = TEXTURES_DIR / target.output_name
                tmp_path = TEXTURES_DIR / f"{target.output_name}.tmp"
                resized.save(
                    tmp_path,
                    format="WEBP",
                    quality=target.quality,
                    method=WEBP_METHOD,
                )
                tmp_path.replace(out_path)

    sizes_bytes: dict[str, int] = {}
    for target in TARGETS:
        out_path = TEXTURES_DIR / target.output_name
        if not out_path.is_file():
            raise RuntimeError(f"Missing generated texture: {out_path}")
        byte_len = out_path.stat().st_size
        if byte_len <= 0:
            raise RuntimeError(f"Generated texture is empty: {out_path}")
        with Image.open(out_path) as check_img:
            if check_img.size != (target.width, target.height):
                raise RuntimeError(
                    f"Dimension mismatch for {target.output_name}: "
                    f"expected {(target.width, target.height)}, got {check_img.size}"
                )
            if target.mode == "L":
                sample_rgb = check_img.convert("RGB").getpixel((0, 0))
                if not (
                    isinstance(sample_rgb, tuple)
                    and len(sample_rgb) == 3
                    and sample_rgb[0] == sample_rgb[1] == sample_rgb[2]
                ):
                    raise RuntimeError(
                        f"Grayscale check failed for {target.output_name}: "
                        f"expected neutral R=G=B, got {sample_rgb}"
                    )
            elif check_img.mode != target.mode:
                raise RuntimeError(
                    f"Mode mismatch for {target.output_name}: "
                    f"expected {target.mode}, got {check_img.mode}"
                )
        sizes_bytes[target.output_name] = byte_len

    removed_jpgs: list[str] = []
    for jpg_name in SUPERSEDED_JPGS:
        jpg_path = TEXTURES_DIR / jpg_name
        if jpg_path.exists():
            jpg_path.unlink()
            removed_jpgs.append(jpg_name)

    boot_bytes = sum(sizes_bytes[t.output_name] for t in TARGETS if t.tier == "boot")
    hd_bytes = sum(sizes_bytes[t.output_name] for t in TARGETS if t.tier == "hd")
    total_bytes = boot_bytes + hd_bytes

    print(
        f"{'File':<30} {'Tier':<6} {'Dimensions':<11} {'Mode':<5} "
        f"{'Q':<4} {'Source':<12} {'Bytes':>10} {'KB':>9}"
    )
    print("-" * 93)
    for target in TARGETS:
        b = sizes_bytes[target.output_name]
        dims = f"{target.width}x{target.height}"
        src_origin = origins[target.source_jpg]
        print(
            f"{target.output_name:<30} {target.tier:<6} {dims:<11} {target.mode:<5} "
            f"{target.quality:<4} {src_origin:<12} {b:>10,} {b / 1024.0:>8.1f}"
        )
    print("-" * 93)
    print(f"Boot tier total (6 files): {boot_bytes:>10,} bytes ({boot_bytes / 1024.0:.1f} KB)")
    print(f"HD tier total   (3 files): {hd_bytes:>10,} bytes ({hd_bytes / 1024.0:.1f} KB)")
    print(f"Combined total  (9 files): {total_bytes:>10,} bytes ({total_bytes / 1024.0:.1f} KB)")
    if removed_jpgs:
        print(f"Removed superseded JPEGs ({len(removed_jpgs)}): {', '.join(removed_jpgs)}")
    else:
        print("Superseded JPEGs already absent (idempotent rerun verified).")


if __name__ == "__main__":
    build_all_textures()
