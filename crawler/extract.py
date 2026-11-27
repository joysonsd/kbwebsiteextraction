"""Crawl one public website with Crawl4AI and write page text plus link text as JSON.

The Next.js app spawns this script. It prints nothing on success; the JSON file
is the contract. Logs stay on stderr so a noisy library cannot break the file.
"""

from __future__ import annotations

import asyncio
import ipaddress
import json
import os
import re
import socket
import sys
from urllib.parse import urljoin, urlparse

os.environ.setdefault("CRAWL4AI_NO_CLOUD_NOTICE", "1")

from bs4 import BeautifulSoup
from crawl4ai import AsyncWebCrawler, BrowserConfig, CacheMode, CrawlerRunConfig
from crawl4ai.deep_crawling import BFSDeepCrawlStrategy
from crawl4ai.deep_crawling.filters import DomainFilter, FilterChain, URLFilter

# Leaf-ish regions. A parent is skipped when it contains one of these, so each
# sentence is written once instead of again inside every wrapping div.
BLOCK_TAGS = {
    "address",
    "article",
    "aside",
    "blockquote",
    "dd",
    "div",
    "dl",
    "dt",
    "figcaption",
    "figure",
    "footer",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "header",
    "li",
    "main",
    "nav",
    "ol",
    "p",
    "pre",
    "section",
    "table",
    "td",
    "th",
    "tr",
    "ul",
}

HEADING_TAGS = {"h1", "h2", "h3", "h4", "h5", "h6"}
ASSET_EXTENSIONS = {
    "7z",
    "aac",
    "avi",
    "bmp",
    "css",
    "csv",
    "doc",
    "docx",
    "eot",
    "gif",
    "gz",
    "ico",
    "jpeg",
    "jpg",
    "js",
    "json",
    "m4a",
    "m4v",
    "map",
    "mkv",
    "mov",
    "mp3",
    "mp4",
    "ogg",
    "otf",
    "pdf",
    "png",
    "ppt",
    "pptx",
    "rar",
    "svg",
    "tar",
    "tif",
    "tiff",
    "ttf",
    "wav",
    "webm",
    "webp",
    "woff",
    "woff2",
    "xls",
    "xlsx",
    "xml",
    "zip",
}
MAX_BLOCKS = 2500
MAX_LINKS = 500
MAX_TEXT = 8000


class SkipAssetFilter(URLFilter):
    """Keep HTML-like pages and skip files that are not page text."""

    def apply(self, url: str) -> bool:
        path = urlparse(url).path.lower()
        name = path.rsplit("/", 1)[-1]
        if "." not in name:
            return True
        extension = name.rsplit(".", 1)[-1]
        return extension not in ASSET_EXTENSIONS


def fail(message: str, output_path: str | None) -> None:
    payload = {"error": message}
    if output_path:
        with open(output_path, "w", encoding="utf-8") as handle:
            json.dump(payload, handle, ensure_ascii=False)
    else:
        print(json.dumps(payload), file=sys.stderr)
    raise SystemExit(1)


def normalize(value: str) -> str:
    text = re.sub(r"[\u0000-\u0008\u000b\u000c\u000e-\u001f]", "", value or "")
    return re.sub(r"\s+", " ", text).strip()


def assert_public_url(url: str) -> str:
    """Reject local, private, and credentialed links before any fetch."""
    parsed = urlparse(url.strip())
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise ValueError("Enter a full website link, starting with http:// or https://.")
    if parsed.username or parsed.password:
        raise ValueError("Links that include a username or password are not allowed.")

    host = parsed.hostname.lower().rstrip(".")
    blocked_suffix = (".local", ".localhost", ".internal")
    if host in {"localhost", "localhost.localdomain"} or host.endswith(blocked_suffix):
        raise ValueError("That link points at a local address. Use a public website.")

    try:
        literal = ipaddress.ip_address(host)
        addresses = [literal]
    except ValueError:
        try:
            infos = socket.getaddrinfo(host, None)
        except socket.gaierror as exc:
            raise ValueError("That website name could not be found.") from exc
        addresses = []
        for info in infos:
            try:
                addresses.append(ipaddress.ip_address(info[4][0]))
            except ValueError:
                continue

    for address in addresses:
        if (
            address.is_private
            or address.is_loopback
            or address.is_link_local
            or address.is_multicast
            or address.is_reserved
            or address.is_unspecified
        ):
            raise ValueError("That link points at a private network. Use a public website.")

    return parsed.geturl()


def clip(text: str) -> str:
    if len(text) <= MAX_TEXT:
        return text
    return text[: MAX_TEXT - 1].rstrip() + "…"


def collect_blocks(node, blocks: list[dict]) -> None:
    name = getattr(node, "name", None)
    if not name:
        return

    child_blocks = [child for child in node.find_all(BLOCK_TAGS, recursive=False)]
    if child_blocks:
        for child in node.children:
            child_name = getattr(child, "name", None)
            if child_name in BLOCK_TAGS:
                collect_blocks(child, blocks)
                continue
            if child_name:
                text = normalize(child.get_text(" ", strip=True))
            else:
                text = normalize(str(child))
            if text:
                blocks.append({"tag": "p", "text": clip(text)})
        return

    text = normalize(node.get_text(" ", strip=True))
    if not text:
        return
    tag = name if name in HEADING_TAGS or name in {"li", "pre"} else "p"
    blocks.append({"tag": tag, "text": clip(text)})


def collect_links(soup: BeautifulSoup, page_url: str) -> list[dict]:
    links: list[dict] = []
    seen: set[tuple[str, str]] = set()
    for anchor in soup.find_all("a"):
        raw_href = (anchor.get("href") or "").strip()
        if not raw_href or raw_href.lower().startswith(("javascript:", "data:", "mailto:", "tel:")):
            continue
        absolute = urljoin(page_url, raw_href)
        parsed = urlparse(absolute)
        if parsed.scheme not in {"http", "https"} or not parsed.hostname:
            continue
        href = parsed._replace(fragment="").geturl()
        text = normalize(anchor.get_text(" ", strip=True))
        if not text:
            image = anchor.find("img")
            if image:
                text = normalize(image.get("alt") or image.get("title") or "")
        if not text:
            text = normalize(anchor.get("title") or anchor.get("aria-label") or "")
        key = (text, href)
        if key in seen:
            continue
        seen.add(key)
        links.append({"text": clip(text or href), "href": href})
        if len(links) >= MAX_LINKS:
            break
    return links


def page_from_result(result) -> dict | None:
    page_url = getattr(result, "url", "") or ""
    if not page_url:
        return None

    html = getattr(result, "html", None) or getattr(result, "cleaned_html", None) or ""
    metadata = getattr(result, "metadata", None) or {}
    title = ""
    blocks: list[dict] = []
    links: list[dict] = []

    if html:
        soup = BeautifulSoup(html, "lxml")
        for tag in soup.find_all(["script", "style", "noscript", "template", "svg"]):
            tag.decompose()
        if soup.title and soup.title.string:
            title = normalize(soup.title.string)
        root = soup.body or soup
        collect_blocks(root, blocks)
        links = collect_links(soup, page_url)

    if not title:
        title = normalize(str(metadata.get("title") or "")) or page_url

    # Drop adjacent duplicates produced by nested wrappers with the same wording.
    deduped: list[dict] = []
    previous = ""
    for block in blocks:
        if block["text"] == previous:
            continue
        previous = block["text"]
        deduped.append(block)
        if len(deduped) >= MAX_BLOCKS:
            break

    if deduped and deduped[0]["text"].casefold() == title.casefold():
        deduped = deduped[1:]

    if not getattr(result, "success", False) and not deduped and not links:
        message = normalize(str(getattr(result, "error_message", "") or "This page could not be read."))
        deduped.append({"tag": "p", "text": clip(message)})

    try:
        depth = int(metadata.get("depth", 0))
    except (TypeError, ValueError):
        depth = 0

    return {
        "url": page_url,
        "title": title,
        "depth": depth,
        "blocks": deduped,
        "links": links,
    }


def as_results(results) -> list:
    if results is None:
        return []
    if isinstance(results, list):
        return results
    if hasattr(results, "html") or hasattr(results, "success"):
        return [results]
    return list(results)


async def crawl(url: str, max_pages: int, max_depth: int) -> dict:
    host = urlparse(url).hostname or ""
    allowed = [host]
    if host.startswith("www."):
        allowed.append(host[4:])
    else:
        allowed.append(f"www.{host}")

    strategy = BFSDeepCrawlStrategy(
        max_depth=max_depth,
        include_external=False,
        max_pages=max_pages,
        filter_chain=FilterChain(
            [
                DomainFilter(allowed_domains=allowed),
                SkipAssetFilter(),
            ]
        ),
    )
    run_config = CrawlerRunConfig(
        deep_crawl_strategy=strategy,
        cache_mode=CacheMode.BYPASS,
        verbose=False,
        word_count_threshold=0,
        page_timeout=25000,
        wait_until="domcontentloaded",
        exclude_external_links=False,
        excluded_tags=["script", "style", "noscript", "template"],
        check_robots_txt=False,
        mean_delay=0.15,
        max_range=0.15,
    )
    browser_config = BrowserConfig(
        headless=True,
        verbose=False,
        text_mode=True,
        light_mode=True,
        java_script_enabled=True,
    )

    async with AsyncWebCrawler(config=browser_config) as crawler:
        raw_results = await crawler.arun(url, config=run_config)

    pages = []
    for result in as_results(raw_results):
        page = page_from_result(result)
        if page:
            pages.append(page)

    pages.sort(key=lambda page: (page["depth"], page["url"]))
    seen_urls: set[str] = set()
    unique_pages = []
    for page in pages:
        if page["url"] in seen_urls:
            continue
        seen_urls.add(page["url"])
        unique_pages.append(page)

    if not unique_pages:
        raise RuntimeError("No readable pages came back from that website.")

    return {
        "startUrl": url,
        "pages": unique_pages,
        "truncated": len(unique_pages) >= max_pages,
    }


def main() -> None:
    output_path = None
    try:
        if len(sys.argv) != 5:
            fail("Crawler was started with the wrong arguments.", None)
        output_path = sys.argv[4]
        url = assert_public_url(sys.argv[1])
        max_pages = max(1, min(50, int(sys.argv[2])))
        max_depth = max(0, min(3, int(sys.argv[3])))
        payload = asyncio.run(crawl(url, max_pages, max_depth))
        with open(output_path, "w", encoding="utf-8") as handle:
            json.dump(payload, handle, ensure_ascii=False)
    except SystemExit:
        raise
    except Exception as exc:
        message = str(exc).strip() or "The website could not be read."
        fail(message.splitlines()[0][:400], output_path)


if __name__ == "__main__":
    main()
