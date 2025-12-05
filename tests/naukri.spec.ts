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

// ------------------ EXTRACT RESUME HTML ------------------
async function extractResumeHTML(newPage: Page): Promise<string> {
  try {
    const iframe = newPage.locator('#cv-iframe');
    await iframe.waitFor({ state: 'visible', timeout: 8000 });

    const html = await iframe.getAttribute('srcdoc');
    return html || "";
  } catch (err) {
    console.log("⚠️ Could not extract resume HTML:", err);
    return "";
  }
}

// ------------------ CLEAN HTML → TEXT ------------------
function cleanResumeHtml(html: string): string {
  if (!html) return "";

  return html
    // Remove <style> ... </style> including base64 fonts
    .replace(/<style[\s\S]*?<\/style>/gi, "")

    // Remove <script> ... </script>
    .replace(/<script[\s\S]*?<\/script>/gi, "")

    // Remove base64 encoded strings
    .replace(/data:[^'"]+;base64,[A-Za-z0-9+/=]+/gi, "")

    // Remove HTML comments
    .replace(/<!--[\s\S]*?-->/g, "")

    // Remove invisible elements
    .replace(/<[^>]+style="[^"]*display\s*:\s*none[^"]*"[^>]*>[\s\S]*?<\/[^>]+>/gi, "")

    // Remove position-absolute elements
    .replace(/<[^>]+position\s*:\s*absolute[^>]*>[\s\S]*?<\/[^>]+>/gi, "");
}
function htmlToPlainText(html: string): string {
  return html
    // Remove all tags
    .replace(/<[^>]*>/g, " ")

    // Decode entities
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')

    // Remove multiple whitespace
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function cleanResumeText(raw: string): string {
  return raw
    .replace(/[\n\r]+/g, " ")       // convert newlines → space
    .replace(/\s+/g, " ")           // collapse multiple spaces → one space
    .replace(/\u00A0/g, " ")        // non-breaking space → normal space
    .replace(/[^\x20-\x7E]/g, "")   // remove hidden unicode
    .toLowerCase()
    .trim();
}



// ------------------ COUNT KEYWORD MATCHES ------------------
function countKeywordMatches(resumeText: string, keywords: string[]): number {
  const cleanText = cleanResumeText(resumeText);
  let matchCount = 0;

  for (const kw of keywords) {
    const keyword = kw.trim().toLowerCase();
    //console.log(keyword);
    if (keyword && cleanText.includes(keyword)) {
      matchCount++;
    }
  }
  return matchCount;
}

function splitCommaKeywords(line: string): string[] {
  return line
    .split(",")                 // split by comma
    .map(k => k.trim())         // remove spaces around
    .filter(k => k.length > 0); // ignore empty entries
}


// ------------------ DECISION ------------------
function shouldDownload(matchCount: number, threshold = 1): boolean {
  return matchCount >= threshold;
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
        //console.log(`Searching for keyword: ${keyword}`);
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

          for (let i = 0; i < Math.min(hrefs.length, 1); i++) {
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
              
              // ------------------ KEYWORD VALIDATION ------------------
              const resumeHtml = await extractResumeHTML(newPage);
              
              const cleanedHtml = cleanResumeHtml(resumeHtml);

              const resumeText = htmlToPlainText(cleanedHtml);
              //console.log("******************************************************")
              //console.log(resumeText);
              const keywordsList1= splitCommaKeywords(keyword);
              const matchCount = countKeywordMatches(resumeText, keywordsList1);
              //console.log("******************************************************")
              console.log(matchCount);

              console.log(`Profile ${i}: ${matchCount} keyword matches`);

              if (!shouldDownload(matchCount, 1)) {
                console.log(`❌ Skipping profile ${i} due to insufficient keyword matches`);
                skippedProfiles[`${roleName}_profile${i}`] = `${matchCount} matches only`;
                await newPage.close();
                continue;
              }

              console.log(`✔ Profile ${i} qualifies → Downloading resume...`);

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
