import { NextResponse, type NextRequest } from "next/server";
import type { SetupStatusResponse } from "@/types/setup/v1beta1";

export const config = {
  matcher: ["/((?!_next/|.*\\..*).*)"],
};

export async function middleware(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  const isApi = pathname.startsWith("/api/");

  // RB2: Safety/Lite artifacts are isolated engineering evidence only. Keep
  // both the sandbox display and backend tombstone unreachable until fresh
  // approval and execution authorization; do not consult auth/runtime first.
  if (isRb2SafetyLitePath(pathname)) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "RB2_SAFETY_LITE_DISABLED",
          message: "Not found.",
        },
      },
      { status: 404, headers: { "cache-control": "no-store" } },
    );
  }
  const isSetupStatusApi =
    pathname === "/api/v1beta1/initialization" && request.method === "GET";
  const isInitializationApi = pathname.startsWith(
    "/api/v1beta1/initialization",
  );
  const isAuthSessionApi = pathname === "/api/v1beta1/auth/session";
  const isAccessTokenRecoveryApi =
    pathname === "/api/v1beta1/auth/recovery/access-token";
  const isWechatCallbackApi = pathname === "/api/v1beta1/wechat/callback";
  const isWechatBridgeSendApi =
    pathname === "/api/v1beta1/wechat/bridge/message/send-text";

  // Bridge callbacks cannot carry a WebUI session cookie. Their routes perform
  // channel-token authentication before dispatching any message.
  if (
    isSetupStatusApi ||
    isAuthSessionApi ||
    isAccessTokenRecoveryApi ||
    isWechatCallbackApi ||
    isWechatBridgeSendApi
  ) {
    return NextResponse.next();
  }

  const ownerReady = await getOwnerReady(request);

  if (!ownerReady) {
    if (pathname === "/setup" || isInitializationApi) {
      return NextResponse.next();
    }
    if (isApi) {
      return unauthorized();
    }
    return redirect(request, "/setup");
  }

  const authenticated = await getAuthenticated(request);
  if (!authenticated) {
    if (pathname === "/login") {
      return NextResponse.next();
    }
    if (isApi) {
      return unauthorized();
    }
    return redirect(request, "/login");
  }

  if (pathname === "/" || pathname === "/setup" || pathname === "/login") {
    return redirect(request, "/dashboard");
  }

  return NextResponse.next();
}

function redirect(request: NextRequest, pathname: string) {
  const url = new URL(request.url);
  const forwardedHost = request.headers
    .get("x-forwarded-host")
    ?.split(",", 1)[0]
    .trim();
  const host = forwardedHost || request.headers.get("host");
  const forwardedProtocol = request.headers
    .get("x-forwarded-proto")
    ?.split(",", 1)[0]
    .trim();

  if (host) {
    url.host = host;
  }
  if (forwardedProtocol === "http" || forwardedProtocol === "https") {
    url.protocol = `${forwardedProtocol}:`;
  }
  url.pathname = pathname;
  url.search = "";
  url.hash = "";

  return NextResponse.redirect(url);
}

async function getAuthenticated(request: NextRequest) {
  try {
    const response = await fetch(
      getInternalUrl(request, "/api/v1beta1/auth/session"),
      {
        cache: "no-store",
        headers: {
          cookie: request.headers.get("cookie") ?? "",
        },
      },
    );
    return response.ok;
  } catch {
    return false;
  }
}

function unauthorized() {
  return NextResponse.json(
    {
      ok: false,
      error: {
        code: "UNAUTHORIZED",
        message: "Access token is required.",
      },
    },
    { status: 401 },
  );
}

async function getOwnerReady(request: NextRequest) {
  try {
    const response = await fetch(
      getInternalUrl(request, "/api/v1beta1/initialization"),
      { cache: "no-store" },
    );
    if (!response.ok) {
      return false;
    }
    const status = (await response.json()) as SetupStatusResponse;
    return !status.needsInitialization;
  } catch {
    return false;
  }
}

function getInternalUrl(request: NextRequest, pathname: string) {
  const url = new URL(request.url);

  url.protocol = "http:";
  url.hostname = "127.0.0.1";
  url.pathname = pathname;
  url.search = "";
  url.hash = "";

  return url;
}

export function isRb2SafetyLitePath(pathname: string): boolean {
  return (
    pathname === "/s1-sandbox" ||
    pathname.startsWith("/s1-sandbox/") ||
    /^\/api\/v1beta1\/actors\/[^/]+\/g2-lite\/?$/.test(pathname)
  );
}
