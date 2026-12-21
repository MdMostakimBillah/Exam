import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { calculateGrade as _calculateGrade, DEFAULT_SCALE } from '@/lib/storage/grading';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Global cap for every image upload in the app (logos, photos, payment
 *  proofs, branding images). Photos are stored as base64 in the DB, so a
 * tight cap keeps storage predictable (~150KB ≈ 4,500-5,000 students/GB). */
export const MAX_IMAGE_SIZE = 150 * 1024;
/** Tighter WebP photo cap (60 KB = 60,000 bytes) for bulk student uploads. */
export const BULK_STUDENT_PHOTO_MAX_BYTES = 60 * 1000;

export function generateApplicationId(): string {
  const prefix = 'APP';
  const year = new Date().getFullYear();
  const random = Math.random().toString(36).substr(2, 6).toUpperCase();
  return `${prefix}-${year}-${random}`;
}

export function generateCertificateNumber(): string {
  const prefix = 'SCX';
  const year = new Date().getFullYear();
  const random = Math.random().toString(36).substr(2, 8).toUpperCase();
  return `${prefix}-${year}-${random}`;
}

export function generateTransactionId(): string {
  return 'TXN' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).substr(2, 4).toUpperCase();
}

/** Retry a flaky server-action call once. Server actions can fail on a
 *  transient blip (dev rebuild, dropped connection, service restart) even
 *  though a second attempt succeeds a moment later. */
export async function retryOnce<T>(fn: () => Promise<T>, delayMs = 600): Promise<T> {
  try {
    return await fn();
  } catch {
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    return fn();
  }
}

export function calculateGrade(percentage: number): string {
  return _calculateGrade(percentage, DEFAULT_SCALE);
}

export function isPass(percentage: number): boolean {
  return percentage >= DEFAULT_SCALE.passPercent;
}

export function truncate(str: string, length: number): string {
  if (str.length <= length) return str;
  return str.slice(0, length) + '...';
}

export function getStatusColor(status: string): string {
  switch (status) {
    case 'ACTIVE': case 'APPROVED': case 'PAID': case 'PUBLISHED': case 'VERIFIED': case 'GENERATED': case 'ELIGIBLE': case 'TALENT_POOL': case 'GENERAL':
      return 'text-emerald-400 bg-emerald-400/10';
    case 'PENDING': case 'PAYMENT_PENDING': case 'DRAFT': case 'REVIEW': case 'GENERATED':
      return 'text-amber-400 bg-amber-400/10';
    case 'REJECTED': case 'SUSPENDED': case 'FAILED': case 'NOT_ELIGIBLE': case 'ERROR':
      return 'text-red-400 bg-red-400/10';
    case 'CLOSED': case 'ARCHIVED': case 'INACTIVE': case 'REFUNDED':
      return 'text-zinc-400 bg-zinc-400/10';
    default:
      return 'text-brand-accent bg-brand-accent-soft';
  }
}

export function getInitials(name: string): string {
  return name.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2);
}

/**
 * Capitalizes each word in a string (Title Case / Capitalized Words).
 * e.g., "mohammad ali" -> "Mohammad Ali", "dhanmondi, dhaka" -> "Dhanmondi, Dhaka"
 */
export function capitalizeWords(text: string): string {
  if (!text) return text;
  return text.replace(/(^|[\s.\-\/])([a-z])/g, (_, boundary, char) => boundary + char.toUpperCase());
}

export interface CompressImageOptions {
  maxSide?: number;
  maxSizeBytes?: number;
  initialQuality?: number;
  minQuality?: number;
  minSide?: number;
}

/**
 * Calculates approximate decoded byte size of a base64 data URL.
 */
export function getBase64SizeInBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(',');
  if (comma === -1) return Math.floor((dataUrl.length * 3) / 4);
  const base64Str = dataUrl.slice(comma + 1);
  const padding = base64Str.endsWith('==') ? 2 : base64Str.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64Str.length * 3) / 4) - padding);
}

/**
 * Compresses an image File or Blob to WebP format with a maximum dimension (max side)
 * and maximum file size (default 150KB = 153,600 bytes).
 */
export async function compressImageToWebP(
  file: File | Blob,
  options: CompressImageOptions = {}
): Promise<string> {
  const maxSide = options.maxSide ?? 1024;
  const maxSizeBytes = options.maxSizeBytes ?? MAX_IMAGE_SIZE;
  const initialQuality = options.initialQuality ?? 0.85;

  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();

    const naturalMax = Math.max(img.naturalWidth, img.naturalHeight);
    if (naturalMax < 1) {
      throw new Error("Invalid image dimensions");
    }

    let currentSide = Math.min(maxSide, naturalMax);
    let quality = initialQuality;
    const minQuality = options.minQuality ?? (maxSizeBytes <= 70 * 1024 ? 0.15 : 0.35);
    const minSide = options.minSide ?? (maxSizeBytes <= 70 * 1024 ? 140 : 300);

    const render = (targetSide: number, q: number): string => {
      const scale = Math.min(1, targetSide / naturalMax);
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));

      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) return "";

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";

      // White background so transparent PNGs/WebPs look clean on white paper / printouts
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);

      let out = canvas.toDataURL("image/webp", q);
      // Fallback if browser canvas does not support image/webp
      if (!out.startsWith("data:image/webp")) {
        out = canvas.toDataURL("image/jpeg", q);
      }
      return out;
    };

    let result = render(currentSide, quality);

    // Iteratively decrease quality and/or side until byte size <= maxSizeBytes
    while (result && getBase64SizeInBytes(result) > maxSizeBytes && (quality > minQuality || currentSide > minSide)) {
      if (quality > minQuality + 0.05) {
        quality = Math.max(minQuality, +(quality - 0.1).toFixed(2));
      } else if (currentSide > minSide) {
        currentSide = Math.max(minSide, Math.round(currentSide * 0.78));
        quality = 0.75;
      } else {
        quality = minQuality;
      }
      result = render(currentSide, quality);
    }

    // Safety net for ultra-dense images: continue downscaling dimensions at minQuality until <= maxSizeBytes
    while (result && getBase64SizeInBytes(result) > maxSizeBytes && currentSide > 48) {
      currentSide = Math.max(48, Math.round(currentSide * 0.72));
      result = render(currentSide, minQuality);
    }

    if (!result) {
      throw new Error("Failed to process image");
    }

    return result;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Formats a 24-hour time string (e.g., "14:00" or "09:30") into 12-hour
 * AM/PM format (e.g., "2:00 PM" or "9:30 AM").
 */
export function formatTime12h(time?: string): string {
  const raw = (time || '').trim();
  if (!raw) return '';
  if (/\b(am|pm)\b/i.test(raw)) return raw;
  const match = raw.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match) return raw;
  const hour24 = parseInt(match[1], 10);
  const minute = parseInt(match[2], 10);
  if (hour24 < 0 || hour24 > 23 || minute < 0 || minute > 59) return raw;
  const period = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${match[2]} ${period}`;
}

/**
 * Formats a start/end time pair into a 12-hour AM/PM range
 * (e.g., "2:00 PM–4:30 PM").
 */
export function formatTimeRange12h(startTime?: string, endTime?: string): string {
  const start = formatTime12h(startTime);
  const end = formatTime12h(endTime);
  if (start && end) return `${start}–${end}`;
  return start || end;
}
