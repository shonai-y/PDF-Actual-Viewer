import { trpcServer } from "@hono/trpc-server";
import { Hono } from "hono";
import { cors } from "hono/cors";

import { appRouter } from "./trpc/app-router";
import { createContext } from "./trpc/create-context";

const app = new Hono();

app.use("*", cors());

app.use(
  "/trpc/*",
  trpcServer({
    endpoint: "/api/trpc",
    router: appRouter,
    createContext,
  })
);

app.get("/", (c) => {
  return c.json({ status: "ok", message: "API is running" });
});

app.get("/auth/box/callback", (c) => {
  const code = c.req.query("code");
  const error = c.req.query("error");

  if (error) {
    console.log("[BoxAuth] OAuth error:", error);
    return c.html(`<html><body><h2>認証エラー</h2><p>${error}</p><script>window.close();</script></body></html>`);
  }

  if (!code) {
    console.log("[BoxAuth] No code received");
    return c.html(`<html><body><h2>認証エラー</h2><p>認証コードがありません</p><script>window.close();</script></body></html>`);
  }

  console.log("[BoxAuth] Received code, redirecting to app");

  const appRedirectUri = `exp://p_06pptc67e7lywkcyv3hcm--expo.rork.live/--/auth/box?code=${encodeURIComponent(code)}`;

  return c.html(`<html><head><meta http-equiv="refresh" content="0;url=${appRedirectUri}"></head><body><p>リダイレクト中...</p><script>window.location.href="${appRedirectUri}";</script></body></html>`);
});

export default app;
