"use client";

import { useCallback, useEffect, useState } from "react";
import AppHeader, { applyTheme } from "@/components/AppHeader";
import AimLabPanel from "@/components/studio/lab/AimLabPanel";
import AdaptationStatus from "@/components/studio/AdaptationStatus";
import CoachPanel from "@/components/studio/CoachPanel";
import ProfileEditor from "@/components/studio/ProfileEditor";
import ProfileSetup from "@/components/studio/ProfileSetup";
import ScenarioSummary from "@/components/studio/ScenarioSummary";
import SensitivityHistory from "@/components/studio/SensitivityHistory";
import SubjectiveCheckIn from "@/components/studio/SubjectiveCheckIn";
import ValidationPanel from "@/components/studio/ValidationPanel";
import { CustomButton, CustomSelect, SubjectiveBarDisplay } from "@/components/studio/ui";
import {
  buildAdaptivePlaylistFromSummaries,
  FULL_DIAGNOSTIC_PLAYLIST,
  type AimPlaylist,
} from "@/lib/sensitivity/playlists";
import { suggestMissingProfileUpdates } from "@/lib/sensitivity/subjective-estimator";
import { updateStudioProfile } from "@/lib/sensitivity/studio-client";
import { THEME_KEY, type ThemeId } from "@/lib/player-session";
import {
  fetchSensitivityHistory,
  fetchStudioProfiles,
  fetchStudioSessions,
  fetchStudioSummary,
  type StudioProfile,
  type StudioSensitivityPayload,
  type StudioSessionsPayload,
  type StudioSummaryPayload,
} from "@/lib/sensitivity/studio-client";

type TabId =
  | "home"
  | "lab"
  | "details"
  | "coach"
  | "validation"
  | "checkin"
  | "sensitivity"
  | "hardware";

const NAV_TABS: Array<{ id: TabId; label: string }> = [
  { id: "home", label: "Overview" },
  { id: "lab", label: "3D Aim Lab" },
  { id: "details", label: "Evidence" },
  { id: "coach", label: "AI Coach" },
  { id: "checkin", label: "Check-in" },
  { id: "sensitivity", label: "Sensitivity" },
  { id: "validation", label: "Matches" },
  { id: "hardware", label: "Hardware" },
];

export default function StudioDashboard() {
  const [theme, setTheme] = useState<ThemeId>("crimson");
  const [tab, setTab] = useState<TabId>("home");
  const [launchPlaylist, setLaunchPlaylist] = useState<AimPlaylist | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showNewProfile, setShowNewProfile] = useState(false);

  const [profiles, setProfiles] = useState<StudioProfile[]>([]);
  const [selectedProfileId, setSelectedProfileId] = useState<string | null>(null);
  const [sensData, setSensData] = useState<StudioSensitivityPayload | null>(null);
  const [sessionsData, setSessionsData] = useState<StudioSessionsPayload | null>(null);
  const [summaryData, setSummaryData] = useState<StudioSummaryPayload | null>(null);

  useEffect(() => {
    const storedTheme = localStorage.getItem(THEME_KEY) as ThemeId | null;
    if (storedTheme) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setTheme(storedTheme);
      applyTheme(storedTheme);
    }
  }, []);

  const loadProfileDetail = useCallback(async (profileId: string) => {
    setError("");
    const [sensRes, sessRes, sumRes] = await Promise.all([
      fetchSensitivityHistory(profileId),
      fetchStudioSessions(profileId),
      fetchStudioSummary(profileId),
    ]);
    if (!sensRes.ok) setError(sensRes.error);
    else setSensData(sensRes.data);

    if (!sessRes.ok) setError((prev) => prev || sessRes.error);
    else setSessionsData(sessRes.data);

    if (!sumRes.ok) setError((prev) => prev || sumRes.error);
    else setSummaryData(sumRes.data);
  }, []);

  const loadProfiles = useCallback(
    async (preferredId?: string) => {
      setLoading(true);
      setError("");
      const res = await fetchStudioProfiles();
      if (!res.ok) {
        setError(res.error);
        setLoading(false);
        return;
      }
      const list = res.data.profiles;
      setProfiles(list);
      const nextId =
        preferredId && list.some((p) => p.id === preferredId) ? preferredId : list[0]?.id ?? null;
      setSelectedProfileId(nextId);
      if (nextId) await loadProfileDetail(nextId);
      else {
        setSensData(null);
        setSessionsData(null);
        setSummaryData(null);
      }
      setLoading(false);
    },
    [loadProfileDetail],
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadProfiles();
  }, [loadProfiles]);

  const activeProfile = profiles.find((p) => p.id === selectedProfileId) ?? null;
  const activeConfig =
    sensData?.history.find((c) => c.id === sensData.activeSensitivityConfigId) ?? null;
  const latestSub = summaryData?.latestSubjective ?? sessionsData?.subjectiveReports[0] ?? null;

  const hasProfile = Boolean(activeProfile);
  const hasTrials = (summaryData?.sessionCount ?? 0) > 0;
  const currentStep: 1 | 2 | 3 = !hasProfile || !activeConfig ? 1 : !hasTrials ? 2 : 3;
  const adaptivePlaylist = buildAdaptivePlaylistFromSummaries(summaryData?.summaries ?? []);
  const recommendedHomePlaylist = adaptivePlaylist ?? FULL_DIAGNOSTIC_PLAYLIST;

  function launchInLab(playlist: AimPlaylist) {
    setLaunchPlaylist(playlist);
    setTab("lab");
  }

  return (
    <div className="app-shell">
      <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-5 py-8 sm:px-6">
        <AppHeader
          theme={theme}
          active="studio"
          onTheme={(next) => {
            setTheme(next);
            applyTheme(next);
          }}
        />

        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-[var(--accent)]">
              Aim Adaptation Studio
            </p>
            <h2 className="display mt-1 text-3xl font-semibold tracking-tight">
              {activeProfile ? activeProfile.displayLabel : "Welcome to the Studio"}
            </h2>
          </div>

          {profiles.length > 0 && !showNewProfile && (
            <div className="flex items-center gap-2">
              {profiles.length > 1 && (
                <div className="w-48">
                  <CustomSelect
                    value={selectedProfileId ?? ""}
                    options={profiles.map((p) => ({ value: p.id, label: p.displayLabel }))}
                    onChange={(next) => {
                      setSelectedProfileId(next);
                      void loadProfileDetail(next);
                    }}
                  />
                </div>
              )}
              <CustomButton variant="secondary" className="py-2 text-xs" onClick={() => setShowNewProfile(true)}>
                + New setup
              </CustomButton>
            </div>
          )}
        </div>

        {/* Clean 3-Step Visual Progress Bar */}
        <ol className="flex flex-wrap items-center gap-3 text-xs font-medium">
          {[
            { num: 1, label: "Setup" },
            { num: 2, label: "Calibrate & Train" },
            { num: 3, label: "Review Evidence" },
          ].map((s, idx) => {
            const done = currentStep > s.num;
            const active = currentStep === s.num;
            return (
              <li key={s.num} className="flex items-center gap-3">
                <span
                  className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 transition ${
                    active
                      ? "border-[var(--accent)]/60 bg-[var(--accent)]/12 text-[var(--text)]"
                      : done
                        ? "border-[var(--good)]/40 bg-[var(--good)]/10 text-[var(--good)]"
                        : "border-[var(--line)] bg-black/20 text-[var(--muted)]"
                  }`}
                >
                  <span
                    className={`grid h-4 w-4 place-items-center rounded-full text-[10px] font-bold ${
                      done
                        ? "bg-[var(--good)] text-[#090b10]"
                        : active
                          ? "bg-[var(--accent)] text-[#090b10]"
                          : "bg-white/10 text-[var(--muted)]"
                    }`}
                  >
                    {done ? "✓" : s.num}
                  </span>
                  {s.label}
                </span>
                {idx < 2 && <span className="hidden h-px w-8 bg-[var(--line)] sm:block" />}
              </li>
            );
          })}
        </ol>

        {error && (
          <p role="alert" className="rounded-xl border border-[var(--bad)]/40 bg-[var(--bad)]/10 px-4 py-3 text-sm text-[var(--bad)]">
            {error}
          </p>
        )}

        {loading ? (
          <section className="glass rounded-2xl p-10 text-center text-sm text-[var(--muted)]">
            Loading Studio...
          </section>
        ) : showNewProfile || !activeProfile ? (
          <ProfileSetup
            onCancel={activeProfile ? () => setShowNewProfile(false) : undefined}
            onCreated={(result) => {
              setShowNewProfile(false);
              setTab("home");
              void loadProfiles(result.profile.id);
            }}
          />
        ) : (
          <>
            {/* Minimal Single-Line Tab Bar */}
            <nav
              aria-label="Studio navigation"
              className="flex items-center gap-1 overflow-x-auto rounded-2xl border border-[var(--line)] bg-black/25 p-1"
            >
              {NAV_TABS.map((item) => {
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={`whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-semibold transition-all duration-200 cursor-pointer ${
                      active
                        ? "bg-[color-mix(in_srgb,var(--accent)_18%,rgba(255,255,255,0.06))] text-[var(--text)]"
                        : "text-[var(--muted)] hover:bg-white/5 hover:text-[var(--text)]"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </nav>

            {tab === "home" && (
              <div className="space-y-6">
                {/* Nano Banana Inspired Clean Hero Card */}
                <section className="glass hero-card rounded-2xl p-7">
                  <div className="flex flex-wrap items-center justify-between gap-6">
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-baseline gap-2.5">
                        <span className="display text-5xl font-semibold tracking-tight tabular-nums">
                          {activeConfig ? activeConfig.valorantSensitivity : "—"}
                        </span>
                        <span className="text-lg font-medium text-[var(--accent)]">sens</span>
                      </div>
                      <div className="flex flex-wrap gap-2 text-xs">
                        <span className="rounded-lg border border-[var(--line)] bg-black/30 px-2.5 py-1 tabular-nums text-[var(--muted)]">
                          {activeProfile.hardware.mouseDpi} DPI
                        </span>
                        {activeConfig && (
                          <>
                            <span className="rounded-lg border border-[var(--line)] bg-black/30 px-2.5 py-1 tabular-nums text-[var(--muted)]">
                              {activeConfig.derived.edpi} eDPI
                            </span>
                            <span className="rounded-lg border border-[var(--line)] bg-black/30 px-2.5 py-1 tabular-nums text-[var(--muted)]">
                              {activeConfig.derived.cmPer360} cm/360°
                            </span>
                          </>
                        )}
                      </div>
                      <p className="text-xs text-[var(--muted)]">
                        Active Sensitivity · {activeProfile.hardware.aimingStyle} aiming
                        {activeProfile.hardware.mouseModel ? ` · ${activeProfile.hardware.mouseModel}` : ""}
                      </p>
                    </div>

                    <div className="flex flex-col items-stretch sm:items-end gap-2">
                      <CustomButton
                        variant="primary"
                        className="px-6 py-3 text-sm"
                        onClick={() =>
                          activeConfig ? launchInLab(recommendedHomePlaylist) : setTab("sensitivity")
                        }
                      >
                        {!activeConfig
                          ? "Add baseline sensitivity →"
                          : !hasTrials
                            ? "Start Guided Diagnostic →"
                            : "Play Tailored Playlist →"}
                      </CustomButton>
                      <div className="flex items-center justify-end gap-3 text-[11px] text-[var(--muted)]">
                        <span>
                          {hasTrials
                            ? `${summaryData?.sessionCount} session${summaryData?.sessionCount === 1 ? "" : "s"} logged`
                            : `~${FULL_DIAGNOSTIC_PLAYLIST.estimatedMinutes} min · 6 automated stages`}
                        </span>
                        {activeConfig && (
                          <button
                            type="button"
                            onClick={() => setTab("lab")}
                            className="cursor-pointer underline decoration-[var(--line)] underline-offset-4 hover:text-[var(--text)]"
                          >
                            All drills
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </section>

                {/* Two Uncluttered Side-by-Side Cards */}
                <div className="grid gap-6 md:grid-cols-2">
                  <section className="glass glass-hover rounded-2xl p-6 flex flex-col justify-between gap-4">
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="display text-lg font-semibold">Adaptation State</h3>
                        <span className="rounded-full border border-[var(--accent)]/40 bg-[var(--accent)]/12 px-3 py-0.5 text-xs font-semibold capitalize text-[var(--accent)]">
                          {(summaryData?.adaptation?.status ?? "baseline_needed").replaceAll("_", " ")}
                        </span>
                      </div>
                      <p className="text-sm text-[var(--muted)]">
                        {summaryData?.adaptation?.notes?.[0] ??
                          "Complete a calibrated block in the 3D Aim Lab to start tracking adaptation and evidence gates."}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2 pt-2">
                      <CustomButton variant="secondary" className="py-1.5 text-xs" onClick={() => setTab("details")}>
                        View evidence
                      </CustomButton>
                      <CustomButton variant="ghost" className="py-1.5 text-xs" onClick={() => setTab("coach")}>
                        Ask AI Coach
                      </CustomButton>
                    </div>
                  </section>

                  <section className="glass glass-hover rounded-2xl p-6 flex flex-col justify-between gap-4">
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <h3 className="display text-lg font-semibold">Subjective Feel</h3>
                          <p className="text-xs text-[var(--muted)]">Self-reported ratings (separate from telemetry)</p>
                        </div>
                        <CustomButton variant="ghost" className="px-2.5 py-1 text-xs" onClick={() => setTab("checkin")}>
                          Update
                        </CustomButton>
                      </div>
                      <div className="space-y-2.5 pt-1">
                        <SubjectiveBarDisplay label="Comfort" value={latestSub?.comfort ?? null} />
                        <SubjectiveBarDisplay label="Confidence" value={latestSub?.confidence ?? null} />
                        <SubjectiveBarDisplay label="Fatigue" value={latestSub?.fatigue ?? null} />
                        <SubjectiveBarDisplay label="Familiarity" value={latestSub?.familiarity ?? null} />
                      </div>
                    </div>
                  </section>
                </div>

                {(() => {
                  const profileFill = suggestMissingProfileUpdates({
                    hardware: activeProfile.hardware,
                    derived: activeConfig?.derived ?? null,
                  });
                  if (!profileFill.suggestions.length && !profileFill.missingPhysicalFields.length) {
                    return null;
                  }
                  return (
                    <section className="glass rounded-2xl p-5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--accent)]">
                            Incomplete profile fields
                          </p>
                          <p className="text-xs text-[var(--muted)]">
                            We never overwrite hardware facts silently — confirm any estimated fill below.
                          </p>
                        </div>
                        <CustomButton variant="ghost" className="py-1 text-xs" onClick={() => setTab("hardware")}>
                          Edit hardware
                        </CustomButton>
                      </div>
                      {profileFill.suggestions.map((sug) => (
                        <div
                          key={sug.field}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#2ee6c8]/30 bg-[#2ee6c8]/8 px-4 py-3 text-xs"
                        >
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
                              void updateStudioProfile({
                                profileId: activeProfile.id,
                                hardware: {
                                  ...activeProfile.hardware,
                                  [sug.field]: sug.suggestedValue,
                                },
                              }).then((res) => {
                                if (res.ok) {
                                  setProfiles((prev) =>
                                    prev.map((p) => (p.id === res.data.profile.id ? res.data.profile : p)),
                                  );
                                }
                              });
                            }}
                          >
                            Apply suggestion
                          </CustomButton>
                        </div>
                      ))}
                      {profileFill.missingPhysicalFields.length > 0 && (
                        <ul className="list-disc pl-5 text-xs text-[var(--muted)] space-y-1">
                          {profileFill.missingPhysicalFields.map((item) => (
                            <li key={item}>{item}</li>
                          ))}
                        </ul>
                      )}
                    </section>
                  );
                })()}
              </div>
            )}

            {tab === "lab" && (
              <AimLabPanel
                profileId={activeProfile.id}
                activeConfig={activeConfig}
                sensitivityHistory={sensData?.history ?? []}
                adaptivePlaylist={adaptivePlaylist}
                launchRequest={launchPlaylist}
                onLaunchConsumed={() => setLaunchPlaylist(null)}
                onSessionDataChanged={() => void loadProfileDetail(activeProfile.id)}
                onOpenCoach={() => setTab("coach")}
              />
            )}

            {tab === "details" && (
              <div className="space-y-6">
                <AdaptationStatus
                  adaptation={summaryData?.adaptation ?? null}
                  evidenceGates={summaryData?.evidenceGates ?? null}
                  tensions={summaryData?.tensions ?? []}
                  comparison={summaryData?.comparison ?? null}
                  retentionDue={summaryData?.retentionDue ?? null}
                  learningCurve={summaryData?.learningCurve ?? []}
                  sensitivityHistory={sensData?.history ?? []}
                />
                <ScenarioSummary summaries={summaryData?.summaries ?? []} />
              </div>
            )}

            {tab === "coach" && (
              <CoachPanel
                profileId={activeProfile.id}
                profile={activeProfile}
                activeDerived={activeConfig?.derived ?? null}
                activeSensitivityConfigId={sensData?.activeSensitivityConfigId ?? null}
                candidateConfigId={summaryData?.candidateConfigId ?? null}
                fallbackPlaylist={recommendedHomePlaylist}
                onPlayPlaylist={launchInLab}
                onProfileUpdated={(updated) => {
                  setProfiles((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
                }}
              />
            )}

            {tab === "validation" && (
              <ValidationPanel
                profileId={activeProfile.id}
                activeSensitivityConfigId={sensData?.activeSensitivityConfigId ?? null}
                sensitivityHistory={sensData?.history ?? []}
              />
            )}

            {tab === "checkin" && (
              <SubjectiveCheckIn
                profileId={activeProfile.id}
                activeSensitivityConfigId={sensData?.activeSensitivityConfigId ?? null}
                recentReports={sessionsData?.subjectiveReports ?? []}
                onSubmitted={() => void loadProfileDetail(activeProfile.id)}
              />
            )}

            {tab === "sensitivity" && (
              <SensitivityHistory
                profileId={activeProfile.id}
                defaultDpi={activeProfile.hardware.mouseDpi}
                activeSensitivityConfigId={sensData?.activeSensitivityConfigId ?? null}
                history={sensData?.history ?? []}
                physicalConstraints={sensData?.physicalConstraints ?? []}
                onAdded={() => void loadProfileDetail(activeProfile.id)}
              />
            )}

            {tab === "hardware" && (
              <ProfileEditor
                key={activeProfile.id}
                profile={activeProfile}
                activeDerived={activeConfig?.derived ?? null}
                onUpdated={(updated) => {
                  setProfiles((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
                  void loadProfileDetail(updated.id);
                }}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}
