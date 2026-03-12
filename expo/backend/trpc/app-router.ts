import { createTRPCRouter } from "./create-context";
import { boxRouter } from "./routes/box";
import { smbRouter } from "./routes/smb";

export const appRouter = createTRPCRouter({
  box: boxRouter,
  smb: smbRouter,
});

export type AppRouter = typeof appRouter;
