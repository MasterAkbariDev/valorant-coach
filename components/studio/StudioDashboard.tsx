"use client";

import { useCallback, useEffect, useState } from "react";
import AppHeader, { applyTheme } from "@/components/AppHeader";
import AimLabPanel from "@/components/studio/lab/AimLabPanel";
import AdaptationStatus from "@/components/studio/AdaptationStatus";
import CoachPanel from "@/components/studio/CoachPanel";
import ValidationPanel from "@/components/studio/ValidationPanel";
import ProfileEditor from "@/components/studio/ProfileEditor";
import ProfileSetup from "@/components/studio/ProfileSetup";
import ScenarioSummary from "@/components/studio/ScenarioSummary";
import SensitivityHistory from "@/components/studio/SensitivityHistory";
import SubjectiveCheckIn from "@/components/studio/SubjectiveCheckIn";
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

type TabId = "overview" | "lab" | "coach" | "validation" | "hardware" | "sensitivity" | "checkin";

const TABS: Array<{ id: TabId; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "lab", label: "Aim Lab (3D)" },
  { id: "coach", label: "AI Coach" },
  { id: "validation", label: "Validation" },
  { id: "checkin", label: "Subjective check-in" },
  { id: "sensitivity", label: "Sensitivity history" },
  { id: "hardware", label: "Profile & hardware" },
];

export default function StudioDashboard() {
  const [theme, setTheme] = useState<ThemeId>("crimson");
  const [tab, setTab] = useState<TabId>("overview");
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
      // Restore the browser-only preference after hydration (matches existing pages).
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
        preferredId && list.some((p) => p.id === preferredId)
          ? preferredId
          : list[0]?.id ?? null;
      setSelectedProfileId(nextId);
      if (nextId) {
        await loadProfileDetail(nextId);
      } else {
        setSensData(null);
        setSessionsData(null);
        setSummaryData(null);
      }
      setLoading(false);
    },
    [loadProfileDetail],
  );

  useEffect(() => {
    // Load profiles on mount.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadProfiles();
  }, [loadProfiles]);

  const activeProfile = profiles.find((p) => p.id === selectedProfileId) ?? null;

  return (
    <div className="app-shell">
      <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-6 py-10">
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
            <p className="text-xs font-medium uppercase tracking-[0.18em] text-[var(--accent)]">
              Aim Adaptation Studio
            </p>
            <h2 className="display mt-1 text-3xl font-semibold">
              Sensitivity, technique & adaptation
            </h2>
            <p className="mt-2 max-w-2xl text-sm text-[var(--muted)]">
              Should you change sensitivity, improve technique, or give yourself more time to adapt?
              Keep hardware facts, subjective self-reports, and objective trial telemetry separate.
            </p>
          </div>

          {profiles.length > 0 && !showNewProfile && (
            <div className="flex flex-wrap items-center gap-2">
              {profiles.length > 1 && (
                <select
                  aria-label="Select profile"
                  value={selectedProfileId ?? ""}
                  onChange={(e) => {
                    const next = e.target.value;
                    setSelectedProfileId(next);
                    void loadProfileDetail(next);
                  }}
                  className="rounded-xl border border-[var(--line)] bg-[#0f131b] px-3.5 py-2 text-sm outline-none focus:border-[var(--accent)]"
                >
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.displayLabel}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                onClick={() => setShowNewProfile(true)}
                className="nav-pill"
              >
                + New profile
              </button>
            </div>
          )}
        </div>

        {error && (
          <p role="alert" className="rounded-xl border border-[var(--bad)]/40 bg-[var(--bad)]/10 px-4 py-3 text-sm text-[var(--bad)]">
            {error}
          </p>
        )}

        {loading ? (
          <section className="glass rounded-2xl p-8 text-sm text-[var(--muted)]">
            Loading Studio profiles...
          </section>
        ) : showNewProfile || !activeProfile ? (
          <ProfileSetup
            onCancel={activeProfile ? () => setShowNewProfile(false) : undefined}
            onCreated={(result) => {
              setShowNewProfile(false);
              setTab("overview");
              void loadProfiles(result.profile.id);
            }}
          />
        ) : (
          <>
            <nav
              aria-label="Studio sections"
              className="flex flex-wrap items-center gap-2 border-b border-[var(--line)] pb-3"
            >
              {TABS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`nav-pill ${tab === item.id ? "nav-pill-active" : ""}`}
                >
                  {item.label}
                </button>
              ))}
            </nav>

            {tab === "overview" && (
              <div className="space-y-6">
                <section className="glass hero-card rounded-2xl p-6">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <p className="text-xs font-medium uppercase tracking-[0.16em] text-[var(--muted)]">
                        Active profile
                      </p>
                      <h3 className="display mt-1 text-2xl font-semibold">
                        {activeProfile.displayLabel}
                      </h3>
                      <p className="mt-1 text-xs text-[var(--muted)]">
                        DPI {activeProfile.hardware.mouseDpi}
                        {activeProfile.hardware.mouseModel ? ` · ${activeProfile.hardware.mouseModel}` : ""}
                        {` · Grip: ${activeProfile.hardware.gripStyle} · Style: ${activeProfile.hardware.aimingStyle}`}
                        {activeProfile.linkedRiotId ? ` · Context link: ${activeProfile.linkedRiotId}` : ""}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-3 text-right">
                      {(() => {
                        const activeCfg =
                          sensData?.history.find(
                            (c) => c.id === sensData.activeSensitivityConfigId,
                          ) ?? null;
                        if (!activeCfg) {
                          return (
                            <button
                              type="button"
                              onClick={() => setTab("sensitivity")}
                              className="btn-primary rounded-xl px-4 py-2 text-sm"
                            >
                              Add baseline sensitivity
                            </button>
                          );
                        }
                        return (
                          <>
                            <div className="rounded-xl border border-[var(--line)] bg-black/20 px-4 py-2">
                              <p className="text-[11px] uppercase tracking-[0.12em] text-[var(--muted)]">
                                eDPI
                              </p>
                              <p className="display text-xl font-semibold tabular-nums">
                                {activeCfg.derived.edpi}
                              </p>
                            </div>
                            <div className="rounded-xl border border-[var(--line)] bg-black/20 px-4 py-2">
                              <p className="text-[11px] uppercase tracking-[0.12em] text-[var(--muted)]">
                                cm / 360°
                              </p>
                              <p className="display text-xl font-semibold tabular-nums">
                                {activeCfg.derived.cmPer360}
                              </p>
                            </div>
                          </>
                        );
                      })()}
                    </div>
                  </div>
                </section>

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

            {tab === "lab" && (
              <AimLabPanel
                profileId={activeProfile.id}
                activeConfig={
                  sensData?.history.find(
                    (c) => c.id === sensData.activeSensitivityConfigId,
                  ) ?? null
                }
                sensitivityHistory={sensData?.history ?? []}
                onSessionDataChanged={() => void loadProfileDetail(activeProfile.id)}
              />
            )}

            {tab === "coach" && (
              <CoachPanel
                profileId={activeProfile.id}
                activeSensitivityConfigId={sensData?.activeSensitivityConfigId ?? null}
                candidateConfigId={summaryData?.candidateConfigId ?? null}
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
                onUpdated={(updated) => {
                  setProfiles((prev) =>
                    prev.map((p) => (p.id === updated.id ? updated : p)),
                  );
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
