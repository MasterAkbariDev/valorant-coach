# TinyVision — Valorant Kill Feed Recognition Engine

Lightweight, CPU-first Valorant kill-feed recognition engine built alongside `valorant-coach`.

## Directory Layout

- `Samples/` — Original 42 screenshots (**preserved untouched**).
- `templates/` — Canonical 30-agent `killfeedPortrait` PNGs + `manifest.json` fetched from `valorant-api.com`.
- `annotations/annotations.json` — Draft COCO-equivalent annotations (`status: draft_needs_manual_review`).
- `data/` — Generated analysis reports (`dataset_analysis.json`, `baseline_benchmark.json`).
- `docs/DATASET_REPORT.md` — Full empirical analysis of the 42 screenshots & architecture recommendation.
- `python/` — Isolated Python workspace (`fetch_templates.py`, `analyze_dataset.py`, `baseline_cv.py`).
- `rust/` — Production pure-Rust inference binary (`tinyvision`) with Rayon parallelism & FFmpeg frame extraction.

## Reproducible Commands

### 1. Python setup & baseline
```powershell
python -m venv modules/tinyvision/.venv
modules/tinyvision/.venv/Scripts/pip install pillow numpy opencv-python-headless
modules/tinyvision/.venv/Scripts/python modules/tinyvision/python/fetch_templates.py
modules/tinyvision/.venv/Scripts/python modules/tinyvision/python/analyze_dataset.py
modules/tinyvision/.venv/Scripts/python modules/tinyvision/python/baseline_cv.py --annotate --benchmark
```

### 2. Rust production binary
```powershell
cargo build --release --manifest-path modules/tinyvision/rust/Cargo.toml

# Single image (JSON input/output)
./modules/tinyvision/rust/target/release/tinyvision.exe `
  --templates modules/tinyvision/templates `
  --json '{"image_path":"modules/tinyvision/Samples/Screenshot 2026-12-28 132409.png"}'

# Batch benchmark across all 42 screenshots (Rayon parallel)
./modules/tinyvision/rust/target/release/tinyvision.exe `
  --templates modules/tinyvision/templates `
  --bench modules/tinyvision/Samples

# Future Twitch VOD frame extraction via FFmpeg
./modules/tinyvision/rust/target/release/tinyvision.exe `
  --extract-frame path/to/vod.mp4 123.5 out_frame.png
```

## Adding More Screenshots & Retraining

1. Drop new screenshots into a **separate session folder** (e.g., `Samples_session_02/`) so train/val/test splits remain **session-grouped** (never mix frames from the same match across train & test).
2. Re-run `fetch_templates.py` whenever Riot releases a new agent.
3. Re-run `baseline_cv.py --annotate` to draft annotations, then manually verify `entry_bbox`, `killer_agent`, `victim_agent`, `is_my_death`, and `occluded` flags in `annotations/annotations.json`.
4. Once `>= 300` reviewed crops are collected across multiple matches/resolutions, train a compact CNN classifier (`< 6 MB` ONNX INT8) in `python/` using realistic Twitch-VOD augmentations (JPEG q=30–80, 720p/1080p scale, mild Gaussian blur, slight brightness/contrast jitter).
