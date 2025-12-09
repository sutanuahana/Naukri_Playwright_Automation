// tests/naukri.spec.ts
import { test, chromium, BrowserContext, Page } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import * as dotenv from 'dotenv';
import {
  downloadKeywordBlobsToLocal,
  deleteLocalFile,
  uploadLocalFileToBlob
} from '../Utils/azureBlobUtils'; // ← adjust path if needed

dotenv.config();

// ------------------ CONFIG ------------------
const KEYWORDS_FOLDER = process.env.KEYWORDS_FOLDER || path.join(process.cwd(), 'Keyword_files');
const RESUME_FOLDER = process.env.RESUME_FOLDER || path.join(process.cwd(), 'Resumes');
const EDGE_USER_DATA = process.env.EDGE_USER_DATA!;
const EDGE_BINARY = process.env.EDGE_BINARY;
const EDGE_PROFILE = process.env.EDGE_PROFILE || 'Default';


const KEYWORDS_BLOB_PREFIX = process.env.KEYWORDS_BLOB_PREFIX || "";
const RESUME_BLOB_PREFIX = process.env.RESUME_BLOB_PREFIX || "";


// ensure local folders exist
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
// ------------------ HTML / TEXT helpers ------------------
async function extractResumeHTML(newPage: Page): Promise<string> {
  try {
    const iframe = newPage.locator('#cv-iframe');
    await iframe.waitFor({ state: 'visible', timeout: 8000 });
    const html = await iframe.getAttribute('srcdoc');
    return html || "";
  } catch (err) {
    console.warn("Could not extract resume HTML:", err);
    return "";
  }
}

function cleanResumeHtml(html: string): string {
  if (!html) return "";
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/data:[^'"]+;base64,[A-Za-z0-9+/=]+/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]+style="[^"]*display\s*:\s*none[^"]*"[^>]*>[\s\S]*?<\/[^>]+>/gi, "")
    .replace(/<[^>]+position\s*:\s*absolute[^>]*>[\s\S]*?<\/[^>]+>/gi, "");
}
function htmlToPlainText(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}
function cleanResumeText(raw: string): string {
  return raw
    .replace(/[\n\r]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\u00A0/g, " ")
    .replace(/[^\x20-\x7E]/g, "")
    .toLowerCase()
    .trim();
}

// ------------------ KEYWORD utilities ------------------
function splitCommaKeywords(line: string): string[] {
  return line.split(",").map(k => k.trim()).filter(Boolean);
}
function countKeywordMatches(resumeText: string, keywords: string[]): number {
  const cleanText = cleanResumeText(resumeText);
  let matchCount = 0;
  for (const kw of keywords) {
    const keyword = kw.trim().toLowerCase();
    if (keyword && cleanText.includes(keyword)) matchCount++;
  }
  return matchCount;
}

// ------------------ MAIN TEST ------------------
test('Naukri Resume Downloader — download keywords first, resume per keyword file', async () => {
  const skippedProfiles: Record<string, string> = {};

  // 1) Download keyword blobs into local KEYWORDS_FOLDER (if prefix provided)
  let downloadedKeywordFiles: Array<{ blobUrl: string; localPath: string; fileName: string }> = [];
  if (KEYWORDS_BLOB_PREFIX) {
    console.log(`Downloading keyword blobs from: ${KEYWORDS_BLOB_PREFIX} -> ${KEYWORDS_FOLDER}`);
    try {
      downloadedKeywordFiles = await downloadKeywordBlobsToLocal(KEYWORDS_BLOB_PREFIX, KEYWORDS_FOLDER);
      console.log(`Downloaded ${downloadedKeywordFiles.length} keyword files.`);
    } catch (err) {
      console.error("Error downloading keyword blobs:", err);
    }
  }

  // 2) Build localFilesToProcess (prefer downloaded ones)
  const localFilesToProcess: Array<{ localPath: string; fileName: string; fromBlob: boolean }> = [];
  if (downloadedKeywordFiles.length > 0) {
    for (const d of downloadedKeywordFiles) localFilesToProcess.push({ localPath: d.localPath, fileName: d.fileName, fromBlob: true });
  } else {
    const files = fs.readdirSync(KEYWORDS_FOLDER).filter(f => f.toLowerCase().endsWith('.txt'));
    for (const f of files) localFilesToProcess.push({ localPath: path.join(KEYWORDS_FOLDER, f), fileName: f, fromBlob: false });
  }

  if (localFilesToProcess.length === 0) {
    console.log(`No keyword files found in ${KEYWORDS_FOLDER}. Exiting.`);
    return;
  }

  // 3) Process each keyword file sequentially
  for (const item of localFilesToProcess) {
    const { localPath, fileName, fromBlob } = item;
    const keywordBase = path.parse(fileName).name; // e.g., sql from sql.txt
    const roleResumeLocalDir = path.join(RESUME_FOLDER, keywordBase);
    fs.mkdirSync(roleResumeLocalDir, { recursive: true });

    console.log(`\nProcessing keyword file: ${fileName} → local resume folder: ${roleResumeLocalDir}`);

    // read whole keyword file — each non-empty line is a search
    let content: string;
    try {
      content = fs.readFileSync(localPath, 'utf-8');
    } catch (err) {
      console.error(`Failed to read ${localPath}:`, err);
      continue;
    }
    const lines = content.split('\n').map(l => l.trim()).filter(Boolean);
    if (lines.length === 0) {
      console.log(`No keywords in ${fileName}, skipping.`);
      if (fromBlob) deleteLocalFile(localPath);
      continue;
    }

    // launch browser once per keyword file
    const { context, page } = await launchEdgeWithProfile(roleResumeLocalDir);
    try {
      await page.goto('https://recruit.naukri.com', { waitUntil: 'domcontentloaded' });

      // open Search Resumes menu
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

      // iterate lines (each is one search)
      for (const line of lines) {
        try {
          const keywordsForLine = splitCommaKeywords(line);
          if (keywordsForLine.length === 0) continue;
          console.log(keywordsForLine);
          console.log(keywordsForLine.length);
          const requiredMatches = Math.ceil(keywordsForLine.length * 0.5); // 50% rule

          // type search
          const keywordInput = page.locator("//input[@placeholder='Enter keywords like skills, designation and company']");
          await keywordInput.waitFor({ state: 'visible' });
          await keywordInput.fill('');
          await keywordInput.type(line);
          await page.keyboard.press('Escape');
          await page.waitForTimeout(2000);

          // set filters and search
          await page.waitForTimeout(1500);
          await page.locator("//h4[contains(text(),'Employment Details')]").click();
          await page.locator("//span[contains(text(),'15 days')]").click();
          await page.waitForTimeout(1000);
          await page.locator("//*[@id='adv-active-in']").click();
          await page.locator("//li[@value='a4']//span//span[contains(text(),'15 days')]").click();
          await page.locator("//button[@id='adv-search-btn']").click();
          await page.waitForTimeout(4000);

          // candidate links
          const hrefs: string[] = await page
            .locator("//div[@class='details-wrapper']/div/a")
            .evaluateAll((links) => links.map((l) => (l as HTMLAnchorElement).href));

          // process first candidate only (change 1 -> N to download more)
          for (let i = 0; i < Math.min(hrefs.length, 1); i++) {
            const newPage = await context.newPage();
            try {
              await newPage.goto(hrefs[i], { waitUntil: 'load', timeout: 60000 });
              await newPage.waitForTimeout(2000);

              const attachedTab = newPage.locator("//div[@class='naukri-tabs-tab']/div[text()='Attached CV']");
              const isTabVisible = await attachedTab.isVisible();
              if (!isTabVisible) {
                skippedProfiles[`${keywordBase}_profile${i}`] = 'No Attached CV tab found';
                await newPage.close();
                continue;
              }
              await attachedTab.click();
              await newPage.waitForTimeout(4000);

              const downloadBtn = newPage.locator("//button[@aria-label='Download Resume']");
              if (!(await downloadBtn.isVisible())) {
                skippedProfiles[`${keywordBase}_profile${i}`] = 'Download Resume button not found';
                await newPage.close();
                continue;
              }

              // validate resume content for keywords
              const resumeHtml = await extractResumeHTML(newPage);
              const cleanedHtml = cleanResumeHtml(resumeHtml);
              const resumeText = htmlToPlainText(cleanedHtml);
              const matchCount = countKeywordMatches(resumeText, keywordsForLine);
              console.log(`Profile ${i}: ${matchCount} / ${keywordsForLine.length} matches (required ${requiredMatches})`);

              if (matchCount < requiredMatches) {
                console.log(`Skipping profile ${i}: ${matchCount} < ${requiredMatches}`);
                skippedProfiles[`${keywordBase}_profile${i}`] = `${matchCount} matches only`;
                await newPage.close();
                continue;
              }

              // download resume to RESUME_FOLDER/<keywordBase>/
              console.log('Downloading resume...');
              const [download] = await Promise.all([
                newPage.waitForEvent('download'),
                downloadBtn.click(),
              ]);
              const suggestedName = download.suggestedFilename();
              const localSavePath = path.join(roleResumeLocalDir, suggestedName);
              await download.saveAs(localSavePath);
              console.log(`Saved resume locally: ${localSavePath}`);

              // upload to blob under RESUME_BLOB_PREFIX + keywordBase + '/'
              if (RESUME_BLOB_PREFIX) {
                const blobTarget = `${RESUME_BLOB_PREFIX}${keywordBase}/${suggestedName}`;
                try {
                  const uploadedUrl = await uploadLocalFileToBlob(localSavePath, blobTarget);
                  console.log(`Uploaded resume to blob: ${uploadedUrl}`);
                } catch (uploadErr) {
                  console.error(`Upload failed for ${localSavePath}:`, uploadErr);
                }
              }

              // delete local resume copy unless KEEP_LOCAL_RESUMES is true
             
              await newPage.waitForTimeout(1000);
              await newPage.close();
            } catch (candidateErr: any) {
              skippedProfiles[`${keywordBase}_profile${i}`] = `Error processing candidate: ${candidateErr?.message || candidateErr}`;
              try { await newPage.close(); } catch {}
            }
          } // end candidates loop

        } catch (searchErr: any) {
          console.error(`Search failed for line "${line}":`, searchErr);
        }
      } // end lines loop

    } catch (roleErr: any) {
      console.error(`Failed processing keyword file ${fileName}:`, roleErr);
    } finally {
      await context.close();
      // delete keyword file only if it was downloaded from blob
      if (fromBlob) {
        try { deleteLocalFile(localPath); console.log(`Deleted temp keyword file ${localPath}`); } catch (e) { /* ignore */ }
      }
    }
  } // end for each keyword file

  // final summary
  if (Object.keys(skippedProfiles).length > 0) {
    console.log('\n===== Skipped Profiles =====');
    for (const [p, reason] of Object.entries(skippedProfiles)) console.log(`${p}: ${reason}`);
  } else {
    console.log('\nAll processed without skipped profiles.');
  }
});
