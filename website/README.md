# GCC website

A static [Astro](https://astro.build) site for GCC (Grocery Cart Compare).

```sh
npm install
npm run dev     # http://localhost:4321
npm run build   # into dist/
```

On Vercel, set the project's root directory to `website/`. The changelog page is
built from `../CHANGELOG.md`, so keep "Include source files outside of the Root
Directory in the Build Step" on.

Screenshots in `public/screenshots/` come from the real app running against the
made-up store in `scripts/bench/fixtures.mjs`. Retake them from the repository
root with `node scripts/site-screenshots.mjs`. Never add pictures of a real
account or a store's own product photos.

The download page asks GitHub for the latest release in the visitor's browser,
so a new release needs no rebuild.
