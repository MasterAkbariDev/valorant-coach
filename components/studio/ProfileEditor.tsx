"use client";

import { useState } from "react";
import { suggestMissingProfileUpdates } from "@/lib/sensitivity/subjective-estimator";
import { updateStudioProfile, type StudioProfile } from "@/lib/sensitivity/studio-client";
import { validateHardwareConfig, validateRiotLink } from "@/lib/sensitivity/validation";
import type { AimingStyle, DerivedSensitivity, GripStyle, RiotRegionCode } from "@/lib/sensitivity/types";
import {
  CustomButton,
  CustomInput,
  CustomSegmented,
  CustomSelect,
} from "@/components/studio/ui";

const REGIONS: Array<{ value: RiotRegionCode; label: string }> = [
  { value: "eu", label: "Europe (EU)" },
  { value: "na", label: "North America (NA)" },
  { value: "ap", label: "Asia Pacific (AP)" },
  { value: "kr", label: "Korea (KR)" },
  { value: "latam", label: "LATAM" },
  { value: "br", label: "Brazil (BR)" },
];

const GRIP_OPTIONS: Array<{ value: GripStyle; label: string }> = [
  { value: "claw", label: "Claw" },
  { value: "palm", label: "Palm" },
  { value: "fingertip", label: "Fingertip" },
  { value: "hybrid", label: "Hybrid" },
  { value: "unknown", label: "Unsure" },
];

function parseOptionalNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

export default function ProfileEditor({
  profile,
  activeDerived,
  onUpdated,
}: {
  profile: StudioProfile;
  activeDerived?: DerivedSensitivity | null;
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
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[var(--accent)]">
          Profile & Hardware
        </p>
        <h3 className="display mt-1 text-xl font-semibold">{profile.displayLabel}</h3>
      </div>

      {(() => {
        const fill = suggestMissingProfileUpdates({
          hardware: profile.hardware,
          derived: activeDerived ?? null,
        });
        if (!fill.suggestions.length && !fill.missingPhysicalFields.length) return null;
        return (
          <div className="space-y-2 rounded-2xl border border-[#2ee6c8]/35 bg-[#2ee6c8]/8 p-4 text-xs">
            <p className="font-semibold uppercase tracking-[0.14em] text-[#2ee6c8]">
              Suggested & missing hardware fields
            </p>
            {fill.suggestions.map((sug) => (
              <div key={sug.field} className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-semibold text-[var(--text)]">
                    Suggested {sug.field === "aimingStyle" ? "aiming style" : "polling rate"}:{" "}
                    <span className="capitalize text-[#2ee6c8]">{String(sug.suggestedValue)}</span>
                  </p>
                  <p className="text-[var(--muted)]">{sug.reason}</p>
                </div>
                <CustomButton
                  variant="secondary"
                  className="py-1.5 text-xs"
                  onClick={() => {
                    if (sug.field === "aimingStyle") setAimingStyle(sug.suggestedValue as AimingStyle);
                    if (sug.field === "pollingRateHz") setPollingRateHz(String(sug.suggestedValue));
                    void updateStudioProfile({
                      profileId: profile.id,
                      hardware: { ...profile.hardware, [sug.field]: sug.suggestedValue },
                    }).then((res) => {
                      if (res.ok) onUpdated(res.data.profile);
                    });
                  }}
                >
                  Apply suggestion
                </CustomButton>
              </div>
            ))}
            {fill.missingPhysicalFields.length > 0 && (
              <p className="text-[var(--muted)]">
                Cannot be inferred from mouse telemetry — fill manually: {fill.missingPhysicalFields.join(" · ")}
              </p>
            )}
          </div>
        );
      })()}

      <div className="grid gap-4 sm:grid-cols-2">
        <CustomInput
          label="Setup name"
          value={displayLabel}
          onChange={setDisplayLabel}
          className="sm:col-span-2"
          required
        />
        <CustomInput label="Mouse model" value={mouseModel} onChange={setMouseModel} placeholder="e.g., Superlight 2" />
        <CustomInput label="DPI" type="number" unit="DPI" min={50} max={64000} value={mouseDpi} onChange={setMouseDpi} required />
        <CustomInput label="Polling rate" type="number" unit="Hz" value={pollingRateHz} onChange={setPollingRateHz} placeholder="1000" />
        <CustomSelect label="Grip style" value={gripStyle} options={GRIP_OPTIONS} onChange={setGripStyle} />
        <div className="sm:col-span-2">
          <CustomSegmented
            label="Aiming style"
            value={aimingStyle}
            options={[
              { value: "wrist", label: "Wrist" },
              { value: "arm", label: "Arm" },
              { value: "hybrid", label: "Hybrid" },
              { value: "unknown", label: "Unsure" },
            ]}
            onChange={setAimingStyle}
          />
        </div>
        <CustomInput label="Mousepad width" type="number" unit="cm" step="any" value={mousepadWidthCm} onChange={setMousepadWidthCm} />
        <CustomInput label="Mousepad height" type="number" unit="cm" step="any" value={mousepadHeightCm} onChange={setMousepadHeightCm} />
        <CustomInput label="Usable swipe width" type="number" unit="cm" step="any" value={usableWidthCm} onChange={setUsableWidthCm} className="sm:col-span-2" />
        <CustomInput label="Optional Riot ID" value={linkedRiotId} onChange={setLinkedRiotId} placeholder="Name#TAG" />
        <CustomSelect label="Region" value={linkedRegion} options={REGIONS} onChange={setLinkedRegion} placeholder="None" />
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

      <CustomButton type="submit" variant="primary" disabled={busy}>
        {busy ? "Saving..." : "Save changes"}
      </CustomButton>
    </form>
  );
}
