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

  fetchFolder: publicProcedure
    .input(
      z.object({
        folderId: z.string(),
        accessToken: z.string(),
      })
    )
    .mutation(async ({ input }) => {
      console.log("[Box] Fetching folder:", input.folderId);

      const response = await fetch(
        `https://api.box.com/2.0/folders/${input.folderId}/items?fields=id,name,type,size,modified_at&limit=100`,
        {
          headers: { Authorization: `Bearer ${input.accessToken}` },
        }
      );

      if (!response.ok) {
        const errorText = await response.text();
        console.error("[Box] Folder fetch failed:", response.status, errorText);
        throw new Error(`Box folder fetch failed: ${response.status}`);
      }

      const data = await response.json();
      console.log("[Box] Folder fetched, items:", data.entries?.length ?? 0);
      return data as { entries: Array<{ id: string; name: string; type: string; size: number; modified_at: string }>; total_count: number };
    }),

  searchFiles: publicProcedure
    .input(
      z.object({
        query: z.string(),
        accessToken: z.string(),
        ancestorFolderIds: z.string().optional(),
      })
    )
    .mutation(async ({ input }) => {
      console.log("[Box] Searching for:", input.query);

      const params = new URLSearchParams({
        query: input.query,
        fields: "id,name,type,size,modified_at,path_collection",
        limit: "100",
      });

      if (input.ancestorFolderIds) {
        params.set("ancestor_folder_ids", input.ancestorFolderIds);
      }

      const url = `https://api.box.com/2.0/search?${params.toString()}`;
      console.log("[Box] Search URL:", url);

      const response = await fetch(url, {
        headers: { Authorization: `Bearer ${input.accessToken}` },
      });

      if (!response.ok) {
        const errorText = await response.text();
        console.error("[Box] Search failed:", response.status, errorText);
        throw new Error(`Box search failed: ${response.status}`);
      }

      const data = await response.json();
      console.log("[Box] Search results:", data.entries?.length ?? 0);
      return data as { entries: Array<{ id: string; name: string; type: string; size: number; modified_at: string; path_collection?: { entries: Array<{ id: string; name: string }> } }>; total_count: number };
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
