import { createTRPCRouter } from "./create-context";
import { boxRouter } from "./routes/box";

export const appRouter = createTRPCRouter({
  box: boxRouter,
});

export type AppRouter = typeof appRouter;
