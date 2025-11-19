import { test, chromium, BrowserContext, Page, Download } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import * as dotenv from 'dotenv';

dotenv.config();

// ------------------ CONFIG ------------------
const KEYWORDS_FOLDER = process.env.KEYWORDS_FOLDER || path.join(process.cwd(), 'Keyword_files');
const RESUME_FOLDER = process.env.RESUME_FOLDER || path.join(process.cwd(), 'Resumes');
const EDGE_USER_DATA = process.env.EDGE_USER_DATA!;
const EDGE_BINARY = process.env.EDGE_BINARY;
const EDGE_PROFILE = process.env.EDGE_PROFILE || 'Default';

fs.mkdirSync(KEYWORDS_FOLDER, { recursive: true });
fs.mkdirSync(RESUME_FOLDER, { recursive: true });

// ------------------ LAUNCH EDGE ------------------
async function launchEdgeWithProfile(downloadDir: string): Promise<{ context: BrowserContext, page: Page }> {
  const context = await chromium.launchPersistentContext(
    EDGE_USER_DATA,
    {
      headless: false,
      channel: 'msedge',
      executablePath: EDGE_BINARY || undefined,
      args: [
        `--profile-directory=${EDGE_PROFILE}`,
        '--start-maximized', // ✅ ensures browser opens maximized
      ],
      acceptDownloads: true,
      downloadsPath: downloadDir,
    }
  );

  const page = await context.newPage();
  await page.bringToFront();
  await page.waitForTimeout(1000);
  return { context, page };
}

// ------------------ MAIN TEST ------------------
test('Naukri Resume Downloader', async () => {

  const skippedProfiles: Record<string, string> = {};
  const keywordFiles = fs.readdirSync(KEYWORDS_FOLDER).filter(f => f.toLowerCase().endsWith('.txt'));

  for (const fileName of keywordFiles) {
    const filePath = path.join(KEYWORDS_FOLDER, fileName);
    const roleName = path.parse(fileName).name;
    const roleDownloadDir = path.join(RESUME_FOLDER, roleName);
    fs.mkdirSync(roleDownloadDir, { recursive: true });

    console.log(`\nProcessing role: ${roleName}, saving to ${roleDownloadDir}`);

    const { context, page } = await launchEdgeWithProfile(roleDownloadDir);

    try {
      await page.goto('https://recruit.naukri.com', { waitUntil: 'domcontentloaded' });

      // Hover and click "Search Resumes"
      const resdexMenu = page.locator("(//div[contains(text(),'Resdex')])[1]");
      const elementHandle = await resdexMenu.elementHandle();
      if (elementHandle) {
        await page.evaluate((el) => {
          const evt = new MouseEvent('mouseover', { bubbles: true, cancelable: true });
          (el as HTMLElement).dispatchEvent(evt);
        }, elementHandle);
      }

      const searchResumes = page.locator("//a[contains(text(),'Search Resumes')]");
      await searchResumes.waitFor({ state: 'visible', timeout: 30000 });
      await searchResumes.click();

      // Read keywords
      const keywordsList = fs.readFileSync(filePath, 'utf-8')
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean);

      for (const keyword of keywordsList) {
        console.log(`Searching for keyword: ${keyword}`);
        try {
          const keywordInput = page.locator("//input[@placeholder='Enter keywords like skills, designation and company']"); 
          await keywordInput.waitFor({ state: 'visible' }); 
          await keywordInput.fill(''); 
          await keywordInput.type(keyword); 
          await page.keyboard.press('Escape'); 
          await page.waitForTimeout(2000);

          await page.waitForTimeout(1500);
          await page.locator("//h4[contains(text(),'Employment Details')]").click();

          await page.locator("//span[contains(text(),'15 days')]").click();
          await page.waitForTimeout(1000);

          await page.locator("//*[@id='adv-active-in']").click();
          await page.locator("//li[@value='a4']//span//span[contains(text(),'15 days')]").click();

          await page.locator("//button[@id='adv-search-btn']").click();
          await page.waitForTimeout(4000);

          const hrefs: string[] = await page
            .locator("//div[@class='details-wrapper']/div/a")
            .evaluateAll((links) => links.map((l) => (l as HTMLAnchorElement).href));

          for (let i = 0; i < Math.min(hrefs.length, 10); i++) {
            const newPage = await context.newPage();
            try {
              await newPage.goto(hrefs[i], { waitUntil: 'load', timeout: 60000 });
              await newPage.waitForTimeout(2000);

              const attachedTab = newPage.locator("//div[@class='naukri-tabs-tab']/div[text()='Attached CV']");
              const isTabVisible = await attachedTab.isVisible();
              if (!isTabVisible) {
                skippedProfiles[`${roleName}_profile${i}`] = 'No Attached CV tab found';
                await newPage.close();
                continue;
              }

              await attachedTab.click();

              await page.waitForTimeout(4000);

              const downloadBtn = newPage.locator("//button[@aria-label='Download Resume']");
              if (!(await downloadBtn.isVisible())) {
                skippedProfiles[`${roleName}_profile${i}`] = 'Download Resume button not found';
                await newPage.close();
                continue;
              }

              const [download] = await Promise.all([
                newPage.waitForEvent('download'),
                downloadBtn.click(),
              ]);

              const suggestedName = download.suggestedFilename();
              const savePath = path.join(roleDownloadDir, suggestedName);
              await download.saveAs(savePath);

              console.log(`Downloaded: ${suggestedName}`);
              await newPage.waitForTimeout(1000);
              await newPage.close();

            } catch (e: any) {
              skippedProfiles[`${roleName}_profile${i}`] = `Error downloading profile: ${e.message}`;
              await newPage.close();
            }
          }

        } catch (e: any) {
          console.log(`Keyword '${keyword}' failed: ${e.message}`);
        }
      }

    } catch (e: any) {
      console.log(`Role ${roleName} failed: ${e.message}`);
    } finally {
      await context.close();
    }
  }

  if (Object.keys(skippedProfiles).length > 0) {
    console.log('\n===== Skipped Profiles =====');
    for (const [profile, reason] of Object.entries(skippedProfiles)) {
      console.log(`${profile}: ${reason}`);
    }
  }
});
