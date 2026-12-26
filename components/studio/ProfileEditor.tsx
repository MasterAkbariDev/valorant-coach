"use client";

import { useState } from "react";
import { updateStudioProfile, type StudioProfile } from "@/lib/sensitivity/studio-client";
import { validateHardwareConfig, validateRiotLink } from "@/lib/sensitivity/validation";
import type { AimingStyle, GripStyle, RiotRegionCode } from "@/lib/sensitivity/types";

const REGIONS: RiotRegionCode[] = ["eu", "na", "ap", "kr", "latam", "br"];

function parseOptionalNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

export default function ProfileEditor({
  profile,
  onUpdated,
}: {
  profile: StudioProfile;
  onUpdated: (profile: StudioProfile) => void;
}) {
  const [displayLabel, setDisplayLabel] = useState(profile.displayLabel);
  const [linkedRiotId, setLinkedRiotId] = useState(profile.linkedRiotId ?? "");
  const [linkedRegion, setLinkedRegion] = useState<RiotRegionCode | "">(profile.linkedRegion ?? "");
  const [mouseModel, setMouseModel] = useState(profile.hardware.mouseModel ?? "");
  const [mouseDpi, setMouseDpi] = useState(String(profile.hardware.mouseDpi));
  const [pollingRateHz, setPollingRateHz] = useState(
    profile.hardware.pollingRateHz ? String(profile.hardware.pollingRateHz) : "",
  );
  const [mousepadWidthCm, setMousepadWidthCm] = useState(
    profile.hardware.mousepadWidthCm ? String(profile.hardware.mousepadWidthCm) : "",
  );
  const [mousepadHeightCm, setMousepadHeightCm] = useState(
    profile.hardware.mousepadHeightCm ? String(profile.hardware.mousepadHeightCm) : "",
  );
  const [usableWidthCm, setUsableWidthCm] = useState(
    profile.hardware.usableWidthCm ? String(profile.hardware.usableWidthCm) : "",
  );
  const [gripStyle, setGripStyle] = useState<GripStyle>(profile.hardware.gripStyle);
  const [aimingStyle, setAimingStyle] = useState<AimingStyle>(profile.hardware.aimingStyle);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [savedMsg, setSavedMsg] = useState("");

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSavedMsg("");

    const hwCheck = validateHardwareConfig({
      mouseModel: mouseModel || null,
      mouseDpi: Number(mouseDpi),
      pollingRateHz: parseOptionalNumber(pollingRateHz),
      mousepadWidthCm: parseOptionalNumber(mousepadWidthCm),
      mousepadHeightCm: parseOptionalNumber(mousepadHeightCm),
      usableWidthCm: parseOptionalNumber(usableWidthCm),
      gripStyle,
      aimingStyle,
    });
    if (!hwCheck.ok) {
      setError(hwCheck.errors.join(" "));
      return;
    }

    const linkCheck = validateRiotLink({
      linkedRiotId: linkedRiotId || null,
      linkedRegion: linkedRegion || null,
    });
    if (!linkCheck.ok) {
      setError(linkCheck.errors.join(" "));
      return;
    }

    setBusy(true);
    const result = await updateStudioProfile({
      profileId: profile.id,
      displayLabel: displayLabel.trim() || profile.displayLabel,
      hardware: hwCheck.value,
      linkedRiotId: linkCheck.value.linkedRiotId,
      linkedRegion: linkCheck.value.linkedRegion,
    });
    setBusy(false);

    if (!result.ok) {
      setError(result.error);
      return;
    }
    setSavedMsg("Profile updated.");
    onUpdated(result.data.profile);
  }

  return (
    <form onSubmit={onSubmit} className="glass rounded-2xl p-6 space-y-5">
      <div>
        <p className="text-xs font-medium uppercase tracking-[0.18em] text-[var(--accent)]">
          Hardware & Profile
        </p>
        <h3 className="display mt-1 text-xl font-semibold">Edit {profile.displayLabel}</h3>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="sm:col-span-2 block space-y-1.5">
          <span className="text-sm font-medium">Profile label</span>
          <input
            type="text"
            value={displayLabel}
            onChange={(e) => setDisplayLabel(e.target.value)}
            className="w-full rounded-xl border border-[var(--line)] bg-black/25 px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
            required
          />
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">Mouse model</span>
          <input
            type="text"
            value={mouseModel}
            onChange={(e) => setMouseModel(e.target.value)}
            className="w-full rounded-xl border border-[var(--line)] bg-black/25 px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
          />
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">DPI</span>
          <input
            type="number"
            min={50}
            max={64000}
            value={mouseDpi}
            onChange={(e) => setMouseDpi(e.target.value)}
            className="w-full rounded-xl border border-[var(--line)] bg-black/25 px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
            required
          />
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">Polling rate (Hz)</span>
          <input
            type="number"
            min={125}
            max={8000}
            value={pollingRateHz}
            onChange={(e) => setPollingRateHz(e.target.value)}
            className="w-full rounded-xl border border-[var(--line)] bg-black/25 px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
          />
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">Grip style</span>
          <select
            value={gripStyle}
            onChange={(e) => setGripStyle(e.target.value as GripStyle)}
            className="w-full rounded-xl border border-[var(--line)] bg-[#0f131b] px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
          >
            <option value="claw">Claw</option>
            <option value="palm">Palm</option>
            <option value="fingertip">Fingertip</option>
            <option value="hybrid">Hybrid</option>
            <option value="unknown">Unsure</option>
          </select>
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">Aiming style</span>
          <select
            value={aimingStyle}
            onChange={(e) => setAimingStyle(e.target.value as AimingStyle)}
            className="w-full rounded-xl border border-[var(--line)] bg-[#0f131b] px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
          >
            <option value="wrist">Wrist-dominant</option>
            <option value="arm">Arm-dominant</option>
            <option value="hybrid">Hybrid</option>
            <option value="unknown">Unsure</option>
          </select>
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">Mousepad width (cm)</span>
          <input
            type="number"
            min={1}
            step="0.1"
            value={mousepadWidthCm}
            onChange={(e) => setMousepadWidthCm(e.target.value)}
            className="w-full rounded-xl border border-[var(--line)] bg-black/25 px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
          />
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">Mousepad height (cm)</span>
          <input
            type="number"
            min={1}
            step="0.1"
            value={mousepadHeightCm}
            onChange={(e) => setMousepadHeightCm(e.target.value)}
            className="w-full rounded-xl border border-[var(--line)] bg-black/25 px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
          />
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">Usable swipe width (cm)</span>
          <input
            type="number"
            min={1}
            step="0.1"
            value={usableWidthCm}
            onChange={(e) => setUsableWidthCm(e.target.value)}
            className="w-full rounded-xl border border-[var(--line)] bg-black/25 px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
          />
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">Optional Riot ID</span>
          <input
            type="text"
            value={linkedRiotId}
            onChange={(e) => setLinkedRiotId(e.target.value)}
            placeholder="Name#TAG"
            className="w-full rounded-xl border border-[var(--line)] bg-black/25 px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
          />
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">Region</span>
          <select
            value={linkedRegion}
            onChange={(e) => setLinkedRegion(e.target.value as RiotRegionCode | "")}
            className="w-full rounded-xl border border-[var(--line)] bg-[#0f131b] px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
          >
            <option value="">None</option>
            {REGIONS.map((r) => (
              <option key={r} value={r}>
                {r.toUpperCase()}
              </option>
            ))}
          </select>
        </label>
      </div>

      {error && (
        <p role="alert" className="rounded-xl border border-[var(--bad)]/40 bg-[var(--bad)]/10 px-4 py-2.5 text-sm text-[var(--bad)]">
          {error}
        </p>
      )}
      {savedMsg && (
        <p className="rounded-xl border border-[var(--good)]/40 bg-[var(--good)]/10 px-4 py-2.5 text-sm text-[var(--good)]">
          {savedMsg}
        </p>
      )}

      <button
        type="submit"
        disabled={busy}
        className="btn-primary rounded-xl px-5 py-2.5 text-sm"
      >
        {busy ? "Saving..." : "Save Hardware Changes"}
      </button>
    </form>
  );
}
