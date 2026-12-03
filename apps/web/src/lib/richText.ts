const TAG_RE = /<[^>]*>/g;
const IMG_RE = /<img\b/i;
const BLANK_ENTITY_RE = /&nbsp;|&#160;|&#xa0;/gi;

export function hasRichTextContent(html: string | null | undefined): boolean {
  if (!html) return false;
  if (IMG_RE.test(html)) return true;
  const text = html.replace(TAG_RE, " ").replace(BLANK_ENTITY_RE, " ");
  return text.trim().length > 0;
}
