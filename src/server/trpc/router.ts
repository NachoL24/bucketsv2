import { userRouter } from "./routers/user";
import { router } from "./trpc";

// appRouter raíz. Los routers de dominio se montan acá a medida que se implementan con TDD.
export const appRouter = router({
  user: userRouter,
});

export type AppRouter = typeof appRouter;
