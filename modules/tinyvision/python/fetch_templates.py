"""Download canonical Valorant agent portraits from valorant-api.com."""

from __future__ import annotations

import json
import re
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TEMPLATES_DIR = ROOT / "templates"
API_URL = "https://valorant-api.com/v1/agents?isPlayableCharacter=true"


def slugify(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", name.strip().lower()).strip("_")


def main() -> None:
    TEMPLATES_DIR.mkdir(parents=True, exist_ok=True)
    req = urllib.request.Request(API_URL, headers={"User-Agent": "TinyVision/0.1"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        payload = json.loads(resp.read().decode("utf-8"))

    agents = sorted(payload.get("data", []), key=lambda a: a.get("displayName", ""))
    manifest = {
        "source": API_URL,
        "count": 0,
        "agents": [],
    }

    for agent in agents:
        name = agent.get("displayName", "").strip()
        uuid = agent.get("uuid", "")
        icon_url = agent.get("displayIcon") or agent.get("killfeedPortrait")
        killfeed_url = agent.get("killfeedPortrait") or icon_url
        if not name or not icon_url:
            continue

        slug = slugify(name)
        out_path = TEMPLATES_DIR / f"{slug}.png"
        icon_req = urllib.request.Request(killfeed_url, headers={"User-Agent": "TinyVision/0.1"})
        with urllib.request.urlopen(icon_req, timeout=30) as img_resp:
            out_path.write_bytes(img_resp.read())

        manifest["agents"].append(
            {
                "slug": slug,
                "display_name": name,
                "uuid": uuid,
                "file": out_path.name,
                "source_url": killfeed_url,
                "kind": "killfeed_portrait" if agent.get("killfeedPortrait") else "display_icon",
            }
        )

    manifest["count"] = len(manifest["agents"])
    (TEMPLATES_DIR / "manifest.json").write_text(
        json.dumps(manifest, indent=2), encoding="utf-8"
    )
    print(f"Downloaded {manifest['count']} agent templates to {TEMPLATES_DIR}")


if __name__ == "__main__":
    main()
