import type { DefaultSession } from "next-auth";

// Augmentación: exponemos user.id en la sesión y en el JWT.
declare module "next-auth" {
  interface Session {
    user: {
      id: string;
    } & DefaultSession["user"];
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    id?: string;
  }
}
