import { accountRouter } from "./routers/account";
import { contactRouter } from "./routers/contact";
import { bucketRouter } from "./routers/bucket";
import { movementRouter } from "./routers/movement";
import { overviewRouter } from "./routers/overview";
import { wealthRouter } from "./routers/wealth";
import { recoveryRouter } from "./routers/recovery";
import { recurrentRuleRouter } from "./routers/recurrent-rule";
import { userRouter } from "./routers/user";
import { router } from "./trpc";

// appRouter raíz. Los routers de dominio se montan acá a medida que se implementan con TDD.
export const appRouter = router({
  user: userRouter,
  account: accountRouter,
  contact: contactRouter,
  bucket: bucketRouter,
  movement: movementRouter,
  overview: overviewRouter,
  wealth: wealthRouter,
  recurrentRule: recurrentRuleRouter,
  recovery: recoveryRouter,
});

export type AppRouter = typeof appRouter;
