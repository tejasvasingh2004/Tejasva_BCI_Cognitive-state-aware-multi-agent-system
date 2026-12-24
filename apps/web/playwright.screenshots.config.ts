import base from './playwright.config';

/** `pnpm screenshots`: runs only e2e/screenshots.spec.ts against the E2E stack. */
export default { ...base, testIgnore: [], testMatch: ['**/screenshots.spec.ts'] };
