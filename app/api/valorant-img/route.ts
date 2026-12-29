import { spawn } from "node:child_process";
import { NextResponse } from "next/server";

const ALLOWED_PREFIX = "https://media.valorant-api.com/";

function fetchViaProxy(url: string, proxyUrl: string): Promise<{ status: number; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const child = spawn("curl", ["-sS", "-m", "15", "-x", proxyUrl, "-w", "\n%{http_code}", url], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    const chunks: Buffer[] = [];
    let err = "";
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => {
      err += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => {
      const full = Buffer.concat(chunks);
      const sep = full.lastIndexOf(0x0a); // '\n'
      if (sep < 0 || (code !== 0 && full.length === 0)) {
        reject(new Error(err.trim() || `curl exited ${code}`));
        return;
      }
      const status = Number(full.subarray(sep + 1).toString("utf8").trim()) || 0;
      resolve({ status, body: full.subarray(0, sep) });
    });
  });
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const target = searchParams.get("url") ?? "";

  if (!target.startsWith(ALLOWED_PREFIX)) {
    return NextResponse.json({ error: "Invalid image URL" }, { status: 400 });
  }

  try {
    const proxyUrl = process.env.TWITCH_PROXY_URL?.trim() || "";
    if (proxyUrl) {
      const res = await fetchViaProxy(target, proxyUrl);
      if (res.status < 200 || res.status >= 300 || !res.body.length) {
        return NextResponse.json({ error: "Upstream fetch failed" }, { status: res.status || 502 });
      }
      return new NextResponse(new Uint8Array(res.body), {
        status: 200,
        headers: {
          "Content-Type": target.endsWith(".jpg") || target.endsWith(".jpeg") ? "image/jpeg" : "image/png",
          "Cache-Control": "public, max-age=604800, immutable",
        },
      });
    }

    const upstream = await fetch(target, {
      next: { revalidate: 604800 },
    });
    if (!upstream.ok) {
      return NextResponse.json({ error: "Upstream fetch failed" }, { status: upstream.status });
    }
    const contentType = upstream.headers.get("content-type") || "image/png";
    const buffer = await upstream.arrayBuffer();
    return new NextResponse(buffer, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=604800, immutable",
      },
    });
  } catch {
    return NextResponse.json({ error: "Image proxy unavailable" }, { status: 502 });
  }
}
