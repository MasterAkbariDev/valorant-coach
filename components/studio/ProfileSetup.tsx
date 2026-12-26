"use client";

import { useState } from "react";
import {
  createStudioProfile,
  type StudioProfile,
} from "@/lib/sensitivity/studio-client";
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

const GRIP_OPTIONS: { value: GripStyle; label: string }[] = [
  { value: "claw", label: "Claw" },
  { value: "palm", label: "Palm" },
  { value: "fingertip", label: "Fingertip" },
  { value: "hybrid", label: "Hybrid" },
  { value: "unknown", label: "Unsure" },
];

const AIM_OPTIONS: { value: AimingStyle; label: string }[] = [
  { value: "wrist", label: "Wrist-dominant" },
  { value: "arm", label: "Arm-dominant" },
  { value: "hybrid", label: "Hybrid (arm + wrist)" },
  { value: "unknown", label: "Unsure" },
];

const REGIONS: { value: RiotRegionCode; label: string }[] = [
  { value: "eu", label: "EU" },
  { value: "na", label: "NA" },
  { value: "ap", label: "AP" },
  { value: "kr", label: "KR" },
  { value: "latam", label: "LATAM" },
  { value: "br", label: "BR" },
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
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [savedResult, setSavedResult] = useState<{
    profile: StudioProfile;
    activeSensitivity: SensitivityConfig | null;
    physicalConstraints: string[];
  } | null>(null);

  // Step 1: Player
  const [displayLabel, setDisplayLabel] = useState("");
  const [linkedRiotId, setLinkedRiotId] = useState("");
  const [linkedRegion, setLinkedRegion] = useState<RiotRegionCode | "">("");

  // Step 2: Hardware
  const [mouseModel, setMouseModel] = useState("");
  const [mouseDpi, setMouseDpi] = useState("800");
  const [pollingRateHz, setPollingRateHz] = useState("1000");
  const [mousepadWidthCm, setMousepadWidthCm] = useState("");
  const [mousepadHeightCm, setMousepadHeightCm] = useState("");
  const [usableWidthCm, setUsableWidthCm] = useState("");
  const [gripStyle, setGripStyle] = useState<GripStyle>("unknown");
  const [aimingStyle, setAimingStyle] = useState<AimingStyle>("unknown");

  // Step 3: Sensitivity
  const [sens, setSens] = useState("");
  const [scopedMult, setScopedMult] = useState("1");
  const [sensNote, setSensNote] = useState("");

  function validateStep1(): boolean {
    if (!displayLabel.trim()) {
      setError("Enter a local profile label (e.g., Main Desk Setup).");
      return false;
    }
    const link = validateRiotLink({
      linkedRiotId: linkedRiotId || null,
      linkedRegion: linkedRegion || null,
    });
    if (!link.ok) {
      setError(link.errors.join(" "));
      return false;
    }
    setError("");
    return true;
  }

  function validateStep2() {
    const dpiVal = Number(mouseDpi);
    const pollVal = parseOptionalNumber(pollingRateHz);
    const padW = parseOptionalNumber(mousepadWidthCm);
    const padH = parseOptionalNumber(mousepadHeightCm);
    const usableW = parseOptionalNumber(usableWidthCm);
    const hwCheck = validateHardwareConfig({
      mouseModel: mouseModel || null,
      mouseDpi: dpiVal,
      pollingRateHz: pollVal,
      mousepadWidthCm: padW,
      mousepadHeightCm: padH,
      usableWidthCm: usableW,
      gripStyle,
      aimingStyle,
    });
    if (!hwCheck.ok) {
      setError(hwCheck.errors.join(" "));
      return null;
    }
    setError("");
    return hwCheck.value;
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!validateStep1()) {
      setStep(1);
      return;
    }
    const hardware = validateStep2();
    if (!hardware) {
      setStep(2);
      return;
    }

    const sensTrimmed = sens.trim();
    let initialSensitivity:
      | { valorantSensitivity: number; scopedMultiplier?: number; note?: string | null }
      | undefined;

    if (sensTrimmed) {
      const sensCheck = validateSensitivityInput({
        valorantSensitivity: Number(sensTrimmed),
        scopedMultiplier: scopedMult.trim() ? Number(scopedMult) : 1,
        dpi: hardware.mouseDpi,
        source: "manual",
      });
      if (!sensCheck.ok) {
        setError(sensCheck.errors.join(" "));
        return;
      }
      initialSensitivity = {
        valorantSensitivity: sensCheck.value.valorantSensitivity,
        scopedMultiplier: sensCheck.value.scopedMultiplier,
        note: sensNote.trim() || "Initial baseline configuration",
      };
    }

    setBusy(true);
    setError("");
    const result = await createStudioProfile({
      displayLabel: displayLabel.trim(),
      hardware,
      linkedRiotId: linkedRiotId.trim() || null,
      linkedRegion: linkedRiotId.trim() && linkedRegion ? linkedRegion : null,
      initialSensitivity,
    });
    setBusy(false);

    if (!result.ok) {
      setError(result.error);
      return;
    }

    setSavedResult({
      profile: result.data.profile,
      activeSensitivity: result.data.activeSensitivity,
      physicalConstraints: result.data.physicalConstraints,
    });
  }

  if (savedResult) {
    return (
      <section className="glass hero-card rounded-2xl p-6 space-y-5">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.18em] text-[var(--good)]">
            Profile created
          </p>
          <h3 className="display mt-1 text-2xl font-semibold">
            {savedResult.profile.displayLabel}
          </h3>
          <p className="mt-1 text-sm text-[var(--muted)]">
            Saved locally behind your private browser owner cookie — not keyed by Riot ID alone.
          </p>
        </div>

        {savedResult.activeSensitivity && (
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-[var(--line)] bg-black/20 p-4">
              <p className="text-[11px] uppercase tracking-[0.16em] text-[var(--muted)]">eDPI</p>
              <p className="display mt-1 text-2xl font-semibold tabular-nums">
                {savedResult.activeSensitivity.derived.edpi}
              </p>
            </div>
            <div className="rounded-xl border border-[var(--line)] bg-black/20 p-4">
              <p className="text-[11px] uppercase tracking-[0.16em] text-[var(--muted)]">cm / 360°</p>
              <p className="display mt-1 text-2xl font-semibold tabular-nums">
                {savedResult.activeSensitivity.derived.cmPer360} cm
              </p>
            </div>
            <div className="rounded-xl border border-[var(--line)] bg-black/20 p-4">
              <p className="text-[11px] uppercase tracking-[0.16em] text-[var(--muted)]">VALORANT sens</p>
              <p className="display mt-1 text-2xl font-semibold tabular-nums">
                {savedResult.activeSensitivity.valorantSensitivity}
              </p>
            </div>
          </div>
        )}

        {savedResult.physicalConstraints.length > 0 && (
          <div className="rounded-xl border border-[color-mix(in_srgb,var(--warn)_40%,var(--line))] bg-black/20 p-4 space-y-1.5">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--warn)]">
              Physical constraint notes (informational)
            </p>
            <ul className="list-disc pl-5 text-sm text-[var(--text)] space-y-1">
              {savedResult.physicalConstraints.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
            <p className="text-xs text-[var(--muted)]">
              These notes describe ergonomic context only — they do not label your sensitivity good or bad.
            </p>
          </div>
        )}

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            className="btn-primary rounded-xl px-5 py-2.5 text-sm"
            onClick={() => onCreated(savedResult)}
          >
            Open Studio Dashboard
          </button>
        </div>
      </section>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="glass rounded-2xl p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.18em] text-[var(--accent)]">
            Setup wizard — Step {step} of 3
          </p>
          <h3 className="display mt-1 text-2xl font-semibold">
            {step === 1 && "Create player profile"}
            {step === 2 && "Mouse & physical setup"}
            {step === 3 && "Baseline sensitivity"}
          </h3>
        </div>
        <div className="flex items-center gap-2" aria-label="Setup steps">
          {([1, 2, 3] as const).map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => {
                if (n <= step) {
                  setError("");
                  setStep(n);
                } else if (step === 1 && validateStep1()) {
                  setStep(n === 3 && !validateStep2() ? 2 : n);
                } else if (step === 2 && validateStep2()) {
                  setStep(n);
                }
              }}
              className={`nav-pill text-xs ${step === n ? "nav-pill-active" : ""}`}
            >
              {n}. {n === 1 ? "Player" : n === 2 ? "Hardware" : "Sensitivity"}
            </button>
          ))}
        </div>
      </div>

      {step === 1 && (
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="sm:col-span-2 block space-y-1.5">
            <span className="text-sm font-medium">Profile label *</span>
            <input
              type="text"
              value={displayLabel}
              onChange={(e) => setDisplayLabel(e.target.value)}
              placeholder="e.g., Main Desk Setup"
              className="w-full rounded-xl border border-[var(--line)] bg-black/25 px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
              required
            />
            <span className="stat-hint block">
              Used to identify your private local setup. You never have to connect a Riot account.
            </span>
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Optional Riot ID (Name#Tag)</span>
            <input
              type="text"
              value={linkedRiotId}
              onChange={(e) => setLinkedRiotId(e.target.value)}
              placeholder="Player#TAG"
              className="w-full rounded-xl border border-[var(--line)] bg-black/25 px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
            />
            <span className="stat-hint block">
              Optional contextual metadata for future match validation — never used as your private key.
            </span>
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Region (required only if Riot ID set)</span>
            <select
              value={linkedRegion}
              onChange={(e) => setLinkedRegion(e.target.value as RiotRegionCode | "")}
              className="w-full rounded-xl border border-[var(--line)] bg-[#0f131b] px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
            >
              <option value="">None</option>
              {REGIONS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {step === 2 && (
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Mouse model (optional)</span>
            <input
              type="text"
              value={mouseModel}
              onChange={(e) => setMouseModel(e.target.value)}
              placeholder="e.g., G Pro X Superlight 2"
              className="w-full rounded-xl border border-[var(--line)] bg-black/25 px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
            />
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">DPI *</span>
            <input
              type="number"
              min={50}
              max={64000}
              step={1}
              value={mouseDpi}
              onChange={(e) => setMouseDpi(e.target.value)}
              className="w-full rounded-xl border border-[var(--line)] bg-black/25 px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
              required
            />
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Polling rate Hz (optional)</span>
            <input
              type="number"
              min={125}
              max={8000}
              step={1}
              value={pollingRateHz}
              onChange={(e) => setPollingRateHz(e.target.value)}
              placeholder="1000"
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
              {GRIP_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Aiming style</span>
            <select
              value={aimingStyle}
              onChange={(e) => setAimingStyle(e.target.value as AimingStyle)}
              className="w-full rounded-xl border border-[var(--line)] bg-[#0f131b] px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
            >
              {AIM_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Mousepad width cm (optional)</span>
            <input
              type="number"
              min={1}
              step="0.1"
              value={mousepadWidthCm}
              onChange={(e) => setMousepadWidthCm(e.target.value)}
              placeholder="e.g., 49"
              className="w-full rounded-xl border border-[var(--line)] bg-black/25 px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
            />
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Mousepad height cm (optional)</span>
            <input
              type="number"
              min={1}
              step="0.1"
              value={mousepadHeightCm}
              onChange={(e) => setMousepadHeightCm(e.target.value)}
              placeholder="e.g., 42"
              className="w-full rounded-xl border border-[var(--line)] bg-black/25 px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
            />
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Usable swipe width cm (optional)</span>
            <input
              type="number"
              min={1}
              step="0.1"
              value={usableWidthCm}
              onChange={(e) => setUsableWidthCm(e.target.value)}
              placeholder="e.g., 40"
              className="w-full rounded-xl border border-[var(--line)] bg-black/25 px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
            />
            <span className="stat-hint block">
              Cannot exceed total mousepad width. Used only for informational swipe-room context.
            </span>
          </label>
        </div>
      )}

      {step === 3 && (
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Current VALORANT sensitivity (optional)</span>
            <input
              type="number"
              min={0.01}
              max={10}
              step="0.001"
              value={sens}
              onChange={(e) => setSens(e.target.value)}
              placeholder="e.g., 0.35"
              className="w-full rounded-xl border border-[var(--line)] bg-black/25 px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
            />
            <span className="stat-hint block">
              Derived eDPI and cm/360° are computed server-side using VALORANT&apos;s 0.07 deg/count constant.
            </span>
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Scoped sensitivity multiplier</span>
            <input
              type="number"
              min={0.01}
              max={5}
              step="0.01"
              value={scopedMult}
              onChange={(e) => setScopedMult(e.target.value)}
              className="w-full rounded-xl border border-[var(--line)] bg-black/25 px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
            />
          </label>
          <label className="sm:col-span-2 block space-y-1.5">
            <span className="text-sm font-medium">Context note (optional)</span>
            <input
              type="text"
              value={sensNote}
              onChange={(e) => setSensNote(e.target.value)}
              placeholder="e.g., Used for the past 3 months"
              className="w-full rounded-xl border border-[var(--line)] bg-black/25 px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
            />
          </label>
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-xl border border-[var(--bad)]/40 bg-[var(--bad)]/10 px-4 py-2.5 text-sm text-[var(--bad)]">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        <div className="flex gap-2">
          {step > 1 && (
            <button
              type="button"
              onClick={() => {
                setError("");
                setStep((s) => (s === 3 ? 2 : 1));
              }}
              className="nav-pill"
            >
              Back
            </button>
          )}
          {onCancel && (
            <button type="button" onClick={onCancel} className="nav-pill">
              Cancel
            </button>
          )}
        </div>

        {step < 3 ? (
          <button
            type="button"
            onClick={() => {
              if (step === 1 && validateStep1()) setStep(2);
              else if (step === 2 && validateStep2()) setStep(3);
            }}
            className="btn-primary rounded-xl px-5 py-2.5 text-sm"
          >
            Continue
          </button>
        ) : (
          <button
            type="submit"
            disabled={busy}
            className="btn-primary rounded-xl px-5 py-2.5 text-sm"
          >
            {busy ? "Saving profile..." : "Create Profile"}
          </button>
        )}
      </div>
    </form>
  );
}
