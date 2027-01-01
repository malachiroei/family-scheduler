/** Normalize Israeli mobile numbers to E.164, e.g. +9725XXXXXXXX. */
export const normalizeIsraeliMobile = (raw: string): string | null => {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let digits = trimmed.replace(/[^\d+]/g, "");
  if (digits.startsWith("+")) digits = digits.slice(1);
  digits = digits.replace(/\D/g, "");
  if (digits.startsWith("972")) digits = digits.slice(3);
  if (digits.startsWith("0")) digits = digits.slice(1);
  if (!/^5\d{8}$/.test(digits)) return null;
  return `+972${digits}`;
};

export const looksLikePhone = (raw: string) => {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes("@")) return false;
  const digits = trimmed.replace(/\D/g, "");
  return digits.length >= 9 && /^[\d+\-\s()]+$/.test(trimmed);
};

export const formatIsraeliMobile = (e164: string) => {
  const normalized = normalizeIsraeliMobile(e164);
  if (!normalized) return e164;
  const local = `0${normalized.slice(4)}`;
  return `${local.slice(0, 3)}-${local.slice(3)}`;
};
