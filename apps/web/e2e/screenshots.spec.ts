import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

/**
 * Regenerates the Code workspace screenshots used by the README and the marketing site
 * (apps/site/public/screens). Not part of normal test runs; run with `pnpm screenshots`.
 * Uses the E2E stack: a real Git repository behind a mock GitHub, the real runtime and Docker
 * sandbox, and a deterministic model, so the pictures are reproducible.
 * chat.png and model-lab.png come from a running app with a real model (`pnpm start`), because
 * the E2E stack's placeholder model and model list would not represent the product.
 */
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../site/public/screens');

test.describe.configure({ mode: 'serial' });

async function shot(page: Page, name: string) {
  await page.mouse.move(0, 0);
  await page.waitForTimeout(800); // let entrance animations settle
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
}

test('Code workspace screenshots', async ({ page }) => {
  test.setTimeout(300_000);

  // Connect GitHub and pick a repository.
  await page.goto('/code');
  await page.getByTestId('connect-token').click();
  await page.getByTestId('github-token').fill('ghp_screenshot_token_000000000001');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.getByRole('button', { name: 'acme', exact: true }).click();
  await page.getByTestId('repo-list').getByText('calc', { exact: true }).click();
  await expect(page.getByTestId('branch-select')).toHaveValue('main');
  await shot(page, 'connect');

  // Open the workspace and the failing file.
  await page.getByTestId('create-workspace').click();
  await expect(page.getByTestId('explorer')).toContainText('src', { timeout: 60_000 });
  await page.getByTestId('explorer').getByText('src', { exact: true }).click();
  await page.getByTestId('explorer').getByText('test', { exact: true }).click();
  await page.getByTestId('file-src/math.js').click();
  await expect(page.locator('[data-testid="editor-area"] .monaco-editor .view-lines')).toContainText('return a - b');

  // Plan Review: the agent proposes a plan and waits for approval.
  await page.getByTestId('plan-first').click();
  await page.getByTestId('agent-input').fill('Fix the failing add test');
  await page.getByTestId('agent-send').click();
  const plan = page.getByTestId('plan-review');
  await expect(plan).toBeVisible({ timeout: 60_000 });
  await shot(page, 'plan');
  await plan.getByTestId('plan-approve').click();

  // The proposed change, shown as a diff waiting for approval.
  const review = page.getByTestId('agent-panel').getByTestId('patch-review').first();
  await expect(review.getByTestId('diff-view')).toContainText('return a + b', { timeout: 60_000 });
  await shot(page, 'review');
  await review.getByTestId('approve-patch').click();

  // Activity after the tests pass.
  await page.getByTestId('agent-chat').click();
  await expect(page.getByTestId('agent-thread')).toContainText('Fixed add()', { timeout: 180_000 });
  await page.getByTestId('agent-activity').click();
  await expect(page.getByTestId('activity-list')).toContainText(/Tests passed/, { timeout: 60_000 });
  await shot(page, 'tests-pass');

  // The test suite running in the sandbox terminal.
  await page.getByTestId('bottom-terminal').click();
  await page.getByTestId('terminal-input').fill('node --test');
  await page.getByTestId('terminal-input').press('Enter');
  await expect(page.getByTestId('terminal-output')).toContainText(/pass 1/, { timeout: 120_000 });
  await shot(page, 'sandbox');

  // Replay reads the recorded history.
  await page.getByTestId('agent-chat').click();
  await page.getByTestId('open-replay').first().click();
  await expect(page.getByTestId('replay-activity')).toContainText('Patch approved');
  await shot(page, 'replay');
});

