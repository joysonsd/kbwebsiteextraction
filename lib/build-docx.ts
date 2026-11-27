import {
  Document,
  ExternalHyperlink,
  HeadingLevel,
  Packer,
  Paragraph,
  TextRun,
  type FileChild,
} from "docx";
import type { ExtractedBlock, ExtractPayload, ExtractedLink } from "@/lib/types";

/**
 * Turn a crawl payload into a Word file: one section per page, with the
 * visible text and then every link's wording.
 */
export async function buildDocx(payload: ExtractPayload): Promise<Buffer> {
  const host = safeHost(payload.startUrl);
  const children: FileChild[] = [
    new Paragraph({
      heading: HeadingLevel.TITLE,
      children: [new TextRun(clean(`Website extract: ${host}`))],
    }),
    new Paragraph({
      spacing: { after: 200 },
      children: [
        new TextRun({ text: "Source: ", italics: true }),
        linkRun(payload.startUrl, payload.startUrl),
      ],
    }),
    new Paragraph({
      spacing: { after: 200 },
      children: [
        new TextRun(
          clean(
            `${payload.pages.length} page${payload.pages.length === 1 ? "" : "s"} read on ${new Date().toUTCString()}.`,
          ),
        ),
      ],
    }),
  ];

  if (payload.truncated) {
    children.push(
      new Paragraph({
        spacing: { after: 280 },
        children: [
          new TextRun({
            text: "The page limit was reached, so later pages on this site were not included. Raise the page limit and submit again to read further.",
            italics: true,
          }),
        ],
      }),
    );
  }

  payload.pages.forEach((page, index) => {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        pageBreakBefore: index > 0,
        children: [new TextRun(clean(page.title || page.url))],
      }),
    );
    children.push(
      new Paragraph({
        spacing: { after: 160 },
        children: [new TextRun({ text: "Page: ", italics: true }), linkRun(page.url, page.url)],
      }),
    );

    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        children: [new TextRun("Text")],
      }),
    );
    if (page.blocks.length === 0) {
      children.push(new Paragraph({ children: [new TextRun("No readable text on this page.")] }));
    } else {
      for (const block of page.blocks) {
        children.push(blockParagraph(block));
      }
    }

    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 240 },
        children: [new TextRun("Links")],
      }),
    );
    if (page.links.length === 0) {
      children.push(new Paragraph({ children: [new TextRun("No links on this page.")] }));
    } else {
      for (const link of page.links) {
        children.push(linkParagraph(link));
      }
    }
  });

  const document = new Document({
    title: `Website extract ${host}`,
    description: payload.startUrl,
    sections: [{ children }],
  });
  return Packer.toBuffer(document);
}

function blockParagraph(block: ExtractedBlock): Paragraph {
  const text = clean(block.text);
  if (block.tag === "h1") {
    return new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun(text)] });
  }
  if (block.tag === "h2" || block.tag === "h3" || block.tag === "h4" || block.tag === "h5" || block.tag === "h6") {
    return new Paragraph({ heading: HeadingLevel.HEADING_3, children: [new TextRun(text)] });
  }
  if (block.tag === "li") {
    return new Paragraph({ bullet: { level: 0 }, children: [new TextRun(text)] });
  }
  return new Paragraph({
    spacing: { after: 80 },
    children: [new TextRun(block.tag === "pre" ? { text, font: "Consolas" } : text)],
  });
}

function linkParagraph(link: ExtractedLink): Paragraph {
  const label = clean(link.text || link.href);
  const same = label === link.href;
  return new Paragraph({
    bullet: { level: 0 },
    children: same
      ? [linkRun(label, link.href)]
      : [new TextRun(`${label} — `), linkRun(link.href, link.href)],
  });
}

function linkRun(label: string, href: string) {
  if (!/^https?:\/\//i.test(href) || href.length > 2000) {
    return new TextRun(clean(label));
  }
  return new ExternalHyperlink({
    link: href,
    children: [
      new TextRun({
        text: clean(label),
        style: "Hyperlink",
      }),
    ],
  });
}

function safeHost(startUrl: string): string {
  try {
    return new URL(startUrl).hostname;
  } catch {
    return "website";
  }
}

function clean(value: string): string {
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
}

export function downloadName(startUrl: string): string {
  const host = safeHost(startUrl).replace(/[^a-zA-Z0-9.-]+/g, "-");
  return `${host || "website"}-extract.docx`;
}
