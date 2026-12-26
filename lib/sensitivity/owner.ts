import crypto from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import type { PlayerProfile } from "./types";

export const OWNER_COOKIE_NAME = "aim_studio_owner";

/** SHA-256 hashes a raw opaque owner token before storing or querying in SQLite. */
export function hashOwnerToken(rawToken: string): string {
  return `sha256:${crypto.createHash("sha256").update(rawToken).digest("hex")}`;
}

/** Generates a cryptographically strong opaque owner token. */
export function generateOwnerToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

/** Reads the hashed owner key from the request cookie, if present. */
export function getOwnerKeyHash(request: NextRequest): string | null {
  const raw = request.cookies.get(OWNER_COOKIE_NAME)?.value?.trim();
  if (!raw || raw.length < 16) return null;
  return hashOwnerToken(raw);
}

/** Attaches an HttpOnly owner cookie to a NextResponse. */
export function attachOwnerCookie(response: NextResponse, rawToken: string): void {
  response.cookies.set({
    name: OWNER_COOKIE_NAME,
    value: rawToken,
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 60 * 24 * 365,
  });
}

/** Enforces owner isolation for private sensitivity profiles. */
export function profileOwnedBy(profile: PlayerProfile | null, ownerKeyHash: string | null): profile is PlayerProfile {
  if (!profile || !ownerKeyHash) return false;
  return profile.ownerKeyHash === ownerKeyHash;
}
