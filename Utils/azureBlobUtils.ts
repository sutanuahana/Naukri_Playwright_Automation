/**
 * Utils/azureBlobUtils.ts
 *
 * Azure Blob helper utilities (dynamic-import safe).
 *
 * Key exports:
 *  - DEFAULT_KEYWORDS_FOLDER
 *  - downloadKeywordBlobsToLocal(folderPrefix, localFolder?)
 *  - deleteLocalFile(localPath)
 *  - getFileNameFromBlobUrl(blobUrl)
 *  - listBlobsInFolder(folderPrefix)
 *  - downloadBlobToTempFile(blobUrl)
 *  - uploadLocalFileToBlob(localFilePath, blobName)
 *  - uploadBase64ToBlob(base64Data, fileName)
 *  - deleteBlob(blobUrl)
 */

import * as dotenv from "dotenv";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as crypto from "crypto";
import * as mime from "mime-types";

dotenv.config(); // load .env

// Config defaults exposed for convenience
export const DEFAULT_KEYWORDS_FOLDER = process.env.KEYWORDS_FOLDER || path.join(process.cwd(), "Keyword_files");
const AZURE_CONNECTION_STRING = process.env.AZURE_CONNECTION_STRING || "";
const AZURE_CONTAINER_NAME = process.env.AZURE_CONTAINER_NAME || "";
let AZURE_FOLDER_PATH = process.env.AZURE_FOLDER_PATH || "";
if (AZURE_FOLDER_PATH && !AZURE_FOLDER_PATH.endsWith("/")) AZURE_FOLDER_PATH = AZURE_FOLDER_PATH + "/";

if (!AZURE_CONNECTION_STRING) console.warn("AZURE_CONNECTION_STRING not set");
if (!AZURE_CONTAINER_NAME) console.warn("AZURE_CONTAINER_NAME not set");

// --- helper: id generator (no uuid dependency) ---
function generateId(): string {
  // prefer crypto.randomUUID if available
  // @ts-ignore
  if (typeof crypto.randomUUID === "function") {
    // @ts-ignore
    return crypto.randomUUID();
  }
  return crypto.randomBytes(16).toString("hex");
}

// --- dynamic import cache for azure sdk ---
type AzureModule = typeof import("@azure/storage-blob");
let azureModule: AzureModule | null = null;
async function loadAzureModule(): Promise<AzureModule> {
  if (azureModule) return azureModule;
  azureModule = await import("@azure/storage-blob");
  return azureModule;
}

// get BlobServiceClient (async)
export async function getBlobServiceClient(): Promise<import("@azure/storage-blob").BlobServiceClient> {
  const azure = await loadAzureModule();
  return azure.BlobServiceClient.fromConnectionString(AZURE_CONNECTION_STRING);
}

/** Lists blob URLs for a given container prefix */
export async function listBlobsInFolder(folderPrefix: string): Promise<string[]> {
  try {
    const blobServiceClient = await getBlobServiceClient();
    const containerClient = blobServiceClient.getContainerClient(AZURE_CONTAINER_NAME);
    const prefix = folderPrefix || "";
    const iter = containerClient.listBlobsFlat({ prefix });
    const urls: string[] = [];
    for await (const blob of iter) {
      urls.push(`https://${blobServiceClient.accountName}.blob.core.windows.net/${AZURE_CONTAINER_NAME}/${blob.name}`);
    }
    return urls;
  } catch (err) {
    console.error(`Error listing blobs for prefix ${folderPrefix}:`, err);
    return [];
  }
}

/**
 * Download a blob URL to a temp file and return the local temp path.
 * Caller should unlink the returned path when done.
 */
export async function downloadBlobToTempFile(blobUrl: string): Promise<string> {
  try {
    const blobServiceClient = await getBlobServiceClient();
    const parsed = new URL(blobUrl);

    let blobPath = parsed.pathname;
    if (blobPath.startsWith("/")) blobPath = blobPath.slice(1);
    if (blobPath.startsWith(`${AZURE_CONTAINER_NAME}/`)) {
      blobPath = blobPath.slice(AZURE_CONTAINER_NAME.length + 1);
    }

    const containerClient = blobServiceClient.getContainerClient(AZURE_CONTAINER_NAME);
    const blobClient = containerClient.getBlobClient(blobPath);

    const suffix = path.extname(blobPath) || "";
    const tempFileName = path.join(os.tmpdir(), `download_${generateId()}${suffix}`);

    const downloadResponse = await blobClient.download();
    const downloaded = await streamToBuffer((downloadResponse as any).readableStreamBody);
    fs.writeFileSync(tempFileName, downloaded);

    return tempFileName;
  } catch (err) {
    console.error(`Error downloading blob ${blobUrl}:`, err);
    throw err;
  }
}

/** Helper: move a file across devices safely (rename or copy+unlink on EXDEV) */
function moveFileAcrossDevices(src: string, dest: string): void {
  try {
    // try rename first (fast, same-device)
    fs.renameSync(src, dest);
  } catch (err: any) {
    if (err && err.code === "EXDEV") {
      // cross-device, fallback to copy + unlink
      try {
        fs.copyFileSync(src, dest);
        fs.unlinkSync(src);
      } catch (copyErr) {
        // throw a wrapped error to preserve original stack
        throw new Error(`Failed to move file across devices (copy+unlink) from ${src} -> ${dest}: ${copyErr}`);
      }
    } else {
      // rethrow unexpected errors
      throw err;
    }
  }
}

/**
 * Download all keyword blobs under a prefix and save them into localFolder.
 * If localFolder is omitted it will use DEFAULT_KEYWORDS_FOLDER.
 * Returns array of objects: { blobUrl, localPath, fileName } where fileName is basename.
 */
export async function downloadKeywordBlobsToLocal(
  folderPrefix: string,
  localFolder?: string
): Promise<Array<{ blobUrl: string; localPath: string; fileName: string }>> {
  const results: Array<{ blobUrl: string; localPath: string; fileName: string }> = [];
  try {
    if (!folderPrefix) {
      console.warn("downloadKeywordBlobsToLocal: folderPrefix is empty");
      return results;
    }
    const blobUrls = await listBlobsInFolder(folderPrefix);
    if (!blobUrls || blobUrls.length === 0) return results;

    const targetFolder = localFolder || DEFAULT_KEYWORDS_FOLDER;
    fs.mkdirSync(targetFolder, { recursive: true });

    for (const blobUrl of blobUrls) {
      try {
        const tempFile = await downloadBlobToTempFile(blobUrl);
        const fileName = getFileNameFromBlobUrl(blobUrl);
        const targetPath = path.join(targetFolder, fileName);

        // if file already exists locally, remove it first
        try { fs.unlinkSync(targetPath); } catch (e) { /* ignore */ }

        // Move file safely across devices
        moveFileAcrossDevices(tempFile, targetPath);

        results.push({ blobUrl, localPath: targetPath, fileName });
      } catch (err) {
        console.error(`Failed to download keyword blob ${blobUrl}:`, err);
        // continue with next files
      }
    }
    return results;
  } catch (err) {
    console.error("Error in downloadKeywordBlobsToLocal:", err);
    return results;
  }
}

/** Extract file name (basename) from blob URL */
export function getFileNameFromBlobUrl(blobUrl: string): string {
  try {
    const parsed = new URL(blobUrl);
    let blobPath = parsed.pathname;
    if (blobPath.startsWith("/")) blobPath = blobPath.slice(1);
    if (blobPath.startsWith(`${AZURE_CONTAINER_NAME}/`)) blobPath = blobPath.slice(AZURE_CONTAINER_NAME.length + 1);
    return path.basename(blobPath);
  } catch (err) {
    const parts = blobUrl.split("/");
    return parts[parts.length - 1] || `file_${generateId()}`;
  }
}

/** safe unlink wrapper */
export function deleteLocalFile(localPath: string): void {
  try {
    if (localPath && fs.existsSync(localPath)) fs.unlinkSync(localPath);
  } catch (err) {
    console.warn(`deleteLocalFile failed for ${localPath}:`, err);
  }
}

/** Upload a local file to the specified blobName (including prefix) and return the blob URL */
export async function uploadLocalFileToBlob(localFilePath: string, blobName: string): Promise<string> {
  try {
    const blobServiceClient = await getBlobServiceClient();
    const containerClient = blobServiceClient.getContainerClient(AZURE_CONTAINER_NAME);

    const ext = path.extname(localFilePath).toLowerCase();
    const contentType = (mime.lookup(ext) as string) || "application/octet-stream";

    const blockBlobClient = containerClient.getBlockBlobClient(blobName);
    await blockBlobClient.uploadFile(localFilePath, {
      blobHTTPHeaders: { blobContentType: contentType }
    } as any);

    return `https://${blobServiceClient.accountName}.blob.core.windows.net/${AZURE_CONTAINER_NAME}/${blobName}`;
  } catch (err) {
    console.error(`Error uploading local file ${localFilePath} to blob ${blobName}:`, err);
    throw err;
  }
}

/** Upload base64 (data URI) content to blob under AZURE_FOLDER_PATH and return blob URL */
export async function uploadBase64ToBlob(base64Data: string, fileName: string): Promise<string | null> {
  try {
    const blobServiceClient = await getBlobServiceClient();
    const containerClient = blobServiceClient.getContainerClient(AZURE_CONTAINER_NAME);

    if (base64Data.startsWith("string_data:")) base64Data = base64Data.replace("string_data:", "");
    if (base64Data.endsWith(":string_data")) base64Data = base64Data.replace(/:string_data$/, "");

    const commaIndex = base64Data.indexOf(",");
    if (commaIndex === -1) throw new Error("Invalid base64 data URI: missing comma separator.");
    const header = base64Data.substring(0, commaIndex);
    const encoded = base64Data.substring(commaIndex + 1);

    const mimeType = header.split(";")[0].split(":")[1] || "application/octet-stream";
    let fileExt = mime.extension(mimeType) || "";

    const extensionMap: Record<string, string> = {
      "vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
      "vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
      "vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
      "vnd.ms-excel": "xls",
    };
    if (!fileExt) {
      for (const k of Object.keys(extensionMap)) {
        if (mimeType.includes(k)) { fileExt = extensionMap[k]; break; }
      }
    }
    if (!fileExt) {
      const extFromName = path.extname(fileName).replace(".", "");
      fileExt = extFromName || "bin";
    }

    const decoded = Buffer.from(encoded, "base64");
    const root = path.basename(fileName, path.extname(fileName)).replace(/[^\w\s.-]/g, "").replace(/\s+/g, "_");
    const timestamp = new Date().toISOString().replace(/[-:.TZ]/g, "");
    const finalFileName = `${root}_${timestamp}.${fileExt}`;
    const blobName = `${AZURE_FOLDER_PATH}${finalFileName}`;

    const container = containerClient;
    const blockBlobClient = container.getBlockBlobClient(blobName);
    await blockBlobClient.uploadData(decoded, { blobHTTPHeaders: { blobContentType: mimeType } } as any);

    return `https://${blobServiceClient.accountName}.blob.core.windows.net/${AZURE_CONTAINER_NAME}/${blobName}`;
  } catch (err) {
    console.error("Error uploading base64 to blob:", err);
    return null;
  }
}

/** Delete a blob by its public URL */
export async function deleteBlob(blobUrl: string): Promise<void> {
  try {
    const blobServiceClient = await getBlobServiceClient();
    const parsed = new URL(blobUrl);
    let blobPath = parsed.pathname;
    if (blobPath.startsWith("/")) blobPath = blobPath.slice(1);
    if (blobPath.startsWith(`${AZURE_CONTAINER_NAME}/`)) {
      blobPath = blobPath.slice(AZURE_CONTAINER_NAME.length + 1);
    }

    const containerClient = blobServiceClient.getContainerClient(AZURE_CONTAINER_NAME);
    const blobClient = containerClient.getBlobClient(blobPath);

    const response = await blobClient.deleteIfExists();
    if (response.succeeded) console.log(`Deleted blob: ${blobPath}`);
    else console.log(`Blob not found: ${blobPath}`);
  } catch (err) {
    console.error(`Error deleting blob ${blobUrl}:`, err);
  }
}

/** helper: stream -> buffer */
async function streamToBuffer(readable: NodeJS.ReadableStream | null): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    if (!readable) return resolve(Buffer.from([]));
    const chunks: Buffer[] = [];
    readable.on("data", (data) => chunks.push(Buffer.isBuffer(data) ? data : Buffer.from(data)));
    readable.on("end", () => resolve(Buffer.concat(chunks)));
    readable.on("error", reject);
  });
}
