"use client";

import { useState } from "react";
import { createStudioProfile, type StudioProfile } from "@/lib/sensitivity/studio-client";
import {
  validateHardwareConfig,
  validateRiotLink,
  validateSensitivityInput,
} from "@/lib/sensitivity/validation";
import type {
  AimingStyle,
  GripStyle,
  RiotRegionCode,
  SensitivityConfig,
} from "@/lib/sensitivity/types";
import {
  CustomButton,
  CustomInput,
  CustomSegmented,
  CustomSelect,
  CustomSwitch,
} from "@/components/studio/ui";

const GRIP_OPTIONS: Array<{ value: GripStyle; label: string }> = [
  { value: "claw", label: "Claw" },
  { value: "palm", label: "Palm" },
  { value: "fingertip", label: "Fingertip" },
  { value: "hybrid", label: "Hybrid" },
  { value: "unknown", label: "Unsure" },
];

const AIM_OPTIONS: Array<{ value: AimingStyle; label: string }> = [
  { value: "wrist", label: "Wrist" },
  { value: "arm", label: "Arm" },
  { value: "hybrid", label: "Hybrid" },
];

const REGION_OPTIONS: Array<{ value: RiotRegionCode; label: string }> = [
  { value: "eu", label: "Europe (EU)" },
  { value: "na", label: "North America (NA)" },
  { value: "ap", label: "Asia Pacific (AP)" },
  { value: "kr", label: "Korea (KR)" },
  { value: "latam", label: "LATAM" },
  { value: "br", label: "Brazil (BR)" },
];

function parseOptionalNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

export default function ProfileSetup({
  onCreated,
  onCancel,
}: {
  onCreated: (result: {
    profile: StudioProfile;
    activeSensitivity: SensitivityConfig | null;
    physicalConstraints: string[];
  }) => void;
  onCancel?: () => void;
}) {
  const [step, setStep] = useState<1 | 2>(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [linkRiot, setLinkRiot] = useState(false);

  // Essentials
  const [displayLabel, setDisplayLabel] = useState("");
  const [mouseDpi, setMouseDpi] = useState("800");
  const [sens, setSens] = useState("");
  const [aimingStyle, setAimingStyle] = useState<AimingStyle>("hybrid");

  // Optional details
  const [mouseModel, setMouseModel] = useState("");
  const [pollingRateHz, setPollingRateHz] = useState("1000");
  const [mousepadWidthCm, setMousepadWidthCm] = useState("");
  const [mousepadHeightCm, setMousepadHeightCm] = useState("");
  const [usableWidthCm, setUsableWidthCm] = useState("");
  const [gripStyle, setGripStyle] = useState<GripStyle>("unknown");
  const [scopedMult, setScopedMult] = useState("1");
  const [linkedRiotId, setLinkedRiotId] = useState("");
  const [linkedRegion, setLinkedRegion] = useState<RiotRegionCode | "">("");

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");

    if (!displayLabel.trim()) {
      setError("Give your setup a quick name (e.g., Main Desk).");
      setStep(1);
      return;
    }

    const hwCheck = validateHardwareConfig({
      mouseModel: mouseModel || null,
      mouseDpi: Number(mouseDpi),
      pollingRateHz: showAdvanced ? parseOptionalNumber(pollingRateHz) : 1000,
      mousepadWidthCm: showAdvanced ? parseOptionalNumber(mousepadWidthCm) : null,
      mousepadHeightCm: showAdvanced ? parseOptionalNumber(mousepadHeightCm) : null,
      usableWidthCm: showAdvanced ? parseOptionalNumber(usableWidthCm) : null,
      gripStyle: showAdvanced ? gripStyle : "unknown",
      aimingStyle,
    });
    if (!hwCheck.ok) {
      setError(hwCheck.errors.join(" "));
      return;
    }

    let linked: { linkedRiotId: string | null; linkedRegion: RiotRegionCode | null } = {
      linkedRiotId: null,
      linkedRegion: null,
    };
    if (linkRiot && linkedRiotId.trim()) {
      const linkCheck = validateRiotLink({
        linkedRiotId: linkedRiotId.trim(),
        linkedRegion: linkedRegion || null,
      });
      if (!linkCheck.ok) {
        setError(linkCheck.errors.join(" "));
        return;
      }
      linked = linkCheck.value;
    }

    let initialSensitivity:
      | { valorantSensitivity: number; scopedMultiplier?: number; note?: string | null }
      | undefined;
    if (sens.trim()) {
      const sensCheck = validateSensitivityInput({
        valorantSensitivity: Number(sens),
        scopedMultiplier: showAdvanced && scopedMult.trim() ? Number(scopedMult) : 1,
        dpi: hwCheck.value.mouseDpi,
        source: "manual",
      });
      if (!sensCheck.ok) {
        setError(sensCheck.errors.join(" "));
        return;
      }
      initialSensitivity = {
        valorantSensitivity: sensCheck.value.valorantSensitivity,
        scopedMultiplier: sensCheck.value.scopedMultiplier,
        note: "Initial baseline",
      };
    }

    setBusy(true);
    const result = await createStudioProfile({
      displayLabel: displayLabel.trim(),
      hardware: hwCheck.value,
      linkedRiotId: linked.linkedRiotId,
      linkedRegion: linked.linkedRegion,
      initialSensitivity,
    });
    setBusy(false);

    if (!result.ok) {
      setError(result.error);
      return;
    }

    onCreated({
      profile: result.data.profile,
      activeSensitivity: result.data.activeSensitivity,
      physicalConstraints: result.data.physicalConstraints,
    });
  }

  return (
    <form onSubmit={handleSubmit} className="mx-auto w-full max-w-xl glass hero-card rounded-2xl p-6 sm:p-8 space-y-6">
      <div className="space-y-1">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--accent)]">
          Quick Setup · Step {step} of 2
        </p>
        <h3 className="display text-2xl font-semibold">
          {step === 1 ? "Name your setup" : "Your mouse & sensitivity"}
        </h3>
        <p className="text-sm text-[var(--muted)]">
          {step === 1
            ? "Takes 20 seconds. Stored privately in your browser — no account or Riot ID required."
            : "We use your DPI and sensitivity to match VALORANT 1:1 inside the 3D range."}
        </p>
      </div>

      {step === 1 ? (
        <div className="space-y-5">
          <CustomInput
            label="Setup name"
            value={displayLabel}
            onChange={setDisplayLabel}
            placeholder="e.g., Main Desk"
            required
          />

          <div className="rounded-xl border border-[var(--line)] bg-black/20 p-4 space-y-3">
            <CustomSwitch
              checked={linkRiot}
              onChange={setLinkRiot}
              label="Link a Riot ID (optional)"
              description="Only used later to view ranked match context"
            />
            {linkRiot && (
              <div className="grid gap-3 sm:grid-cols-2 pt-2">
                <CustomInput
                  label="Riot ID"
                  value={linkedRiotId}
                  onChange={setLinkedRiotId}
                  placeholder="Player#TAG"
                />
                <CustomSelect
                  label="Region"
                  value={linkedRegion}
                  options={REGION_OPTIONS}
                  onChange={setLinkedRegion}
                  placeholder="Select region"
                />
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <CustomInput
              label="Mouse DPI"
              type="number"
              unit="DPI"
              min={50}
              max={64000}
              value={mouseDpi}
              onChange={setMouseDpi}
              required
            />
            <CustomInput
              label="VALORANT sensitivity"
              type="number"
              unit="sens"
              min={0.01}
              max={10}
              step="any"
              value={sens}
              onChange={setSens}
              placeholder="e.g., 0.35"
            />
          </div>

          <CustomSegmented
            label="Aiming style"
            value={aimingStyle}
            options={AIM_OPTIONS}
            onChange={setAimingStyle}
          />

          <div className="rounded-xl border border-[var(--line)] bg-black/20 p-4 space-y-3">
            <CustomSwitch
              checked={showAdvanced}
              onChange={setShowAdvanced}
              label="More hardware details (optional)"
              description="Mouse model, polling rate, mousepad dimensions, grip"
            />
            {showAdvanced && (
              <div className="grid gap-3 sm:grid-cols-2 pt-2">
                <CustomInput
                  label="Mouse model"
                  value={mouseModel}
                  onChange={setMouseModel}
                  placeholder="e.g., Superlight 2"
                />
                <CustomInput
                  label="Polling rate"
                  type="number"
                  unit="Hz"
                  value={pollingRateHz}
                  onChange={setPollingRateHz}
                  placeholder="1000"
                />
                <CustomInput
                  label="Pad width"
                  type="number"
                  unit="cm"
                  step="any"
                  value={mousepadWidthCm}
                  onChange={setMousepadWidthCm}
                  placeholder="49"
                />
                <CustomInput
                  label="Usable width"
                  type="number"
                  unit="cm"
                  step="any"
                  value={usableWidthCm}
                  onChange={setUsableWidthCm}
                  placeholder="40"
                />
                <CustomInput
                  label="Pad height"
                  type="number"
                  unit="cm"
                  step="any"
                  value={mousepadHeightCm}
                  onChange={setMousepadHeightCm}
                  placeholder="42"
                />
                <CustomInput
                  label="Scoped multiplier"
                  type="number"
                  unit="x"
                  step="any"
                  value={scopedMult}
                  onChange={setScopedMult}
                />
                <div className="sm:col-span-2">
                  <CustomSelect
                    label="Grip style"
                    value={gripStyle}
                    options={GRIP_OPTIONS}
                    onChange={setGripStyle}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-xl border border-[var(--bad)]/40 bg-[var(--bad)]/10 px-4 py-2.5 text-sm text-[var(--bad)]">
          {error}
        </p>
      )}

      <div className="flex items-center justify-between gap-3 pt-1">
        <div className="flex gap-2">
          {step === 2 && (
            <CustomButton variant="secondary" onClick={() => setStep(1)}>
              Back
            </CustomButton>
          )}
          {onCancel && (
            <CustomButton variant="ghost" onClick={onCancel}>
              Cancel
            </CustomButton>
          )}
        </div>
        {step === 1 ? (
          <CustomButton
            variant="primary"
            onClick={() => {
              if (!displayLabel.trim()) {
                setError("Give your setup a quick name first.");
                return;
              }
              setError("");
              setStep(2);
            }}
          >
            Continue →
          </CustomButton>
        ) : (
          <CustomButton type="submit" variant="primary" disabled={busy}>
            {busy ? "Creating..." : "Enter Studio →"}
          </CustomButton>
        )}
      </div>
    </form>
  );
}
