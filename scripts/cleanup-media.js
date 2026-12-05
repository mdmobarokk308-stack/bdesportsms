import fs from 'fs';
import path from 'path';

/**
 * Automatically prunes heavy user-uploaded screen recordings, temporary videos,
 * and leftover media from public/assets/aistudio and dist/assets/aistudio so that
 * the Cloud Run container and production build stay well below the 250MB publishing limit.
 */
function cleanupDirectory(targetDir) {
  if (!fs.existsSync(targetDir)) return { removedCount: 0, freedMb: '0.00' };
  let removedCount = 0;
  let freedBytes = 0;

  try {
    const entries = fs.readdirSync(targetDir);
    for (const entry of entries) {
      const fullPath = path.join(targetDir, entry);
      try {
        const stat = fs.statSync(fullPath);
        if (stat.isFile()) {
          const isVideo = /\.(mp4|mov|avi|webm|mkv|flv|wmv)$/i.test(entry);
          const isScreenRecording = entry.startsWith('Screen_Recording_');
          // If file is a video or large temporary recording
          if (isVideo || isScreenRecording) {
            freedBytes += stat.size;
            fs.unlinkSync(fullPath);
            removedCount++;
            console.log(`[CLEANUP] Pruned heavy media: ${entry} (${(stat.size / (1024 * 1024)).toFixed(2)} MB)`);
          }
        }
      } catch (err) {
        console.warn(`[CLEANUP] Could not remove ${entry}:`, err?.message);
      }
    }
  } catch (err) {
    console.warn(`[CLEANUP] Error scanning ${targetDir}:`, err?.message);
  }

  return { removedCount, freedMb: (freedBytes / (1024 * 1024)).toFixed(2) };
}

const root = process.cwd();
const publicAiStudio = path.join(root, 'public/assets/aistudio');
const distAiStudio = path.join(root, 'dist/assets/aistudio');

const res1 = cleanupDirectory(publicAiStudio);
const res2 = cleanupDirectory(distAiStudio);

console.log(`[CLEANUP COMPLETED] Removed ${res1.removedCount + res2.removedCount} files. Freed ${(Number(res1.freedMb) + Number(res2.freedMb)).toFixed(2)} MB.`);
