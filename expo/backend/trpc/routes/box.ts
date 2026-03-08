import { z } from "zod";
import { createTRPCRouter, publicProcedure } from "../create-context";

const BOX_TOKEN_URL = "https://api.box.com/oauth2/token";

export const boxRouter = createTRPCRouter({
  exchangeToken: publicProcedure
    .input(
      z.object({
        code: z.string(),
        redirectUri: z.string(),
      })
    )
    .mutation(async ({ input }) => {
      const clientId = process.env.EXPO_PUBLIC_BOX_CLIENT_ID;
      const clientSecret = process.env.BOX_CLIENT_SECRET;

      if (!clientId || !clientSecret) {
        throw new Error("Box credentials not configured");
      }

      console.log("[Box] Exchanging auth code for token");

      const response = await fetch(BOX_TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code: input.code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: input.redirectUri,
        }).toString(),
      });

      if (!response.ok) {
        const errorText = await response.text();
        console.error("[Box] Token exchange failed:", errorText);
        throw new Error("Box token exchange failed");
      }

      const tokenData = await response.json();
      console.log("[Box] Token exchange successful");

      return {
        accessToken: tokenData.access_token as string,
        refreshToken: tokenData.refresh_token as string,
        expiresIn: tokenData.expires_in as number,
      };
    }),

  refreshToken: publicProcedure
    .input(z.object({ refreshToken: z.string() }))
    .mutation(async ({ input }) => {
      const clientId = process.env.EXPO_PUBLIC_BOX_CLIENT_ID;
      const clientSecret = process.env.BOX_CLIENT_SECRET;

      if (!clientId || !clientSecret) {
        throw new Error("Box credentials not configured");
      }

      console.log("[Box] Refreshing token");

      const response = await fetch(BOX_TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: input.refreshToken,
          client_id: clientId,
          client_secret: clientSecret,
        }).toString(),
      });

      if (!response.ok) {
        const errorText = await response.text();
        console.error("[Box] Token refresh failed:", errorText);
        throw new Error("Box token refresh failed");
      }

      const tokenData = await response.json();
      console.log("[Box] Token refresh successful");

      return {
        accessToken: tokenData.access_token as string,
        refreshToken: tokenData.refresh_token as string,
        expiresIn: tokenData.expires_in as number,
      };
    }),

  proxyDownload: publicProcedure
    .input(z.object({ fileId: z.string(), accessToken: z.string() }))
    .mutation(async ({ input }) => {
      console.log("[Box] Proxying file download:", input.fileId);

      const response = await fetch(
        `https://api.box.com/2.0/files/${input.fileId}/content`,
        {
          headers: { Authorization: `Bearer ${input.accessToken}` },
          redirect: "follow",
        }
      );

      if (!response.ok) {
        throw new Error("Box file download failed");
      }

      const arrayBuffer = await response.arrayBuffer();
      const uint8Array = new Uint8Array(arrayBuffer);
      let binary = "";
      const chunkSize = 8192;
      for (let i = 0; i < uint8Array.length; i += chunkSize) {
        const chunk = uint8Array.subarray(
          i,
          Math.min(i + chunkSize, uint8Array.length)
        );
        for (let j = 0; j < chunk.length; j++) {
          binary += String.fromCharCode(chunk[j]);
        }
      }
      const base64 = btoa(binary);

      return { base64, size: uint8Array.length };
    }),
});
