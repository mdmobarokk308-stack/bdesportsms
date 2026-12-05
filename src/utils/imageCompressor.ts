/**
 * Image compression utility to convert camera & gallery photos into crisp HD
 * or Ultra-HD data URLs with high-quality smoothing and sharpness preservation.
 * Prevents LocalStorage QuotaExceededError while delivering HD clarity on modern phone screens.
 */

export interface ImageQualityPreset {
  width: number;
  height: number;
  quality: number;
}

export const IMAGE_QUALITY_PRESETS: Record<'standard' | 'hd' | 'ultra', ImageQualityPreset> = {
  standard: { width: 640, height: 640, quality: 0.85 },
  hd: { width: 1280, height: 1280, quality: 0.94 },
  ultra: { width: 1920, height: 1920, quality: 0.97 },
};

export function compressImageFile(
  file: File,
  maxWidth = 1280,
  maxHeight = 1280,
  quality = 0.94
): Promise<string> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = (event) => {
      const src = event.target?.result as string;
      if (!src) {
        resolve('');
        return;
      }
      // If SVG or very small, return as-is
      if (file.type.includes('svg') || file.size < 40 * 1024) {
        resolve(src);
        return;
      }
      compressImageSource(src, maxWidth, maxHeight, quality).then(resolve);
    };
    reader.onerror = () => resolve('');
    reader.readAsDataURL(file);
  });
}

export function compressImageSource(
  src: string,
  maxWidth = 1280,
  maxHeight = 1280,
  quality = 0.94
): Promise<string> {
  return new Promise((resolve) => {
    if (!src || !src.startsWith('data:image/')) {
      resolve(src);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        let width = img.width;
        let height = img.height;

        // If source image is already smaller than target bounds, don't upscale
        if (width <= maxWidth && height <= maxHeight) {
          // If already very light, return directly
          if (src.length < 200 * 1024) {
            resolve(src);
            return;
          }
        }

        if (width > height) {
          if (width > maxWidth) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          }
        } else {
          if (height > maxHeight) {
            width = Math.round((width * maxHeight) / height);
            height = maxHeight;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, width);
        canvas.height = Math.max(1, height);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(src);
          return;
        }

        // High quality image smoothing for crisp text and graphics
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';

        ctx.fillStyle = '#0a0e17';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        
        const compressed = canvas.toDataURL('image/jpeg', quality);
        resolve(compressed);
      } catch {
        resolve(src);
      }
    };
    img.onerror = () => resolve(src);
    img.src = src;
  });
}
