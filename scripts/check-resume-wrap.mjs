// check-resume-wrap.mjs
//
// Checks the résumé's line-break rule on the rendered page at desktop
// widths. The rule (Malcolm's, 2026-12-31): a bullet or context line that
// wraps may break anywhere, so long as its last line fills at least a
// fifth of the column. When it would not, the closing phrase is wrapped
// in <Keep> in resume-data.tsx so it moves down whole.
//
// Usage: start the site (npm run dev), then
//   npm run resume:wrap                     # checks http://localhost:3000
//   npm run resume:wrap -- https://…/resume # or any URL
//
// Needs Playwright, which is not a project dependency. `npm run
// demo:setup` installs it, as it does for the demo recorder.

const MIN_FILL = 0.2; // a last line under a fifth of the column fails
const WIDTHS = [1280, 1440, 1664]; // desktop, where <Keep> is active
const url = process.argv[2] ?? "http://localhost:3000/resume";

// Load Playwright lazily so a missing install gives a plain instruction
// instead of a module-resolution stack trace.
let chromium;
try {
  ({ chromium } = await import("playwright"));
} catch {
  console.error("Playwright isn't installed. Run `npm run demo:setup` first.");
  process.exit(2);
}

const browser = await chromium.launch();
const failures = [];

for (const width of WIDTHS) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  await page.goto(url, { waitUntil: "networkidle" });

  // In the page: for every résumé bullet and context line, group its
  // characters into rendered lines by vertical position, then compare the
  // last line's width to the element's. Screen-reader-only text (the
  // "opens in new tab" labels) is skipped because it takes no space.
  const lines = await page.evaluate(() => {
    const targets = [...document.querySelectorAll("main li, main .italic-kern")]
      .filter((el) => getComputedStyle(el).maxWidth === "none");
    const out = [];
    for (const el of targets) {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
        acceptNode: (n) => (n.parentElement.closest(".sr-only") ? 2 : 1),
      });
      const range = document.createRange();
      const rows = new Map();
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        for (let i = 0; i < n.length; i++) {
          range.setStart(n, i);
          range.setEnd(n, i + 1);
          const r = range.getClientRects()[0];
          if (!r || !r.width) continue;
          const key = Math.round(r.top / 4);
          const row = rows.get(key) ?? { text: "", left: Infinity, right: 0 };
          row.text += n.data[i];
          row.left = Math.min(row.left, r.left);
          row.right = Math.max(row.right, r.right);
          rows.set(key, row);
        }
      }
      if (rows.size < 2) continue;
      const last = [...rows.values()].at(-1);
      out.push({
        start: el.textContent.trim().slice(0, 50),
        tail: last.text.trim(),
        fill: (last.right - last.left) / el.getBoundingClientRect().width,
      });
    }
    return out;
  });

  for (const l of lines) {
    if (l.fill < MIN_FILL) failures.push({ width, ...l });
  }
  await page.close();
}

await browser.close();

if (failures.length) {
  console.error(`✗ ${failures.length} line(s) end on a short last line:`);
  for (const f of failures) {
    console.error(`  ${f.width}px  ${Math.round(f.fill * 100)}%  "${f.start}…" ⏎ "${f.tail}"`);
  }
  console.error("Wrap the closing phrase in <Keep> in app/resume/resume-data.tsx.");
  process.exit(1);
}
console.log(`✓ Every wrapped résumé line fills at least ${MIN_FILL * 100}% of its last line at ${WIDTHS.join(", ")}px.`);
