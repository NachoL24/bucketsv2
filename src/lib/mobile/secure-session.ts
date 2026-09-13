import { registerPlugin } from "@capacitor/core";

export type LocalMobileUser = {
  id: string;
  email: string;
  name: string | null;
};

export type MobileSecureSession = {
  accessToken: string;
  refreshToken: string;
  user: LocalMobileUser;
};

export interface SecureSessionPlugin {
  saveSession(session: MobileSecureSession): Promise<void>;
  getSession(): Promise<{ session: MobileSecureSession | null }>;
  clearSession(): Promise<void>;
}

export const SecureSession = registerPlugin<SecureSessionPlugin>("SecureSession");
