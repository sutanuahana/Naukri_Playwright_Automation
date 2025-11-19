import { Page } from '@playwright/test';

/**
 * Clicks the "Attached CV" button with retry logic.
 * Returns true if successfully clicked, false otherwise.
 */
export async function click_attached_cv(page: Page, timeout = 15000, retries = 3): Promise<boolean> {
  const xpath = "//div[contains(text(), 'Attached CV')]";
  await page.waitForTimeout(3000); // initial wait similar to Python's time.sleep(3)

  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      // Wait for element to be visible and enabled
      const attachedBtn = page.locator(xpath);
      await attachedBtn.waitFor({ state: 'visible', timeout });

      // Scroll into view (center)
      await attachedBtn.scrollIntoViewIfNeeded();
      await page.waitForTimeout(500);

      // Try JavaScript click first
      try {
        const elementHandle = await attachedBtn.elementHandle();
        if (elementHandle) {
          await page.evaluate((el) => (el as HTMLElement).click(), elementHandle);
        } else {
          throw new Error('Element handle not found');
        }
      } catch {
        // Fallback to Playwright native click
        await attachedBtn.click({ timeout });
      }

      console.log('✅ Attached CV clicked');
      return true;
    } catch (e: any) {
      console.log(`⚠️ Attempt ${attempt} failed: ${e.message}`);
      await page.waitForTimeout(1000);
    }
  }

  console.log('❌ Could not click Attached CV after retries');
  return false;
}
