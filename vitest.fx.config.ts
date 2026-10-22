import { defineConfig, mergeConfig } from "vitest/config";
import base from "./vitest.config";
const database = process.env.FX_TEST_DATABASE_URL;
if (!database || new URL(database).hostname !== "127.0.0.1" || new URL(database).pathname !== "/buckets_fx_test") throw new Error("FX tests require the dedicated local buckets_fx_test database.");
export default mergeConfig(base, defineConfig({ test: { env: { DATABASE_URL: database, DATABASE_DIRECT_URL: database } } }));
