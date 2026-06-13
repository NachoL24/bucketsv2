import { accountRouter } from "./routers/account";
import { bucketRouter } from "./routers/bucket";
import { movementRouter } from "./routers/movement";
import { userRouter } from "./routers/user";
import { router } from "./trpc";

// appRouter raíz. Los routers de dominio se montan acá a medida que se implementan con TDD.
export const appRouter = router({
  user: userRouter,
  account: accountRouter,
  bucket: bucketRouter,
  movement: movementRouter,
});

export type AppRouter = typeof appRouter;
