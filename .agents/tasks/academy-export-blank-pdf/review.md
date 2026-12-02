# Blank-PDF fix for academy export: clone repositioning in toCanvas with white-canvas guard

The academy export produced correctly named and structured ZIPs whose PDFs were entirely white. The diagnosis traced the failure to `html-to-image`'s cloning: `withHiddenContainer` parks the render target at `position: fixed; left: -10000px`, and `toCanvas`'s clone pipeline copies the element's computed `cssText` verbatim, so the cloned node kept the -10000px offset while the SVG viewBox was placed at 0,0. The content painted outside the viewBox and the rasterized canvas came back pure white with no exception, which is why the original html2canvas fallback (exception-only) never fired. The fix passes explicit `position/left/top/transform` overrides in `captureOptions.style` — which `applyStyle` applies to the clone after the `cssText` copy — and adds a `canvasHasContent` guard that detects white/zero-size canvases, retries with `skipFonts`, falls through to html2canvas, and throws a descriptive error instead of writing a blank PDF. The change is confined to `renderPdf.ts` plus a new test file; archive structure and file names are untouched.

**Watch for:** the new tests are mock-based — they prove the control flow (option passing, fallback chain, throw) but not that a real browser now renders ink into the canvas. No manual end-to-end export run is recorded in the diagnosis, so the fix is verified at the mechanism level (library source confirms the override ordering) but not at the rendered-pixel level.

**Verdict**: APPROVED

## High-level view

The mechanism was verified against the shipped library source rather than assumed: `toSvg` clones the node (computed `cssText`, off-screen offset included) and only then `applyStyle` writes `options.style` onto the clone, so the added position override lands after the offset copy and pulls the clone back into the viewBox. This also explains why the reference `CardGradesExportModal` never broke — its printable element sits in normal flow, so no override was needed there.

The guard is layered rather than a single check: white or zero-size `toCanvas` output triggers a `skipFonts` retry, then html2canvas, then a thrown error. The html2canvas fallback repositions its clone via `onclone` the same way, so both renderers now handle the off-screen container, and no path can emit a blank PDF silently.

Test coverage is the soft spot. `renderPdfCapture.test.ts` locks in all three behaviors and demonstrably failed pre-fix (verified via `git stash` per the commit message), but everything runs against mocked canvases. The one verification still missing is opening an actual exported ZIP in a browser and seeing content.

The rest of the diff is unrelated to the blank-page bug: the earlier `cbf50d2` commit (query error throwing, `.in()` batching, superadmin card, roster pixelRatio) was the prior review round, and the fix commit touches no archive or naming code.

<details>
<summary>Issues (3)</summary>

1. **No real-browser verification of rendered output** — the fix is proven against library source and mock tests, but no recorded export run shows non-white PDFs. Run one manual export in a browser (grades, statistics, roster) and record the result before closing the task.
2. **Unrelated uncommitted files in the tree** — `public/sw.js`, `public/version.json` (cache-version bump), and stale `.agents/tasks/review-doc.md`/`review.json` are modified but not committed; they aren't part of the fix commit and should be committed or reverted deliberately.
3. **html2canvas exception bypasses descriptive error** — if `toCanvas` throws and the html2canvas fallback also throws, the raw html2canvas error propagates instead of the descriptive capture message; not silent (the error toast still fires) but less actionable.

</details>

<details>
<summary>Details</summary>

### Root-cause treatment, not masking

The diagnosis's mechanism claim checks out against the actual library code. `clone-node.js` in the installed `html-to-image` does `targetStyle.cssText = window.getComputedStyle(nativeNode).cssText`, so the clone inherited `position: fixed; left: -10000px` from `withHiddenContainer`. `util.js`'s `nodeToDataURL` wraps the clone in a `foreignObject` at 0,0 with a `viewBox` sized to `width/height`, so the painted content sat 10000px to the left of the view. `applyStyle` (called by `toSvg` after cloning) assigns each `options.style` key onto the clone, and the added `position: 'relative', left: '0', top: '0', transform: 'none'` therefore overwrites the inherited offset.

A secondary confirmation: the reference `CardGradesExportModal` renders its printable element inside the preview modal in normal flow with only a display `transform: scale(...)`, so its clone lands at 0,0 unaided. Same library, same pipeline, no blank pages there — consistent with the offset being the discriminating factor, not fonts or timing.

### White-canvas guard and fallback chain

`canvasHasContent` rejects null canvases and zero dimensions, then downsamples to a 64×64 probe and scans `getImageData` for any channel below 250. A genuine capture cannot false-positive as pure white: every sheet built by `renderSheetToPdfBlob` carries a solid `#1e293b` header block that survives the downsample. If `getContext`/`drawImage`/`getImageData` are unavailable (jsdom), the guard assumes content rather than false-blanking — fail-open for the detection probe, with the final throw as the fail-closed backstop.

The capture sequence now covers both failure shapes: a *successful but blank* `toCanvas` (the original bug, which threw nothing) retries with `skipFonts: true` and then drops to html2canvas, while a *thrown* `toCanvas` follows the same ladder from the catch block. If html2canvas also yields a blank canvas, `renderElementToPdfBlob` throws the descriptive Arabic error before any `addImage` call. The html2canvas path repositions the clone through `onclone` (setting the same `position/left/top/transform` reset), so both renderers handle the off-screen container. One residual asymmetry: if html2canvas itself throws, the raw html2canvas error propagates instead of the descriptive one — noisy but not silent, and the message still reaches the user through the settings card's error toast.

### Test coverage and its limits

The three new cases pin the behaviors that matter: `captureOptions.style` carries the repositioning overrides (so a future refactor can't silently drop them), a blank `toCanvas` result routes to html2canvas rather than into `addImage`, and an all-blank attempt chain rejects with the descriptive error. The pre-fix failure was verified by stashing the fix and watching all three fail, which the commit message records. The pagination slicing test from the previous round still passes alongside.

What the tests cannot do is render pixels — the canvases are mocks flagged via a `_blank` seam, and jsdom has no rasterizer. So the suite proves the fix's control flow, not its visual outcome. Combined with the source-level confirmation of `applyStyle` ordering, confidence in the mechanism is high, but the task's acceptance criterion ("PDFs contain content") is only satisfied by an actual export. That run should be done once in a browser and noted in `diagnosis.md`.

### Archive structure and naming untouched

The fix commit (`0792d3a`) changes only `renderPdf.ts`, the new capture test, and two test timeout bumps. `buildArchive.ts` still emits `grades/<sanitized class name>.pdf`, `statistics.pdf`, and `students-roster.pdf` under `academy-export-<year>[-<month>].zip`, identical to the initial feature commit; the intermediate changes to that file (from `cbf50d2`) were the prior review's query-error and batching fixes, not naming or layout changes. `AcademyExportSettings.tsx` gained only the superadmin explanatory card and school-scoped class preview in that same earlier commit.

### Unrelated changes in the working tree

`public/sw.js` and `public/version.json` carry a routine cache-version bump, and `.agents/tasks/review-doc.md` plus `.agents/tasks/review.json` (a different task directory than this one's) hold modified prior-review output. None are part of the fix commit; they should be committed intentionally or restored so the tree the fix ships from is clean.

</details>

<details>
<summary>Files changed (fix commit 0792d3a vs prior round)</summary>

- `src/lib/academyExport/renderPdf.ts` — clone repositioning overrides, white-canvas guard, layered fallback, double-rAF wait, roster pixelRatio option
- `src/test/renderPdfCapture.test.ts` — new: option passing, blank-canvas fallback, all-blank throw
- `src/test/academyExportSettings.test.tsx`, `src/test/settingsPage.test.tsx` — waitFor/findByText timeouts raised to 5s for parallel-load flakes
- (prior round `cbf50d2`, already reviewed): `buildArchive.ts`, `AcademyExportSettings.tsx`, `renderPdfPagination.test.ts`
- Uncommitted: `public/sw.js`, `public/version.json` (cache bump), `.agents/tasks/review-doc.md`, `.agents/tasks/review.json`

Full diff: `git diff ecf32c8..HEAD`

</details>
