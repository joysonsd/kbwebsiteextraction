export type ExtractedBlock = {
  tag: string;
  text: string;
};

export type ExtractedLink = {
  text: string;
  href: string;
};

export type ExtractedPage = {
  url: string;
  title: string;
  depth: number;
  blocks: ExtractedBlock[];
  links: ExtractedLink[];
};

export type ExtractPayload = {
  startUrl: string;
  pages: ExtractedPage[];
  truncated: boolean;
  error?: string;
};
