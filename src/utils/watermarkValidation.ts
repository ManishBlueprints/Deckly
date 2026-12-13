export const WATERMARK_TEXT_REQUIRED = "Enter watermark text before saving with watermarking enabled.";

export function clearWatermarkTextError(error: string | null) {
  return error === WATERMARK_TEXT_REQUIRED ? null : error;
}
