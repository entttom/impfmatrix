import { createRequire } from "node:module";
import { copyFileSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { defineConfig, type Plugin } from "vite";
import { VitePWA } from "vite-plugin-pwa";

const require = createRequire(import.meta.url);
const zxing = dirname(require.resolve("zxing-wasm/reader")) + "/../../..";
const reader = require.resolve("zxing-wasm/reader/zxing_reader.wasm");
const tesseract = dirname(require.resolve("tesseract.js/package.json"));
const core = dirname(
  createRequire(join(tesseract, "package.json")).resolve(
    "tesseract.js-core/package.json",
  ),
);

const assets = new Map([
  ["decoder/zxing_reader.wasm", reader],
  ["ocr/worker.min.js", join(tesseract, "dist/worker.min.js")],
  ...["deu", "eng"].map((lang): [string, string] => [
    "ocr/" + lang + ".traineddata.gz",
    join(
      dirname(require.resolve("@tesseract.js-data/" + lang + "/package.json")),
      "4.0.0_best_int",
      lang + ".traineddata.gz",
    ),
  ]),
  ...readdirSync(core)
    .filter((file) => /^tesseract-core.*lstm\.wasm(\.js)?$/.test(file))
    .map((file): [string, string] => ["ocr/" + file, join(core, file)]),
]);

function localAssets(): Plugin {
  return {
    name: "impfmatrix-local-assets",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const name = request.url?.split("?")[0].slice(1) ?? "";
        const source = assets.get(name);
        if (!source) return next();
        response.setHeader(
          "Content-Type",
          name.endsWith(".wasm")
            ? "application/wasm"
            : name.endsWith(".js")
              ? "text/javascript"
              : "application/octet-stream",
        );
        response.end(readFileSync(source));
      });
    },
    generateBundle() {
      for (const [fileName, source] of assets) {
        this.emitFile({
          type: "asset",
          fileName,
          source: readFileSync(source),
        });
      }
    },
    writeBundle(output) {
      const notices = join(output.dir ?? "dist", "licenses");
      mkdirSync(notices, { recursive: true });
      copyFileSync("LICENSE", join(notices, "ImpfMatrix-LICENSE.txt"));
      copyFileSync(
        "THIRD_PARTY_NOTICES.md",
        join(notices, "THIRD_PARTY_NOTICES.md"),
      );
      for (const [label, directory] of [
        ["zxing-wasm", zxing],
        ["tesseract.js", tesseract],
        ["tesseract.js-core", core],
        ...["deu", "eng"].map((lang) => [
          lang,
          dirname(
            require.resolve("@tesseract.js-data/" + lang + "/package.json"),
          ),
        ]),
      ]) {
        for (const file of readdirSync(directory).filter((name) =>
          /^(license|notice|copying)([.-]|$)/i.test(name),
        )) {
          copyFileSync(
            join(directory, file),
            join(notices, label + "-" + file),
          );
        }
      }
    },
  };
}

export default defineConfig({
  base: "./",
  build: { target: "safari17", assetsInlineLimit: 0 },
  worker: { format: "es" },
  plugins: [
    localAssets(),
    VitePWA({
      injectRegister: null,
      includeAssets: [
        "icon.svg",
        "icon-192.png",
        "icon-512.png",
        "apple-touch-icon.png",
      ],
      manifest: {
        id: "./",
        name: "ImpfMatrix",
        short_name: "ImpfMatrix",
        description: "DataMatrix-Scanvorlagen für Impfstoffverpackungen",
        lang: "de",
        start_url: "./",
        scope: "./",
        display: "standalone",
        background_color: "#f4f6f3",
        theme_color: "#f4f6f3",
        icons: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png" },
          {
            src: "icon-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any maskable",
          },
        ],
      },
      workbox: {
        cacheId: "impfmatrix",
        globPatterns: ["**/*.{html,js,css,png,svg,wasm,gz,webmanifest,txt}"],
        maximumFileSizeToCacheInBytes: 16 * 1024 * 1024,
        navigateFallback: "index.html",
        clientsClaim: true,
        cleanupOutdatedCaches: true,
      },
    }),
  ],
});
