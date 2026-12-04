// Shared test environment — imported by global-setup.ts and every test file.
// Uses port 55439 by default so tests never collide with docker-compose.override.yml (55432).
export const TEST_PG_PORT = process.env.TEST_PG_PORT ?? "55439";
export const TEST_API_PASSWORD = "ipa_api_test_password_0123456789";
export const TEST_WORKER_PASSWORD = "ipa_worker_test_password_0123456789";
export const TEST_LEARNER_PASSWORD = "ipa_learner_test_password_0123456789";

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = `postgres://ipa:ipa@127.0.0.1:${TEST_PG_PORT}/ipa_test`;
process.env.MIGRATION_DATABASE_URL = process.env.DATABASE_URL;
process.env.API_DATABASE_URL = `postgres://ipa_api:${TEST_API_PASSWORD}@127.0.0.1:${TEST_PG_PORT}/ipa_test`;
process.env.WORKER_DATABASE_URL = `postgres://ipa_worker:${TEST_WORKER_PASSWORD}@127.0.0.1:${TEST_PG_PORT}/ipa_test`;
process.env.SESSION_SECRET = "test-session-secret-0123456789abcdef0123456789abcdef";
process.env.LOG_LEVEL = "warn";
process.env.MAX_PAGES = "2";

export const TEST_DATABASE_URL = process.env.DATABASE_URL;
export const TEST_API_DATABASE_URL = process.env.API_DATABASE_URL;
export const TEST_WORKER_DATABASE_URL = process.env.WORKER_DATABASE_URL;
export const TEST_LEARNER_DATABASE_URL = `postgres://ipa_t8_learner_test:${TEST_LEARNER_PASSWORD}@127.0.0.1:${TEST_PG_PORT}/ipa_test`;
