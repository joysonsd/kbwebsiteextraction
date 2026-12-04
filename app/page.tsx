"use client";

import { FormEvent, useState } from "react";

export default function HomePage() {
  const [url, setUrl] = useState("");
  const [maxPages, setMaxPages] = useState(30);
  const [maxDepth, setMaxDepth] = useState(2);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    setBusy(true);

    try {
      const response = await fetch("/api/extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, maxPages, maxDepth }),
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(payload?.error || "The website could not be read. Try again.");
      }

      const blob = await response.blob();
      const pages = response.headers.get("X-Pages-Read");
      const filename = filenameFrom(response.headers.get("Content-Disposition")) || "website-extract.docx";
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(objectUrl);
      setNotice(
        pages
          ? `Downloaded ${filename} with text from ${pages} page${pages === "1" ? "" : "s"}.`
          : `Downloaded ${filename}.`,
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The website could not be read. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center px-5 py-16">
      <p className="text-sm font-medium tracking-wide text-[#8a5a2b]">Knowledge base extract</p>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight text-[#1c1917]">
        Website to Word
      </h1>
      <p className="mt-3 text-base leading-7 text-[#57534e]">
        Paste a public website link. The crawler reads that page and the pages it links to on
        the same site, then downloads a Word file with every text block and every link.
      </p>

      <form onSubmit={onSubmit} className="mt-8 rounded-2xl border border-[#e7e0d4] bg-white p-5 shadow-sm">
        <label htmlFor="website" className="text-sm font-medium text-[#1c1917]">
          Website link
        </label>
        <input
          id="website"
          name="website"
          type="url"
          required
          inputMode="url"
          placeholder="https://example.com"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          className="mt-2 w-full rounded-xl border border-[#d6d3d1] bg-[#fffcf7] px-3 py-3 text-base text-[#1c1917] outline-none ring-[#9a3412] placeholder:text-[#a8a29e] focus:ring-2"
        />

        <div className="mt-4 grid grid-cols-2 gap-3">
          <label className="text-sm font-medium text-[#1c1917]">
            Pages to read
            <input
              type="number"
              min={1}
              max={50}
              value={maxPages}
              onChange={(event) => setMaxPages(Number(event.target.value))}
              className="mt-2 w-full rounded-xl border border-[#d6d3d1] bg-[#fffcf7] px-3 py-3 text-base text-[#1c1917] outline-none ring-[#9a3412] focus:ring-2"
            />
          </label>
          <label className="text-sm font-medium text-[#1c1917]">
            Link depth
            <input
              type="number"
              min={0}
              max={3}
              value={maxDepth}
              onChange={(event) => setMaxDepth(Number(event.target.value))}
              className="mt-2 w-full rounded-xl border border-[#d6d3d1] bg-[#fffcf7] px-3 py-3 text-base text-[#1c1917] outline-none ring-[#9a3412] focus:ring-2"
            />
          </label>
        </div>
        <p className="mt-2 text-sm leading-6 text-[#78716c]">
          Depth 2 reads the start page, pages it links to, and pages those link to. The file
          stops at the page limit.
        </p>

        <button
          type="submit"
          disabled={busy}
          className="mt-5 w-full rounded-xl bg-[#9a3412] px-4 py-3 text-base font-medium text-white transition hover:bg-[#7c2d12] disabled:cursor-wait disabled:opacity-70"
        >
          {busy ? "Reading the website…" : "Download Word document file"}
        </button>

        {busy ? (
          <p className="mt-3 text-sm leading-6 text-[#57534e]">
            This follows links on the same site and can take a few minutes.
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="mt-3 text-sm leading-6 text-[#9f1239]">
            {error}
          </p>
        ) : null}
        {notice ? <p className="mt-3 text-sm leading-6 text-[#3f6212]">{notice}</p> : null}
      </form>
    </main>
  );
}

function filenameFrom(header: string | null): string {
  if (!header) return "";
  const match = /filename="([^"]+)"/.exec(header);
  return match?.[1] ?? "";
}
