"""Improved Approach A: Death-first OpenCV kill-feed localization & portrait matcher.

Pipeline (localization and classification strictly separated):
  Frame -> Kill-feed ROI -> Banner row localization -> Yellow indicator detection
        -> Victim (mirrored) & Killer portrait extraction -> 2:1 ZNCC template matching
        -> Structured event (with explicit unknown / occluded handling)

Key distinction:
  - Visual indicator: `yellow_right_indicator` / `yellow_left_indicator`
  - Semantic event: `is_my_death` (true | false | None)
    * In `pov_mode=True` (user's own screenshots), yellow_right => is_my_death=True
    * In `pov_mode=False` (third-party Twitch VOD frames), is_my_death=None (unknown)
      unless the POV player is explicitly verified.
"""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path
from typing import Any

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
SAMPLES_DIR = ROOT / "Samples"
TEMPLATES_DIR = ROOT / "templates"
DATASET_DIR = ROOT / "dataset"

REF_W = 2560.0
REF_H = 1440.0

# Tight top-right kill-feed search box excluding Combat Report header below
KF_X0 = 0.72
KF_X1 = 0.996
KF_Y0 = 0.075
KF_Y1 = 0.255

# Canonical Valorant `killfeedPortrait` aspect ratio is 2:1
TPL_W = 64
TPL_H = 32
MATCH_THRESHOLD = 0.48
OCCLUDED_THRESHOLD = 0.40
MIN_MARGIN = 0.035


def load_templates() -> list[dict[str, Any]]:
    manifest_path = TEMPLATES_DIR / "manifest.json"
    if not manifest_path.exists():
        raise FileNotFoundError(f"Missing {manifest_path}. Run fetch_templates.py first.")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    templates = []
    for agent in manifest["agents"]:
        img_path = TEMPLATES_DIR / agent["file"]
        rgba = cv2.imread(str(img_path), cv2.IMREAD_UNCHANGED)
        if rgba is None:
            continue
        if rgba.ndim == 2:
            rgba = cv2.cvtColor(rgba, cv2.COLOR_GRAY2BGRA)
        elif rgba.shape[2] == 3:
            alpha = np.full((rgba.shape[0], rgba.shape[1], 1), 255, dtype=np.uint8)
            rgba = np.concatenate([rgba, alpha], axis=2)

        bgr = rgba[:, :, :3].astype(np.float32)
        a = rgba[:, :, 3:4].astype(np.float32) / 255.0
        # Composite onto mid-dark neutral background typical of kill-feed banners
        bg = np.full_like(bgr, 85.0)
        comp = np.clip(bgr * a + bg * (1.0 - a), 0, 255).astype(np.uint8)
        mask = (a[:, :, 0] > 0.35).astype(np.uint8) * 255

        norm_img = cv2.resize(comp, (TPL_W, TPL_H), interpolation=cv2.INTER_AREA)
        norm_mask = cv2.resize(mask, (TPL_W, TPL_H), interpolation=cv2.INTER_NEAREST)
        flip_img = cv2.flip(norm_img, 1)
        flip_mask = cv2.flip(norm_mask, 1)

        templates.append(
            {
                "slug": agent["slug"],
                "display_name": agent["display_name"],
                "normal": norm_img,
                "normal_mask": norm_mask,
                "flipped": flip_img,
                "flipped_mask": flip_mask,
            }
        )
    return templates


def yellow_border_score(bgr: np.ndarray) -> float:
    """Fraction of bright golden-yellow pixels (Valorant local-player highlight)."""
    if bgr.size == 0:
        return 0.0
    hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV)
    mask = cv2.inRange(hsv, np.array([18, 70, 170]), np.array([38, 255, 255]))
    return float(np.count_nonzero(mask)) / float(mask.size)


def detect_entry_rows(frame_bgr: np.ndarray) -> list[tuple[int, int, int, int]]:
    """Locate kill-feed banners using Valorant's exact fixed-slot vertical grid.

    Empirically measured at 2560x1440 across all samples:
      Slot 0: y=127..172 (height=45px, stride=52px, gap=7px)
      Slot 1: y=179..224
      Slot 2: y=231..276
      Slot 3: y=283..328
      Slot 4: y=335..380
    """
    h, w = frame_bgr.shape[:2]
    scale_x = w / REF_W
    scale_y = h / REF_H

    rx0 = int(round(w * KF_X0))
    rx1 = int(round(w * KF_X1))

    y_start_norm = 127.0 / REF_H
    row_h_norm = 45.0 / REF_H
    stride_norm = 52.0 / REF_H

    entries: list[tuple[int, int, int, int]] = []
    y_base = int(round(y_start_norm * h))
    # Auto-snap vertically for slightly cropped screenshots (e.g. 2557x1421 Snipping Tool edge drag)
    row_h_px = max(14, int(round(row_h_norm * h)))
    stride_px = max(16, int(round(stride_norm * h)))
    strip_x0 = int(round(w * 0.88))
    strip_x1 = int(round(w * 0.992))

    def slot_score(y0: int, y1: int, slot_idx: int = 0) -> tuple[bool, float]:
        if y0 < 0 or y1 >= h or y1 - y0 < 14:
            return (False, 0.0)
        band_bgr = frame_bgr[y0:y1, strip_x0:strip_x1]
        if band_bgr.size == 0:
            return (False, 0.0)
        band_hsv = cv2.cvtColor(band_bgr, cv2.COLOR_BGR2HSV)
        fill_density = float(np.mean((band_hsv[:, :, 1] > 40) & (band_hsv[:, :, 2] > 68)))

        # Per-column mean absolute gradient across top/bottom borders (prevents yellow/dark cancellation!)
        top_row = cv2.cvtColor(frame_bgr[y0 : y0 + 1, strip_x0:strip_x1], cv2.COLOR_BGR2GRAY).astype(np.float32)
        above_row = cv2.cvtColor(frame_bgr[max(0, y0 - 2) : max(0, y0 - 2) + 1, strip_x0:strip_x1], cv2.COLOR_BGR2GRAY).astype(np.float32)
        top_grad = float(np.mean(np.abs(top_row - above_row))) if top_row.shape == above_row.shape and top_row.size else 0.0

        bot_row = cv2.cvtColor(frame_bgr[y1 - 1 : y1, strip_x0:strip_x1], cv2.COLOR_BGR2GRAY).astype(np.float32)
        below_y = min(h - 1, y1 + 1)
        below_row = cv2.cvtColor(frame_bgr[below_y : below_y + 1, strip_x0:strip_x1], cv2.COLOR_BGR2GRAY).astype(np.float32)
        bot_grad = float(np.mean(np.abs(bot_row - below_row))) if bot_row.shape == below_row.shape and bot_row.size else 0.0

        # Tighter thresholds on lower slots (2..4) prevent blurry Combat Report headers from leaking in
        min_fill = 0.34 if slot_idx <= 1 else 0.44
        min_jump = 12.0 if slot_idx <= 1 else 15.0
        jump = max(top_grad, bot_grad)
        return (fill_density > min_fill and jump > min_jump, fill_density * jump)

    # Check exact default y_base first; only search small negative/positive offset if Slot 0 misses
    if not slot_score(y_base, y_base + row_h_px, 0)[0]:
        best_dy = 0
        best_sc = 0.0
        for dy in (-18, -14, -10, -6, -3, 3, 6, 10):
            ok, sc = slot_score(y_base + dy, y_base + dy + row_h_px, 0)
            if ok and sc > best_sc:
                best_sc = sc
                best_dy = dy
        y_base += best_dy

    for slot in range(5):
        y0 = y_base + slot * stride_px
        y1 = y0 + row_h_px
        if y1 >= h or y1 - y0 < 14:
            break

        has_banner, _ = slot_score(y0, y1, slot)
        if not has_banner:
            break

        # Find exact right and left edges of this banner
        row_roi = frame_bgr[y0:y1, rx0:rx1]
        row_hsv = cv2.cvtColor(row_roi, cv2.COLOR_BGR2HSV)
        col_mask = (row_hsv[:, :, 1] > 45) & (row_hsv[:, :, 2] > 65)
        col_active = col_mask.mean(axis=0) > 0.35

        x_right_rel = -1
        for x in range(row_roi.shape[1] - 1, -1, -1):
            if col_active[x]:
                x_right_rel = x
                break
        if x_right_rel < 0:
            break
        x_right_abs = rx0 + x_right_rel
        if x_right_abs < int(round(w * 0.94)):
            break

        x_left_rel = x_right_rel
        gap = 0
        inner_min_x = max(0, x_right_rel - int(round(390 * scale_x)))
        max_outer_gap = max(10, int(round(18 * scale_x)))
        max_inner_gap = max(24, int(round(95 * scale_x)))
        for x in range(x_right_rel, -1, -1):
            if col_active[x]:
                x_left_rel = x
                gap = 0
            else:
                gap += 1
                allowed = max_outer_gap if x < inner_min_x else max_inner_gap
                if gap > allowed:
                    break

        min_banner_w = max(80, int(round(240 * scale_x)))
        if (x_right_rel - x_left_rel) >= min_banner_w:
            entries.append((rx0 + x_left_rel, y0, x_right_abs, y1))

    return entries


def slide_match(
    window_bgr: np.ndarray,
    templates: list[dict[str, Any]],
    side: str,
) -> tuple[str, float, float, int]:
    """Slide 2:1 agent templates across a horizontal banner window."""
    if window_bgr.size == 0 or window_bgr.shape[0] < 12 or window_bgr.shape[1] < 24:
        return ("unknown", 0.0, 0.0, 0)

    scale = TPL_H / float(window_bgr.shape[0])
    scaled_w = max(TPL_W, int(round(window_bgr.shape[1] * scale)))
    scaled = cv2.resize(window_bgr, (scaled_w, TPL_H), interpolation=cv2.INTER_AREA)

    use_flipped = side == "victim"
    scores: list[tuple[float, str, int]] = []
    for tpl in templates:
        t_img = tpl["flipped"] if use_flipped else tpl["normal"]
        t_mask = tpl["flipped_mask"] if use_flipped else tpl["normal_mask"]
        res = cv2.matchTemplate(scaled, t_img, cv2.TM_CCOEFF_NORMED, mask=t_mask)
        _, max_val, _, max_loc = cv2.minMaxLoc(res)
        if not np.isfinite(max_val):
            max_val = -1.0
        scores.append((float(max_val), tpl["slug"], int(round(max_loc[0] / scale))))

    scores.sort(key=lambda item: item[0], reverse=True)
    best_score, best_slug, best_x = scores[0]
    second_score = scores[1][0] if len(scores) > 1 else 0.0
    margin = best_score - second_score

    if best_score < MATCH_THRESHOLD or margin < MIN_MARGIN:
        return ("unknown", round(best_score, 4), round(margin, 4), best_x)
    return (best_slug, round(best_score, 4), round(margin, 4), best_x)


def analyze_frame(
    frame_bgr: np.ndarray,
    templates: list[dict[str, Any]],
    *,
    pov_mode: bool = True,
) -> dict[str, Any]:
    rows = detect_entry_rows(frame_bgr)
    entries: list[dict[str, Any]] = []
    h, w = frame_bgr.shape[:2]

    for x0, y0, x1, y1 in rows:
        bh = y1 - y0
        pw = int(round(bh * 2.0))
        bw = x1 - x0

        # Victim portrait sits flush at the right edge (mirrored)
        vx0 = max(x0, x1 - int(round(pw * 1.35)))
        v_agent, v_score, v_margin, v_off = slide_match(
            frame_bgr[y0:y1, vx0:x1], templates, "victim"
        )
        v_box_x = vx0 + v_off

        # Killer portrait: wider left-side search window handles variable name/weapon widths
        # while avoiding the victim portrait on the right.
        kx0 = max(int(round(w * KF_X0)), x0 - int(round(pw * 0.45)))
        kx1 = min(vx0, x1 - int(round(pw * 1.65)))
        if kx1 - kx0 < pw:
            kx1 = min(x1, x0 + int(round(pw * 1.6)))
            kx0 = max(0, x0)
        k_agent, k_score, k_margin, k_off = slide_match(
            frame_bgr[y0:y1, kx0:kx1], templates, "killer"
        )
        k_box_x = kx0 + k_off

        # Visual yellow indicator detection (include tiny outer arrow past x1!)
        edge_w = max(pw, int(round(bw * 0.25)))
        right_arrow_pad = max(4, int(round(10 * (w / REF_W))))
        left_yellow = yellow_border_score(frame_bgr[y0:y1, max(0, x0 - right_arrow_pad) : min(x1, x0 + edge_w)])
        right_yellow = yellow_border_score(frame_bgr[y0:y1, max(x0, x1 - edge_w) : min(w, x1 + right_arrow_pad)])

        yellow_right = right_yellow > 0.042 and right_yellow > left_yellow * 1.4
        yellow_left = left_yellow > 0.042 and left_yellow > right_yellow * 1.4

        is_my_death: bool | None = bool(yellow_right) if pov_mode else None
        is_my_kill: bool | None = bool(yellow_left) if pov_mode else None

        occluded = k_score < OCCLUDED_THRESHOLD or v_score < OCCLUDED_THRESHOLD
        confidence = round(max(0.0, min(1.0, (k_score + v_score) / 2.0)), 4)

        entries.append(
            {
                "entry_bbox": [x0, y0, bw, bh],
                "killer_portrait_bbox": [k_box_x, y0, min(w - k_box_x, pw), bh],
                "victim_portrait_bbox": [v_box_x, y0, min(w - v_box_x, pw), bh],
                "killer_agent": k_agent,
                "killer_confidence": k_score,
                "killer_margin": k_margin,
                "victim_agent": v_agent,
                "victim_confidence": v_score,
                "victim_margin": v_margin,
                "yellow_right_indicator": bool(yellow_right),
                "yellow_left_indicator": bool(yellow_left),
                "yellow_left_ratio": round(left_yellow, 4),
                "yellow_right_ratio": round(right_yellow, 4),
                "is_my_death": is_my_death,
                "is_my_kill": is_my_kill,
                "readable": not occluded,
                "occluded": bool(occluded),
                "confidence": confidence,
            }
        )

    # Sort death entries first inside each frame (primary objective = death detection)
    entries.sort(key=lambda e: (not bool(e["yellow_right_indicator"]), e["entry_bbox"][1]))

    return {
        "detected": len(entries) > 0,
        "width": w,
        "height": h,
        "pov_mode": pov_mode,
        "death_entries_count": sum(1 for e in entries if e["yellow_right_indicator"]),
        "entries": entries,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--image", help="Run inference on a single image path")
    parser.add_argument("--no-pov", action="store_true", help="Third-party VOD mode (is_my_death=null)")
    parser.add_argument("--annotate", action="store_true", help="Write updated draft annotations.json")
    parser.add_argument("--export-crops", action="store_true", help="Export killer/victim crops to dataset/portrait_crops")
    args = parser.parse_args()

    templates = load_templates()
    pov_mode = not args.no_pov

    if args.image:
        frame = cv2.imread(args.image, cv2.IMREAD_COLOR)
        if frame is None:
            raise FileNotFoundError(f"Could not read {args.image}")
        print(json.dumps(analyze_frame(frame, templates, pov_mode=pov_mode), indent=2))
        return

    paths = sorted(p for p in SAMPLES_DIR.iterdir() if p.suffix.lower() == ".png")
    if args.annotate or args.export_crops:
        out_dir = ROOT / "annotations"
        out_dir.mkdir(parents=True, exist_ok=True)
        crops_dir = DATASET_DIR / "portrait_crops"
        if args.export_crops:
            crops_dir.mkdir(parents=True, exist_ok=True)

        categories = [
            {"id": idx + 1, "name": t["slug"], "display_name": t["display_name"]}
            for idx, t in enumerate(templates)
        ] + [{"id": len(templates) + 1, "name": "unknown", "display_name": "Unknown"}]

        dataset = {
            "version": "0.2.0",
            "status": "draft_needs_manual_review",
            "primary_target": "is_my_death",
            "categories": categories,
            "images": [],
        }

        total_entries = 0
        death_entries = 0
        matched_portraits = 0
        total_portraits = 0
        t0 = time.perf_counter()

        for img_id, path in enumerate(paths, start=1):
            frame = cv2.imread(str(path), cv2.IMREAD_COLOR)
            if frame is None:
                continue
            res = analyze_frame(frame, templates, pov_mode=pov_mode)
            total_entries += len(res["entries"])
            death_entries += res["death_entries_count"]

            for idx, e in enumerate(res["entries"]):
                total_portraits += 2
                if e["killer_agent"] != "unknown":
                    matched_portraits += 1
                if e["victim_agent"] != "unknown":
                    matched_portraits += 1

                if args.export_crops:
                    stem = path.stem.replace(" ", "_")
                    kx, ky, kw, kh = e["killer_portrait_bbox"]
                    vx, vy, vw, vh = e["victim_portrait_bbox"]
                    if kw > 0 and kh > 0:
                        cv2.imwrite(str(crops_dir / f"{stem}_e{idx}_killer_{e['killer_agent']}.png"), frame[ky : ky + kh, kx : kx + kw])
                    if vw > 0 and vh > 0:
                        cv2.imwrite(str(crops_dir / f"{stem}_e{idx}_victim_{e['victim_agent']}.png"), frame[vy : vy + vh, vx : vx + vw])

            dataset["images"].append(
                {
                    "id": img_id,
                    "file_name": path.name,
                    "source_session": "local_samples_2026_12_28",
                    "width": res["width"],
                    "height": res["height"],
                    "review_status": "needs_review",
                    "entries": res["entries"],
                }
            )

        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        ann_path = out_dir / "annotations.json"
        ann_path.write_text(json.dumps(dataset, indent=2), encoding="utf-8")
        print(
            f"Updated {ann_path} in {elapsed_ms:.0f}ms: "
            f"{len(dataset['images'])} images, {total_entries} entries, "
            f"{death_entries} yellow-right death entries, "
            f"{matched_portraits}/{total_portraits} portraits matched"
        )


if __name__ == "__main__":
    main()
