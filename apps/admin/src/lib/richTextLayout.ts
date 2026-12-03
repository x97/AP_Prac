const TEXT_STYLE_PROPERTIES = [
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "lineHeight",
  "letterSpacing",
  "textAlign",
  "textTransform",
  "whiteSpace",
  "wordBreak",
  "overflowWrap",
] as const;

function measureTextHeight(paragraph: HTMLElement, width: number): number {
  const clone = paragraph.cloneNode(true) as HTMLElement;
  clone
    .querySelectorAll("[data-resize-container], img")
    .forEach((node) => node.remove());

  const computed = getComputedStyle(paragraph);
  clone.style.position = "fixed";
  clone.style.left = "-10000px";
  clone.style.top = "0";
  clone.style.visibility = "hidden";
  clone.style.width = `${width}px`;
  clone.style.margin = "0";
  clone.style.padding = "0";
  clone.style.minHeight = "0";
  clone.style.display = "block";
  clone.style.boxSizing = "border-box";
  TEXT_STYLE_PROPERTIES.forEach((property) => {
    clone.style[property] = computed[property];
  });

  document.body.appendChild(clone);
  const height = clone.getBoundingClientRect().height;
  clone.remove();
  return height;
}

/**
 * Text next to a floated image normally falls below the image once the image
 * ends. Extend the float's bottom margin to the wrapped text height so the
 * text keeps using the side column for the whole paragraph.
 */
export function balanceRichTextImages(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>("p").forEach((paragraph) => {
    const images = paragraph.querySelectorAll<HTMLImageElement>(
      'img[data-float="left"], img[data-float="right"]',
    );
    if (images.length !== 1) return;
    const image = images[0];
    const target =
      image.closest<HTMLElement>("[data-resize-container]") || image;
    if (!paragraph.contains(target)) return;

    const style = getComputedStyle(target);
    const marginLeft = parseFloat(style.marginLeft) || 0;
    const marginRight = parseFloat(style.marginRight) || 0;
    const marginTop = parseFloat(style.marginTop) || 0;
    const floatWidth = target.offsetWidth + marginLeft + marginRight;
    const columnWidth = paragraph.clientWidth - floatWidth;
    if (columnWidth < 60 || target.offsetWidth === 0) return;

    const textHeight = measureTextHeight(paragraph, columnWidth);
    const marginBottom = Math.max(
      8,
      textHeight - marginTop - target.offsetHeight + 1,
    );
    target.style.setProperty(
      "--float-margin-bottom",
      `${Math.ceil(marginBottom)}px`,
    );
  });
}
