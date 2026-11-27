# Website to Word

Paste a public website link, crawl that site with Crawl4AI, and download a Word file. Each page in the file has the visible text and the wording of every link.

## Run

```bash
npm install
npm run dev
```

Open http://localhost:3000, enter a link, and choose **Download Word file**.

The crawler uses the Python environment in `.venv` and Playwright Chromium. First-time setup:

```bash
python -m venv .venv
.venv\Scripts\python -m pip install -r crawler/requirements.txt
.venv\Scripts\python -m playwright install chromium
```

On macOS or Linux, use `.venv/bin/python` instead of `.venv\Scripts\python`.

The crawl stays on the same website, skips files such as images and PDFs, and stops at the page limit (1–50, default 30) and link depth (0–3, default 2).
