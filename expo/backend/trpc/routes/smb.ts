import { z } from "zod";
import { createTRPCRouter, publicProcedure } from "../create-context";
import SMB2 from "smb2";

const FILE_EXTENSIONS = /\.(pdf|doc|docx|xls|xlsx|ppt|pptx|txt|csv|rtf|odt|ods|odp|jpg|jpeg|png|gif|bmp|tif|tiff|svg|webp|mp4|avi|mov|wmv|mp3|wav|wma|zip|rar|7z|tar|gz|bz2|exe|msi|dll|bat|cmd|ps1|sh|iso|img|ai|psd|eps|indd|dwg|dxf|step|stl|obj|fbx|xml|json|html|css|js|ts|py|java|cpp|c|h|log|ini|cfg|yaml|yml|md|sql)$/i;

function buildSharePath(address: string, shareName: string): string {
  const cleanAddr = address.replace(/^\\+/, "").replace(/\\/g, "").trim();
  const cleanShare = shareName.replace(/^\\+/, "").replace(/\\/g, "").trim();
  return `\\\\${cleanAddr}\\${cleanShare}`;
}

function isLikelyFile(name: string): boolean {
  return FILE_EXTENSIONS.test(name);
}

function smbReaddir(client: SMB2, path: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    client.readdir(path, (err: Error | null, files?: string[]) => {
      if (err) reject(err);
      else resolve(files ?? []);
    });
  });
}

function smbReadFile(client: SMB2, path: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    client.readFile(path, (err: Error | null, data?: Buffer) => {
      if (err) reject(err);
      else resolve(data ?? Buffer.alloc(0));
    });
  });
}

function handleSmbError(error: unknown): never {
  const msg = error instanceof Error ? error.message : String(error);
  console.error("[SMB] Error:", msg);

  if (msg.includes("STATUS_LOGON_FAILURE") || msg.includes("STATUS_ACCESS_DENIED")) {
    throw new Error("認証に失敗しました。ユーザー名とパスワードを確認してください。");
  }
  if (msg.includes("ECONNREFUSED")) {
    throw new Error("サーバーへの接続が拒否されました。アドレスとポートを確認してください。");
  }
  if (msg.includes("ETIMEDOUT") || msg.includes("EHOSTUNREACH") || msg.includes("ENOTFOUND")) {
    throw new Error("サーバーに接続できません。ネットワーク接続とアドレスを確認してください。");
  }
  if (msg.includes("STATUS_BAD_NETWORK_NAME") || msg.includes("STATUS_OBJECT_NAME_NOT_FOUND")) {
    throw new Error("共有名が見つかりません。共有名を確認してください。");
  }
  if (msg.includes("STATUS_NOT_A_DIRECTORY")) {
    throw new Error("指定されたパスはディレクトリではありません。");
  }
  throw new Error(`SMBエラー: ${msg}`);
}

export const smbRouter = createTRPCRouter({
  listDirectory: publicProcedure
    .input(
      z.object({
        address: z.string(),
        shareName: z.string(),
        domain: z.string().default("WORKGROUP"),
        username: z.string(),
        password: z.string(),
        path: z.string().default(""),
      })
    )
    .mutation(async ({ input }) => {
      const sharePath = buildSharePath(input.address, input.shareName);
      console.log("[SMB] Listing directory:", sharePath, "path:", input.path || "(root)");

      const client = new SMB2({
        share: sharePath,
        domain: input.domain || "WORKGROUP",
        username: input.username,
        password: input.password,
        autoCloseTimeout: 0,
      });

      try {
        const dirPath = input.path ? input.path.replace(/\//g, "\\") : "";
        const files = await smbReaddir(client, dirPath);

        const filtered = files.filter((f) => f !== "." && f !== ".." && !f.startsWith("~$"));
        const entries = filtered.map((name) => ({
          name,
          type: isLikelyFile(name) ? ("file" as const) : ("folder" as const),
        }));

        entries.sort((a, b) => {
          if (a.type === "folder" && b.type === "file") return -1;
          if (a.type === "file" && b.type === "folder") return 1;
          return a.name.localeCompare(b.name, "ja");
        });

        console.log("[SMB] Listed", entries.length, "items");
        return { entries };
      } catch (error) {
        handleSmbError(error);
      } finally {
        try {
          client.close();
        } catch {
          // ignore close errors
        }
      }
    }),

  downloadFile: publicProcedure
    .input(
      z.object({
        address: z.string(),
        shareName: z.string(),
        domain: z.string().default("WORKGROUP"),
        username: z.string(),
        password: z.string(),
        filePath: z.string(),
      })
    )
    .mutation(async ({ input }) => {
      const sharePath = buildSharePath(input.address, input.shareName);
      const filePath = input.filePath.replace(/\//g, "\\");
      console.log("[SMB] Downloading file:", sharePath, "file:", filePath);

      const client = new SMB2({
        share: sharePath,
        domain: input.domain || "WORKGROUP",
        username: input.username,
        password: input.password,
        autoCloseTimeout: 0,
      });

      try {
        const data = await smbReadFile(client, filePath);
        const base64 = Buffer.from(data).toString("base64");
        console.log("[SMB] Downloaded file, size:", data.length);
        return { base64, size: data.length };
      } catch (error) {
        handleSmbError(error);
      } finally {
        try {
          client.close();
        } catch {
          // ignore close errors
        }
      }
    }),
});
