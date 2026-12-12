# GCC website

A static [Astro](https://astro.build) site for GCC (Grocery Cart Compare).

```sh
npm ci
npm run dev     # http://localhost:4321
npm run build   # into dist/
```

On Vercel, set the project's root directory to `website/`. The changelog page is
built from `../CHANGELOG.md`, so keep "Include source files outside of the Root
Directory in the Build Step" on.

The download page asks GitHub for the latest release in the visitor's browser,
so a new release needs no rebuild.

## Recording the shopping tour

The checked-in MP4 and WebP files in `public/screenshots/` are captures of
the desktop renderer in Glass mode. The site serves them locally. Viewers
never connect to a store or OpenAI through the tour. Serve the video with
HTTP byte ranges enabled so visitors can jump straight to any chapter.

To refresh the media, use Node 22.23.4 or later, FFmpeg with libx264, and
Playwright Chromium. Run these commands from the **repository root**. The
capture tools are optional and stay out of the site build.

```sh
npm install --no-save --package-lock=false playwright@1.65.0
npx playwright install chromium
node scripts/site-screenshots.mjs
```

The script runs the app's renderer and shopping service with a temporary,
signed-out profile. It reads public New World Wellington City listings and
shows their product photos inside the app. All trolley changes are local.
The script feeds a sample conversation into Ask GCC using those same search
results. The assistant animations and Add buttons run in the actual renderer.
No ChatGPT account or personal app data is used.

Keep the video, stills and `src/lib/chapters.json` together. Chapter times are
measured during capture. Check the result before publishing, especially
stock, shelf names, the four suggestions and the savings example. Update
the selectors, product choices or surrounding copy if the store has changed.
