const ALLOWED_TAGS = new Set([
  "B",
  "STRONG",
  "I",
  "EM",
  "U",
  "SUP",
  "SUB",
  "BR",
  "P",
  "DIV",
  "BLOCKQUOTE",
  "UL",
  "OL",
  "LI",
]);

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function looksLikeHtml(value: string) {
  return /<\/?[a-z][\s\S]*>/i.test(value);
}

/**
 * Store only a small, safe subset of the browser-generated FRQ HTML.
 * Unknown elements are unwrapped; every attribute is dropped.
 */
export function sanitizeFrqHtml(input: string | null | undefined): string {
  if (!input) return "";
  if (!looksLikeHtml(input)) {
    return escapeHtml(input).replace(/\r\n?/g, "\n").replace(/\n/g, "<br>");
  }
  if (typeof window === "undefined" || typeof DOMParser === "undefined") {
    return escapeHtml(input);
  }

  const doc = new DOMParser().parseFromString(input, "text/html");
  const render = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      return escapeHtml(node.textContent || "");
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    const element = node as HTMLElement;
    const tag = element.tagName.toUpperCase();
    const inner = Array.from(element.childNodes).map(render).join("");
    if (!ALLOWED_TAGS.has(tag)) return inner;
    return `<${tag.toLowerCase()}>${inner}</${tag.toLowerCase()}>`;
  };
  return Array.from(doc.body.childNodes).map(render).join("");
}

export function frqPlainText(input: string | null | undefined): string {
  if (!input) return "";
  if (!looksLikeHtml(input)) return input.replace(/ /g, " ");
  if (typeof window === "undefined" || typeof DOMParser === "undefined") {
    return input
      .replace(/<[^>]*>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/\s+/g, " ")
      .trim();
  }
  const doc = new DOMParser().parseFromString(input, "text/html");
  return (doc.body.textContent || "").replace(/ /g, " ");
}
