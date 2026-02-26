/**
 * @project AncestorTree
 * @file src/middleware.ts
 * @description Auth middleware for protected routes — Next.js 16 convention
 * @version 1.2.0
 * @updated 2026-02-26
 */

import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";

const publicPaths = [
  "/login",
  "/register",
  "/forgot-password",
  "/reset-password",
];
// All main app routes require authentication to protect personal data.
// Unauthenticated requests to these paths are redirected to /login.
const authRequiredPaths = [
  "/",
  "/people",
  "/tree",
  "/directory",
  "/events",
  "/achievements",
  "/charter",
  "/cau-duong",
  "/contributions",
  "/documents",
  "/fund",
  "/admin",
];

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Desktop mode: bypass all auth — single-user admin, no Supabase Auth
  if (process.env.NEXT_PUBLIC_DESKTOP_MODE === "true") {
    return NextResponse.next({ request: { headers: request.headers } });
  }

  let response = NextResponse.next({
    request: { headers: request.headers },
  });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          response = NextResponse.next({
            request: { headers: request.headers },
          });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // getUser() can hang on Supabase free tier cold start.
  // Use a longer timeout in local dev to avoid false negatives
  const timeout = process.env.NEXT_PUBLIC_LOCAL_DEV === "true" ? 10000 : 5000;

  let user: { id: string } | null = null;
  let sessionCheckFailed = false;

  try {
    const result = await Promise.race([
      supabase.auth.getUser().then((r) => r.data.user),
      new Promise<null>((resolve) =>
        setTimeout(() => {
          sessionCheckFailed = true;
          resolve(null);
        }, timeout),
      ),
    ]);
    user = result;
  } catch {
    user = null;
    sessionCheckFailed = true;
  }

  // If session check failed/timed out, allow the request through
  // to avoid redirect loops. Client-side auth provider will handle it.
  if (sessionCheckFailed) {
    console.warn(`[middleware] Session check timed out for ${pathname}`);
    return response;
  }

  // Redirect authenticated users away from auth pages FIRST
  // to avoid checking protected routes when user is already logged in
  if (user && publicPaths.some((path) => pathname.startsWith(path))) {
    const redirectTo = request.nextUrl.searchParams.get("redirect") || "/";
    return NextResponse.redirect(new URL(redirectTo, request.url));
  }

  // Redirect unauthenticated users from protected pages
  if (!user && authRequiredPaths.some((path) => pathname.startsWith(path))) {
    // Don't redirect if already going to login (prevent loops)
    if (pathname === "/login") {
      return response;
    }
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("redirect", pathname);
    return NextResponse.redirect(loginUrl);
  }

  // Admin routes require admin or editor role
  if (user && pathname.startsWith("/admin")) {
    try {
      const { data: profile } = await supabase
        .from("profiles")
        .select("role")
        .eq("user_id", user.id)
        .single();

      if (profile?.role !== "admin" && profile?.role !== "editor") {
        return NextResponse.redirect(new URL("/", request.url));
      }
    } catch {
      // On timeout/error, deny access to admin
      return NextResponse.redirect(new URL("/", request.url));
    }
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
