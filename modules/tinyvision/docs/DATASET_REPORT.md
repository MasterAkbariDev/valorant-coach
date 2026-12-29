# TinyVision — Dataset Analysis Report

Generated from `modules/tinyvision/Samples/` (all **42 original PNGs preserved untouched**).

## 1. Dataset Summary

| Metric | Value |
| --- | --- |
| Total images | **42** |
| Format | **100% PNG, 8-bit RGBA** (`PNG:RGBA`) |
| File size (min / max / avg) | **1.85 MB / 4.06 MB / 3.10 MB** |
| Primary resolution | **2559×1439** (26 of 42 images) |
| Minor crop variations | **16 images** (`2531×1439` to `2558×1439`, `1421` to `1438` tall — Snipping Tool edge drag) |
| Exact SHA-256 duplicates | **0** |
| Near-duplicates (`dHash` Hamming ≤ 6) | **0** |
| Capture window | `2026-12-28 13:24:09` → `13:30:00` (**351 seconds / ~5.9 minutes**) |

> [!WARNING]
> **Session-Leakage Risk:** All 42 screenshots come from a single ~6-minute capture session (mostly Competitive + Team Deathmatch on 2560×1440). Do **not** randomly split frames for training/testing and do **not** claim broad cross-match or cross-HUD-scale generalization until additional screenshots from independent matches, maps, HUD scales, and Twitch VOD captures are collected.

## 2. Visual Verification Findings (Inspected Directly from Pixels)

1. **Kill-feed location:** Fixed top-right corner (`x ≈ 72%–99.6%`, `y ≈ 8%–27%`), stacking vertically downward (observed 1 to 5 rows).
2. **Portrait geometry (critical finding):**
   - Official Valorant `killfeedPortrait` assets from `valorant-api.com` are **2:1 wide** (rendered ~`76×38px` at 1440p).
   - Resizing them to square `40×40` ruined template correlation (`19.6%` match rate). Preserving the true **2:1 (`64×32`) aspect ratio** jumped baseline matches to **`60.0%` (`90/150`)** with **`3.2×` lower latency**.
   - **Left side = killer portrait** (normal orientation).
   - **Right side = victim portrait** (horizontally mirrored).
   - Small detached **assist portraits** can appear to the left of the killer banner (observed in `132409`, `132621`, `132906`).
3. **Yellow indicator semantics (visually verified):**
   - **Golden-yellow border + outer pointer arrow on the RIGHT (victim side)** → **`is_my_death: true`** (verified across `132409`, `132500`, `132621`, `132801`, `133000`).
   - **Golden-yellow border + outer pointer arrow on the LEFT (killer side)** → **`is_my_kill: true`** (verified in `132906` row 3: `Zetaツ` Reyna → enemy Reyna).
   - **No yellow border** → teammate or enemy event (`is_my_death: false`, `is_my_kill: false`).
4. **Why player names are unreliable (verified directly):**
   - Observed Arabic RTL names (`الشيخ بسيس`), CJK names (`艾斯卡诺123456789...`, `精神的な問題`), and Streamer Mode / anonymous agent-name masking (`Reyna` replacing player name in `132500`, `132621`, `132906`).
   - **Agent portraits must be the primary identifier.**
5. **Occlusion & noise observed:**
   - In Team Deathmatch with 4–5 stacked kill-feed rows (`132906`), the **in-game FPS / Network RTT / Shooting Error graphs overlap rows 4–5**, heavily occluding victim portraits.
   - New agent **`Hush`** appears frequently in the dataset; live roster fetching from `valorant-api.com` captured **all 30 current playable agents** (including `Hush`, `Miks`, `Tejo`, `Veto`, `Vyse`, `Waylay`).

## 3. Baseline Approach A (OpenCV 2:1 Template Matching)

| Condition | Images Detected | Entries | `is_my_death` | Known Portraits | Avg Latency (Python/OpenCV) | Agreement vs Clean |
| --- | --- | --- | --- | --- | --- | --- |
| Clean (`1440p`) | 38 / 42 | 75 | 28 | 90 / 150 (`60.0%`) | 44.96 ms | 100.0% |
| Scaled `1080p` | 39 / 42 | 75 | 28 | 93 / 150 (`62.0%`) | 45.51 ms | 89.0% |
| Scaled `720p` | 39 / 42 | 69 | 24 | 85 / 138 (`61.6%`) | 41.27 ms | 89.7% |
| `JPEG q=50` | 37 / 42 | 68 | 26 | 83 / 136 (`61.0%`) | 40.32 ms | 85.1% |
| `720p + JPEG q=30 + blur` | 31 / 42 | 57 | 20 | 64 / 114 (`56.1%`) | 33.58 ms | **67.9%** |

## 4. Architecture Recommendation

1. **Is OpenCV alone sufficient?**
   - **Partially.** On clean `1440p` / `1080p` / `720p` captures, Approach A template matching achieves strong precision on unobstructed portraits (e.g., `breach 0.84`, `phoenix 0.86`, `reyna 0.76`, `clove 0.59`) and reliably identifies `is_my_death` / `is_my_kill` via the yellow border.
   - However, **under heavy Twitch VOD degradation (`720p + q=30 + blur`), agreement drops to `67.9%`**, and killer-side horizontal localization is sensitive to variable-width weapon icons and detached assist portraits.
2. **Is a custom neural network (Approach B) justified?**
   - **Not yet on 42 unreviewed screenshots.** First, manually review `modules/tinyvision/annotations/annotations.json` and expand the dataset across multiple matches/days.
   - Once you have **300–500+ reviewed portrait crops** across all 30 agents (+ `unknown` / occluded), a tiny CNN (`< 2 MB` INT8 ONNX) trained with JPEG/blur/scale augmentations will meaningfully outperform template matching on compressed Twitch VOD frames.
3. **Current recommended production path:**
   - Use **Approach A (pure Rust `tinyvision` binary)** as the fast, zero-dependency, CPU-parallel baseline with explicit `unknown` / `occluded` reporting so unreadable frames **never** count as contradictions during Twitch VOD verification.
