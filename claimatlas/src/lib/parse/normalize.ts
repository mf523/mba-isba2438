const MIN_TEXT_LENGTH = 200;

export function normalizeText(text: string): string {
  return text
    .normalize("NFC")
    .replace(/([a-z])-\n([a-z])/g, "$1$2")
    .replace(/[\u00AD\u2010\u2011]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

export function isParseable(text: string): boolean {
  return text.length >= MIN_TEXT_LENGTH;
}
