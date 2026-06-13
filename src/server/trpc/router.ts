import { accountRouter } from "./routers/account";
import { bucketRouter } from "./routers/bucket";
import { userRouter } from "./routers/user";
import { router } from "./trpc";

// appRouter raíz. Los routers de dominio se montan acá a medida que se implementan con TDD.
export const appRouter = router({
  user: userRouter,
  account: accountRouter,
  bucket: bucketRouter,
});

export type AppRouter = typeof appRouter;
