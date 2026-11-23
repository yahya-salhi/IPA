import { describe, expect, it } from "vitest";
import { loadEnv } from "../src/env.js";

const BASE_ENV: NodeJS.ProcessEnv = {
  NODE_ENV: "test",
  DATABASE_URL: "postgres://ipa:ipa@localhost:5432/ipa_test",
  SESSION_SECRET: "0123456789abcdef0123456789abcdef",
  LOG_LEVEL: "warn",
  MAX_PAGES: "200",
};

describe("loadEnv MAX_PAGES validation", () => {
  it("accepts positive integers", () => {
    expect(loadEnv({ ...BASE_ENV, MAX_PAGES: "1" }).MAX_PAGES).toBe(1);
    expect(loadEnv({ ...BASE_ENV, MAX_PAGES: "200" }).MAX_PAGES).toBe(200);
  });

  it("rejects missing, empty, zero, negative, float, leading-zero, non-numeric and unsafe MAX_PAGES", () => {
    const withoutMaxPages = { ...BASE_ENV };
    delete withoutMaxPages.MAX_PAGES;
    expect(() => loadEnv(withoutMaxPages)).toThrow(/MAX_PAGES/);

    for (const bad of ["", "0", "-5", "2.5", "abc", "0200", "9007199254740992"]) {
      expect(() => loadEnv({ ...BASE_ENV, MAX_PAGES: bad }), `value=${bad}`).toThrow(/MAX_PAGES/);
    }
  });
});
