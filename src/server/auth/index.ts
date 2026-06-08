import NextAuth from "next-auth";

import { authConfig } from "./config";

// Punto único de NextAuth v5. handlers -> route handler; auth() -> Server Components.
export const { handlers, auth, signIn, signOut } = NextAuth(authConfig);
