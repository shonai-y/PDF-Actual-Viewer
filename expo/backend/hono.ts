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
  const state = c.req.query("state") || "";

  if (error) {
    console.log("[BoxAuth] OAuth error:", error);
    const errorHtml = [
      "<html><body>",
      "<h2>Authentication Error</h2>",
      "<script>",
      "try {",
      "  if (window.opener) {",
      '    window.opener.postMessage({ type: "box_auth_error", error: "' + error + '" }, "*");',
      "    setTimeout(function() { window.close(); }, 1000);",
      "  } else { window.close(); }",
      "} catch(e) { window.close(); }",
      "</script></body></html>",
    ].join("\n");
    return c.html(errorHtml);
  }

  if (!code) {
    console.log("[BoxAuth] No code received");
    return c.html("<html><body><p>No code</p><script>window.close();</script></body></html>");
  }

  console.log("[BoxAuth] Received code, sending to opener via postMessage");

  const successHtml = [
    "<html><body>",
    "<p>Authenticating...</p>",
    "<script>",
    "try {",
    "  if (window.opener) {",
    '    window.opener.postMessage({ type: "box_auth_success", code: "' + code + '", state: "' + state + '" }, "*");',
    "    setTimeout(function() { window.close(); }, 500);",
    "  } else {",
    '    document.body.innerHTML = "<p>Please close this window and return to the app.</p>";',
    "  }",
    "} catch(e) {",
    '  document.body.innerHTML = "<p>Error. Please close this window.</p>";',
    "}",
    "</script></body></html>",
  ].join("\n");
  return c.html(successHtml);
});

export default app;
