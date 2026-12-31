import fs from "node:fs"
import path from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, type Plugin } from "vite"

/**
 * Turns the production build into one self-contained HTML file.
 *
 * Browsers refuse to load external `<script type="module">` files from a `file://` page, so a
 * normal build shows a blank page when double-clicked. Inlining the CSS and the JS bundle into
 * dist/index.html makes that file open directly from disk, and it keeps working the same way when
 * served from GitHub Pages. A copy is written to `photobooth.html` in the project root so it can
 * be double-clicked straight from the unzipped folder.
 */
function singleFileBuild(): Plugin {
  let outDir = ""
  return {
    name: "photobooth-single-file",
    apply: "build",
    enforce: "post",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir)
    },
    closeBundle() {
      const htmlPath = path.join(outDir, "index.html")
      if (!fs.existsSync(htmlPath)) return
      let html = fs.readFileSync(htmlPath, "utf8")
      const inlined: string[] = []

      html = html.replace(/<link\b[^>]*rel="stylesheet"[^>]*>/g, (tag) => {
        const m = tag.match(/href="\.\/([^"]+)"/)
        if (!m) return tag
        const file = path.join(outDir, m[1])
        if (!fs.existsSync(file)) return tag
        inlined.push(file)
        return `<style>\n${fs.readFileSync(file, "utf8")}\n</style>`
      })

      const scripts: string[] = []
      html = html.replace(/<script\b[^>]*type="module"[^>]*><\/script>\s*/g, (tag) => {
        const m = tag.match(/src="\.\/([^"]+)"/)
        if (!m) return tag
        const file = path.join(outDir, m[1])
        if (!fs.existsSync(file)) return tag
        inlined.push(file)
        scripts.push(fs.readFileSync(file, "utf8").replace(/<\/script/gi, "<\\/script"))
        return ""
      })

      // The bundle is an IIFE inlined as a CLASSIC script, so it must sit at the end of <body>
      // (after #root exists): a plain inline script in <head> would run before the page markup.
      if (scripts.length > 0) {
        const block = scripts.map((js) => `<script>\n${js}\n</script>\n  `).join("")
        const close = html.lastIndexOf("</body>")
        html = close >= 0 ? html.slice(0, close) + block + html.slice(close) : html + block
      }

      fs.writeFileSync(htmlPath, html)
      // root copy: double-click this one from the unzipped project folder
      fs.writeFileSync(path.resolve(outDir, "..", "photobooth.html"), html)

      // the inlined bundles are no longer referenced: drop them so dist stays small
      for (const file of inlined) fs.rmSync(file, { force: true })
      for (const dir of new Set(inlined.map((f) => path.dirname(f)))) {
        if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir)
      }
      const kb = Math.round(Buffer.byteLength(html) / 1024)
      console.log(`single-file build ready: open photobooth.html (or dist/index.html) — ${kb} kB, no server needed`)
    },
  }
}

/**
 * Drops the dev-only `file://` redirect from the built HTML. The standalone build IS the page
 * that should open on double-click, so it must not forward to a `photobooth.html` that doesn't
 * exist next to dist/index.html on GitHub Pages.
 */
function stripDevGuard(): Plugin {
  return {
    name: "photobooth-strip-dev-guard",
    apply: "build",
    transformIndexHtml: {
      order: "pre",
      handler(html) {
        return html
          .replace(/<!--[\s\S]*?-->\s*(?=<script\b[^>]*data-dev-guard)/g, "")
          .replace(/<script\b[^>]*data-dev-guard[^>]*>[\s\S]*?<\/script>\s*/g, "")
      },
    },
  }
}

export default defineConfig({
  // Relative asset paths so the built site works from any sub-folder
  // (e.g. GitHub Pages project sites at https://<user>.github.io/<repo>/).
  base: "./",
  plugins: [react(), tailwindcss(), stripDevGuard(), singleFileBuild()],
  build: {
    // no modulepreload links needed: nothing is loaded externally any more
    modulePreload: false,
    // every photostrip template is inlined as a data URL so the single-file build stays standalone
    assetsInlineLimit: 64 * 1024 * 1024,
    rollupOptions: {
      output: {
        // one self-contained IIFE chunk, so it can be inlined as a classic <script>
        format: "iife",
        inlineDynamicImports: true,
      },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
})
