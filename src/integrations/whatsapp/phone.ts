/**
 * Turns a stored guardian phone ("98765 43210", "+91-98765-43210", "098765 43210") into WhatsApp's digits-only form
 * with the country code. Ten-digit numbers are taken as Indian (+91). Anything unclear is null: better no message than
 * a message to a stranger.
 */
export function toWhatsAppNumber(phone: string): string | null {
  const digits = phone.replace(/[^0-9+]/g, "");
  if (/^\+[1-9]\d{7,14}$/.test(digits)) return digits.slice(1);
  const plain = digits.replace(/\+/g, "");
  if (/^[6-9]\d{9}$/.test(plain)) return `91${plain}`;
  if (/^0[6-9]\d{9}$/.test(plain)) return `91${plain.slice(1)}`;
  if (/^91[6-9]\d{9}$/.test(plain)) return plain;
  return null;
}
