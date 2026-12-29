"""Evaluate TinyVision v0.4.0 across resolutions and Twitch-VOD degradations."""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any

import cv2
import numpy as np

from baseline_cv import SAMPLES_DIR, ROOT, analyze_frame, load_templates


def degrade(frame: np.ndarray, mode: str) -> np.ndarray:
    if mode == "clean":
        return frame
    if mode == "1080p":
        return cv2.resize(frame, (1920, 1080), interpolation=cv2.INTER_AREA)
    if mode == "720p":
        return cv2.resize(frame, (1280, 720), interpolation=cv2.INTER_AREA)
    if mode == "jpeg_q50":
        ok, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 50])
        return cv2.imdecode(buf, cv2.IMREAD_COLOR) if ok else frame
    if mode == "brightness_contrast":
        return np.clip(frame.astype(np.float32) * 1.12 - 14.0, 0, 255).astype(np.uint8)
    if mode == "720p_jpeg_q30_blur":
        small = cv2.resize(frame, (1280, 720), interpolation=cv2.INTER_AREA)
        blur = cv2.GaussianBlur(small, (3, 3), 0.7)
        ok, buf = cv2.imencode(".jpg", blur, [cv2.IMWRITE_JPEG_QUALITY, 30])
        return cv2.imdecode(buf, cv2.IMREAD_COLOR) if ok else blur
    return frame


def main() -> None:
    templates = load_templates()
    paths = sorted(p for p in SAMPLES_DIR.iterdir() if p.suffix.lower() == ".png")
    modes = ["clean", "1080p", "720p", "jpeg_q50", "brightness_contrast", "720p_jpeg_q30_blur"]

    results: dict[str, Any] = {}
    clean_sigs: dict[str, list[tuple[str, str, bool]]] = {}

    for mode in modes:
        lat_ms = []
        detected = 0
        death_imgs = 0
        total_entries = 0
        known_portraits = 0
        total_portraits = 0
        agree = 0
        comp = 0

        for p in paths:
            frame = cv2.imread(str(p), cv2.IMREAD_COLOR)
            if frame is None:
                continue
            test = degrade(frame, mode)
            t0 = time.perf_counter()
            res = analyze_frame(test, templates, pov_mode=True)
            lat_ms.append((time.perf_counter() - t0) * 1000.0)

            if res["detected"]:
                detected += 1
            if res["death_entries_count"] > 0:
                death_imgs += 1
            total_entries += len(res["entries"])
            for e in res["entries"]:
                total_portraits += 2
                if e["killer_agent"] != "unknown":
                    known_portraits += 1
                if e["victim_agent"] != "unknown":
                    known_portraits += 1

            sig = [(e["killer_agent"], e["victim_agent"], bool(e["yellow_right_indicator"])) for e in res["entries"]]
            if mode == "clean":
                clean_sigs[p.name] = sig
            else:
                ref = clean_sigs.get(p.name, [])
                for a, b in zip(ref, sig):
                    comp += 1
                    if a == b:
                        agree += 1

        results[mode] = {
            "images_detected": detected,
            "images_with_death_indicator": death_imgs,
            "total_entries": total_entries,
            "known_portraits": known_portraits,
            "total_portraits": total_portraits,
            "known_rate_pct": round(100.0 * known_portraits / total_portraits, 1) if total_portraits else 0.0,
            "avg_latency_ms": round(sum(lat_ms) / len(lat_ms), 2) if lat_ms else 0.0,
            "agreement_vs_clean_pct": round(100.0 * agree / comp, 1) if comp else (100.0 if mode == "clean" else 0.0),
        }

    out = ROOT / "data" / "v040_benchmark.json"
    out.write_text(json.dumps(results, indent=2), encoding="utf-8")
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()
