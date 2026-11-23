// Shared test environment — imported by global-setup.ts and every test file.
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = "postgres://ipa:ipa@127.0.0.1:55432/ipa_test";
process.env.SESSION_SECRET = "test-session-secret-0123456789abcdef0123456789abcdef";
process.env.LOG_LEVEL = "warn";
process.env.MAX_PAGES = "2";

export const TEST_DATABASE_URL = process.env.DATABASE_URL;
