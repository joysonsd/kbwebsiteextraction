import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { buildDocx, downloadName } from "@/lib/build-docx";
import type { ExtractPayload } from "@/lib/types";
import { assertPublicWebsite, clampDepth, clampPages } from "@/lib/url-guard";

const CRAWL_TIMEOUT_MS = 240_000;

/**
 * Crawl a public site with Crawl4AI and return a Word file of page text and link text.
 * The Python crawler is a local child process; this route never proxies arbitrary methods.
 */
export async function POST(request: Request) {
  let body: { url?: unknown; maxPages?: unknown; maxDepth?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Send a website link to extract." }, { status: 400 });
  }

  let website: URL;
  try {
    if (typeof body.url !== "string" || !body.url.trim()) {
      throw new Error("Enter a website link.");
    }
    website = await assertPublicWebsite(body.url);
  } catch (error) {
    const message = error instanceof Error ? error.message : "That link cannot be used.";
    return Response.json({ error: message }, { status: 400 });
  }

  const maxPages = clampPages(body.maxPages);
  const maxDepth = clampDepth(body.maxDepth);
  const python = pythonExecutable();
  if (!python) {
    return Response.json(
      {
        error:
          "The crawler is not set up yet. In this project folder run: .venv\\Scripts\\python -m pip install -r crawler/requirements.txt",
      },
      { status: 500 },
    );
  }

  const workDir = await mkdtemp(path.join(os.tmpdir(), "kb-extract-"));
  const outputPath = path.join(workDir, "extract.json");

  try {
    const stderr = await runCrawler(python, website.toString(), maxPages, maxDepth, outputPath);
    let payload: ExtractPayload;
    try {
      payload = JSON.parse(await readFile(outputPath, "utf8")) as ExtractPayload;
    } catch {
      return Response.json({ error: crawlerFailureMessage(stderr) }, { status: 500 });
    }
    if (payload.error) {
      return Response.json({ error: payload.error }, { status: 422 });
    }
    if (!payload.pages?.length) {
      return Response.json(
        { error: "No readable text came back from that website." },
        { status: 422 },
      );
    }

    const buffer = await buildDocx(payload);
    const filename = downloadName(payload.startUrl || website.toString());
    return new Response(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
        "X-Pages-Read": String(payload.pages.length),
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "The website could not be read.";
    return Response.json({ error: message }, { status: 500 });
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

function pythonExecutable(): string | null {
  const win = path.join(process.cwd(), ".venv", "Scripts", "python.exe");
  const unix = path.join(process.cwd(), ".venv", "bin", "python");
  if (existsSync(win)) return win;
  if (existsSync(unix)) return unix;
  return null;
}

function crawlerEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PYTHONIOENCODING: "utf-8",
    PYTHONUNBUFFERED: "1",
    CRAWL4AI_NO_CLOUD_NOTICE: "1",
  };
  // Prefer the durable browser install over a temporary cache path.
  const durable = path.join(process.env.LOCALAPPDATA || "", "ms-playwright");
  if (durable && existsSync(durable)) {
    env.PLAYWRIGHT_BROWSERS_PATH = durable;
  }
  return env;
}

function crawlerFailureMessage(stderr: string): string {
  if (/Executable doesn't exist|playwright install/i.test(stderr)) {
    return "The crawler browser is not installed. In this project folder run: .venv\\Scripts\\python -m playwright install chromium";
  }
  return "The website could not be read. Check the link and try again.";
}

function runCrawler(
  python: string,
  url: string,
  maxPages: number,
  maxDepth: number,
  outputPath: string,
): Promise<string> {
  const script = path.join(process.cwd(), "crawler", "extract.py");
  return new Promise((resolve, reject) => {
    const child = spawn(
      python,
      [script, url, String(maxPages), String(maxDepth), outputPath],
      {
        cwd: process.cwd(),
        windowsHide: true,
        env: crawlerEnv(),
      },
    );

    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("Reading the website took too long. Try a smaller page limit."));
    }, CRAWL_TIMEOUT_MS);

    child.stderr.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString("utf8")).slice(-4000);
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", () => {
      clearTimeout(timer);
      resolve(stderr);
    });
  });
}
