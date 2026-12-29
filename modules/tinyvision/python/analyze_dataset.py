"""Inspect all screenshots in modules/tinyvision/Samples/ and emit dataset_analysis.json."""

from __future__ import annotations

import hashlib
import json
import re
from collections import Counter
from datetime import datetime
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SAMPLES_DIR = ROOT / "Samples"
DATA_DIR = ROOT / "data"
NAME_TS_RE = re.compile(r"(\d{4}-\d{2}-\d{2})\s+(\d{2})(\d{2})(\d{2})")


def dhash(img: Image.Image, hash_size: int = 8) -> int:
    gray = img.convert("L").resize((hash_size + 1, hash_size), Image.Resampling.LANCZOS)
    arr = np.asarray(gray, dtype=np.int16)
    diff = arr[:, 1:] > arr[:, :-1]
    bits = diff.flatten()
    value = 0
    for b in bits:
        value = (value << 1) | int(b)
    return value


def hamming(a: int, b: int) -> int:
    return (a ^ b).bit_count()


def parse_timestamp(name: str) -> datetime | None:
    m = NAME_TS_RE.search(name)
    if not m:
        return None
    date_part, hh, mm, ss = m.groups()
    return datetime.strptime(f"{date_part} {hh}:{mm}:{ss}", "%Y-%m-%d %H:%M:%S")


def main() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    paths = sorted(
        p for p in SAMPLES_DIR.iterdir() if p.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp"}
    )

    dims_counter: Counter[str] = Counter()
    mode_counter: Counter[str] = Counter()
    sha_map: dict[str, str] = {}
    exact_duplicates: list[tuple[str, str]] = []
    dhashes: list[tuple[str, int]] = []
    timestamps: list[datetime] = []
    items = []
    sizes = []

    for path in paths:
        raw = path.read_bytes()
        sizes.append(len(raw))
        sha = hashlib.sha256(raw).hexdigest()
        if sha in sha_map:
            exact_duplicates.append((sha_map[sha], path.name))
        else:
            sha_map[sha] = path.name

        with Image.open(path) as img:
            w, h = img.size
            dims_counter[f"{w}x{h}"] += 1
            mode_counter[f"{img.format}:{img.mode}"] += 1
            ph = dhash(img)
            dhashes.append((path.name, ph))

            # Analyze top-right kill-feed region color energy & brightness
            kf_box = (int(w * 0.74), int(h * 0.055), int(w * 0.996), int(h * 0.25))
            kf = np.asarray(img.convert("RGB").crop(kf_box), dtype=np.float32)
            # Warm Valorant yellow indicator mask (approx R>190, G>175, B<140)
            yellow_px = int(
                np.sum((kf[:, :, 0] > 195) & (kf[:, :, 1] > 175) & (kf[:, :, 2] < 145))
            )
            mean_luma = float(kf.mean())
            std_luma = float(kf.std())

        ts = parse_timestamp(path.name)
        if ts:
            timestamps.append(ts)

        items.append(
            {
                "filename": path.name,
                "width": w,
                "height": h,
                "aspect_ratio": round(w / h, 4),
                "size_bytes": len(raw),
                "sha256": sha[:16],
                "dhash": f"{ph:016x}",
                "captured_at": ts.isoformat() if ts else None,
                "killfeed_mean_luma": round(mean_luma, 2),
                "killfeed_std_luma": round(std_luma, 2),
                "killfeed_yellow_pixels": yellow_px,
            }
        )

    # Near-duplicates via dHash Hamming distance <= 6
    near_duplicates = []
    for i in range(len(dhashes)):
        for j in range(i + 1, len(dhashes)):
            dist = hamming(dhashes[i][1], dhashes[j][1])
            if dist <= 6:
                near_duplicates.append(
                    {"a": dhashes[i][0], "b": dhashes[j][0], "hamming_distance": dist}
                )

    timestamps.sort()
    session_span_seconds = (
        int((timestamps[-1] - timestamps[0]).total_seconds()) if len(timestamps) >= 2 else 0
    )

    report = {
        "total_images": len(items),
        "samples_dir": str(SAMPLES_DIR),
        "formats": dict(mode_counter),
        "dimensions": dict(dims_counter.most_common()),
        "file_size_mb": {
            "min": round(min(sizes) / 1e6, 2) if sizes else 0,
            "max": round(max(sizes) / 1e6, 2) if sizes else 0,
            "avg": round((sum(sizes) / len(sizes)) / 1e6, 2) if sizes else 0,
        },
        "exact_duplicates": exact_duplicates,
        "near_duplicates_hamming_le_6": near_duplicates,
        "capture_window": {
            "first": timestamps[0].isoformat() if timestamps else None,
            "last": timestamps[-1].isoformat() if timestamps else None,
            "span_seconds": session_span_seconds,
            "warning": (
                "All 42 screenshots were captured within ~6 minutes in one session. "
                "Do not claim broad cross-match generalization until images from independent matches/resolutions are added."
            ),
        },
        "images": items,
    }

    out_path = DATA_DIR / "dataset_analysis.json"
    out_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"Analyzed {len(items)} images -> {out_path}")
    print("Exact duplicates:", len(exact_duplicates))
    print("Near duplicates (dHash <= 6):", len(near_duplicates))
    print("Session span (s):", session_span_seconds)


if __name__ == "__main__":
    main()
