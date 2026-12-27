"use client";

import Image from "next/image";
import { useState, type CSSProperties } from "react";
import {
  lookupAgent,
  lookupMap,
  lookupRank,
  type AbilityIcon,
  type ValorantContent,
} from "@/lib/valorant/content";

function Media({
  src,
  alt,
  className,
  style,
  width,
  height,
  fallbackText,
  eager = false,
}: {
  src?: string | null;
  alt: string;
  className?: string;
  style?: CSSProperties;
  width: number;
  height: number;
  fallbackText?: string;
  eager?: boolean;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const failed = Boolean(src && failedSrc === src);

  if (!src || failed) {
    return (
      <span
        className={`inline-grid place-items-center rounded-md bg-white/8 text-[10px] font-semibold uppercase text-[var(--muted)] ${className ?? ""}`}
        style={style}
        title={alt}
      >
        {fallbackText ?? alt.slice(0, 2)}
      </span>
    );
  }

  return (
    <Image
      src={src}
      alt={alt}
      width={width}
      height={height}
      loading={eager ? "eager" : "lazy"}
      className={className}
      style={style}
      onError={() => setFailedSrc(src)}
    />
  );
}

export function AgentPortrait({
  content,
  name,
  className,
  size = 40,
}: {
  content: ValorantContent | null;
  name?: string;
  className?: string;
  size?: number;
}) {
  const agent = lookupAgent(content, name);
  return (
    <Media
      src={agent?.icon}
      alt={name ?? "Agent"}
      width={size}
      height={size}
      eager={size >= 40}
      className={className ?? "rounded-lg object-cover"}
      style={{ width: size, height: size }}
    />
  );
}

export function RankIcon({
  content,
  name,
  className,
  size = 72,
}: {
  content: ValorantContent | null;
  name?: string;
  className?: string;
  size?: number;
}) {
  const rank = lookupRank(content, name);
  return (
    <Media
      src={rank?.icon}
      alt={name ?? "Rank"}
      width={size}
      height={size}
      eager
      className={className ?? "object-contain"}
      style={{ width: size, height: size }}
    />
  );
}

export function MapThumb({
  content,
  name,
  className,
}: {
  content: ValorantContent | null;
  name?: string;
  className?: string;
}) {
  const map = lookupMap(content, name);
  return (
    <Media
      src={map?.icon || map?.splash}
      alt={name ?? "Map"}
      width={160}
      height={88}
      className={className ?? "h-8 w-[4.5rem] rounded object-cover"}
    />
  );
}

const SLOT_LABEL: Record<string, string> = {
  Ability1: "C",
  Ability2: "Q",
  Grenade: "E",
  Ultimate: "X",
};

export function AbilityCasts({
  content,
  agentName,
  casts,
}: {
  content: ValorantContent | null;
  agentName: string;
  casts?: {
    ability1?: number | null;
    ability2?: number | null;
    grenade?: number | null;
    ultimate?: number | null;
  };
}) {
  const agent = lookupAgent(content, agentName);
  const bySlot: Record<string, number> = {
    Ability1: Math.round((casts?.ability1 ?? 0) * 10) / 10,
    Ability2: Math.round((casts?.ability2 ?? 0) * 10) / 10,
    Grenade: Math.round((casts?.grenade ?? 0) * 10) / 10,
    Ultimate: Math.round((casts?.ultimate ?? 0) * 10) / 10,
  };
  const abilities: AbilityIcon[] = agent?.abilities?.length
    ? agent.abilities.filter((ability) => ability.slot in bySlot)
    : [
        { slot: "Ability1", name: "C", icon: null },
        { slot: "Ability2", name: "Q", icon: null },
        { slot: "Grenade", name: "E", icon: null },
        { slot: "Ultimate", name: "X", icon: null },
      ];

  return (
    <div className="flex flex-wrap items-center gap-2.5">
      {abilities.map((ability) => (
        <span
          key={ability.slot}
          title={`${ability.name} (${SLOT_LABEL[ability.slot] ?? ability.slot})`}
          className="inline-flex items-center gap-1 text-[11px] text-[var(--muted)]"
        >
          {ability.icon ? (
            <Media
              src={ability.icon}
              alt={ability.name}
              width={16}
              height={16}
              fallbackText={SLOT_LABEL[ability.slot] ?? "?"}
              className="h-4 w-4 object-contain opacity-90"
            />
          ) : (
            <span className="font-mono text-[10px]">{SLOT_LABEL[ability.slot] ?? "?"}</span>
          )}
          {bySlot[ability.slot]}
        </span>
      ))}
    </div>
  );
}

export function agentRole(content: ValorantContent | null, name?: string) {
  return lookupAgent(content, name)?.role ?? null;
}
