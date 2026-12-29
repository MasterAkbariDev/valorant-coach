"""Authorized Twitch Helix VOD metadata discovery & local frame dataset collector.

SECURITY:
  - Reads TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET from .env.local / environment.
  - NEVER logs, prints, or persists credentials or access tokens.
  - Uses only official Twitch Helix endpoints (client_credentials).
  - Never bypasses DRM, subscriber gates, or unauthorized video downloads.

DATA HYGIENE:
  - For third-party Twitch VOD frames, `is_my_death` is ALWAYS set to None (unknown)
    because we do not assume the streamer is the user.
  - Visual indicator (`yellow_right_indicator`) is stored separately from `is_my_death`.
  - Every sample stores full provenance metadata (vod_id, channel_id, timestamp, resolution, session).
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import cv2

from baseline_cv import analyze_frame, load_templates

ROOT = Path(__file__).resolve().parent.parent
REPO_ROOT = ROOT.parent.parent
DATASET_DIR = ROOT / "dataset"
FRAMES_DIR = DATASET_DIR / "frames"
CROPS_DIR = DATASET_DIR / "portrait_crops"
META_DIR = DATASET_DIR / "metadata"

TWITCH_TOKEN_URL = "https://id.twitch.tv/oauth2/token"
TWITCH_HELIX_BASE = "https://api.twitch.tv/helix"
VALORANT_GAME_ID = "516575"


def load_env_credentials() -> tuple[str, str]:
    """Load Twitch credentials from env or .env.local/.env without exposing values."""
    cid = os.environ.get("TWITCH_CLIENT_ID", "").strip()
    csec = os.environ.get("TWITCH_CLIENT_SECRET", "").strip()
    if cid and csec:
        return cid, csec

    for fname in (".env.local", ".env"):
        p = REPO_ROOT / fname
        if not p.exists():
            continue
        for line in p.read_text(encoding="utf-8").splitlines():
            s = line.strip()
            if not s or s.startswith("#") or "=" not in s:
                continue
            k, v = s.split("=", 1)
            k = k.strip()
            v = v.strip().strip('"').strip("'")
            if k == "TWITCH_CLIENT_ID" and not cid:
                cid = v
            elif k == "TWITCH_CLIENT_SECRET" and not csec:
                csec = v

    if not cid or not csec:
        raise RuntimeError(
            "Missing TWITCH_CLIENT_ID or TWITCH_CLIENT_SECRET in environment / .env.local."
        )
    return cid, csec


def fetch_app_token(client_id: str, client_secret: str) -> str:
    body = urllib.parse.urlencode(
        {
            "client_id": client_id,
            "client_secret": client_secret,
            "grant_type": "client_credentials",
        }
    ).encode("utf-8")
    req = urllib.request.Request(TWITCH_TOKEN_URL, data=body, method="POST")
    with urllib.request.urlopen(req, timeout=20) as resp:
        payload = json.loads(resp.read().decode("utf-8"))
    token = payload.get("access_token", "")
    if not token:
        raise RuntimeError("Twitch OAuth token response did not include an access token.")
    return token


def helix_get(client_id: str, token: str, path: str, params: dict[str, Any]) -> list[dict[str, Any]]:
    query = urllib.parse.urlencode(
        {k: v for k, v in params.items() if v is not None and v != ""}
    )
    url = f"{TWITCH_HELIX_BASE}{path}?{query}"
    req = urllib.request.Request(
        url,
        headers={
            "Client-Id": client_id,
            "Authorization": f"Bearer {token}",
            "Accept": "application/json",
        },
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        payload = json.loads(resp.read().decode("utf-8"))
    return payload.get("data", [])


def discover_valorant_vods(limit_streams: int = 10, vods_per_stream: int = 2) -> Path:
    """Query Twitch Helix for active VALORANT streams and their recent public archive VODs."""
    META_DIR.mkdir(parents=True, exist_ok=True)
    cid, csec = load_env_credentials()
    token = fetch_app_token(cid, csec)

    streams = helix_get(
        cid,
        token,
        "/streams",
        {"game_id": VALORANT_GAME_ID, "first": max(1, min(50, limit_streams))},
    )

    records: list[dict[str, Any]] = []
    for stream in streams:
        user_id = stream.get("user_id", "")
        if not user_id:
            continue
        vods = helix_get(
            cid,
            token,
            "/videos",
            {"user_id": user_id, "type": "archive", "first": max(1, min(10, vods_per_stream))},
        )
        for vod in vods:
            if vod.get("viewable") != "public":
                continue
            records.append(
                {
                    "channel_id": user_id,
                    "channel_login": stream.get("user_login"),
                    "channel_name": stream.get("user_name"),
                    "vod_id": vod.get("id"),
                    "title": vod.get("title"),
                    "url": vod.get("url"),
                    "duration": vod.get("duration"),
                    "created_at": vod.get("created_at"),
                    "language": vod.get("language"),
                    "viewable": vod.get("viewable"),
                    "game_id": VALORANT_GAME_ID,
                    "session_group_id": f"twitch_{user_id}_{vod.get('id')}",
                }
            )
        time.sleep(0.08)

    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    out_path = META_DIR / f"twitch_vods_{stamp}.json"
    summary = {
        "collected_at": stamp,
        "source": "twitch_helix_api",
        "game_id": VALORANT_GAME_ID,
        "streams_checked": len(streams),
        "public_vods_found": len(records),
        "vods": records,
    }
    out_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(f"Discovered {len(records)} public VALORANT VODs across {len(streams)} streams -> {out_path}")
    return out_path


def extract_and_scan_local_video(
    video_path: Path,
    vod_id: str,
    channel_id: str,
    start_sec: float,
    end_sec: float,
    step_sec: float,
) -> Path:
    """Extract authorized local VOD frames via FFmpeg, scan for death indicators, and save provenance."""
    FRAMES_DIR.mkdir(parents=True, exist_ok=True)
    CROPS_DIR.mkdir(parents=True, exist_ok=True)
    META_DIR.mkdir(parents=True, exist_ok=True)

    templates = load_templates()
    session_id = f"twitch_{channel_id}_{vod_id}"
    samples: list[dict[str, Any]] = []

    ts = start_sec
    while ts <= end_sec:
        frame_name = f"{session_id}_{int(round(ts * 1000)):09d}.png"
        frame_path = FRAMES_DIR / frame_name
        cmd = [
            "ffmpeg",
            "-y",
            "-loglevel",
            "error",
            "-ss",
            f"{ts:.3f}",
            "-i",
            str(video_path),
            "-frames:v",
            "1",
            str(frame_path),
        ]
        proc = subprocess.run(cmd, check=False)
        if proc.returncode != 0 or not frame_path.exists():
            ts += step_sec
            continue

        frame = cv2.imread(str(frame_path), cv2.IMREAD_COLOR)
        if frame is None:
            ts += step_sec
            continue

        # Third-party Twitch VOD => pov_mode=False so is_my_death stays None (unknown)
        res = analyze_frame(frame, templates, pov_mode=False)
        death_candidates = [e for e in res["entries"] if e["yellow_right_indicator"]]

        if not death_candidates:
            # Avoid storing irrelevant non-death frames
            frame_path.unlink(missing_ok=True)
            ts += step_sec
            continue

        for idx, entry in enumerate(death_candidates):
            stem = frame_path.stem
            kx, ky, kw, kh = entry["killer_portrait_bbox"]
            vx, vy, vw, vh = entry["victim_portrait_bbox"]
            if kw > 0 and kh > 0:
                cv2.imwrite(
                    str(CROPS_DIR / f"{stem}_e{idx}_killer_{entry['killer_agent']}.png"),
                    frame[ky : ky + kh, kx : kx + kw],
                )
            if vw > 0 and vh > 0:
                cv2.imwrite(
                    str(CROPS_DIR / f"{stem}_e{idx}_victim_{entry['victim_agent']}.png"),
                    frame[vy : vy + vh, vx : vx + vw],
                )

        samples.append(
            {
                "frame_file": frame_name,
                "source_vod_id": vod_id,
                "twitch_channel_id": channel_id,
                "vod_timestamp_sec": round(ts, 3),
                "resolution": f"{res['width']}x{res['height']}",
                "annotation_status": "needs_review",
                "session_group_id": session_id,
                "entries": death_candidates,
            }
        )
        ts += step_sec

    out_path = META_DIR / f"collected_{session_id}.json"
    out_path.write_text(json.dumps({"session_group_id": session_id, "samples": samples}, indent=2), encoding="utf-8")
    print(f"Collected {len(samples)} death-indicator frames -> {out_path}")
    return out_path


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--discover", action="store_true", help="Discover public VALORANT VOD metadata via Twitch Helix")
    parser.add_argument("--limit-streams", type=int, default=10)
    parser.add_argument("--vods-per-stream", type=int, default=2)
    parser.add_argument("--video", type=Path, help="Authorized local video file to extract death-candidate frames from")
    parser.add_argument("--vod-id", default="local")
    parser.add_argument("--channel-id", default="unknown")
    parser.add_argument("--start", type=float, default=0.0)
    parser.add_argument("--end", type=float, default=60.0)
    parser.add_argument("--step", type=float, default=2.0)
    args = parser.parse_args()

    if args.discover:
        discover_valorant_vods(args.limit_streams, args.vods_per_stream)
    elif args.video:
        extract_and_scan_local_video(
            args.video, args.vod_id, args.channel_id, args.start, args.end, args.step
        )
    else:
        parser.print_help()


if __name__ == "__main__":
    main()
