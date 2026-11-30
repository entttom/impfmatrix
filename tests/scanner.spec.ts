import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";
import bwipjs from "@bwip-js/node";

const gtin = "00012345600012";
const fixtureSettings = {
  scale: 6,
  backgroundcolor: "FFFFFF",
  paddingwidth: 2,
  paddingheight: 2,
};
const gs1 = (serial: string, lot = "0007") =>
  bwipjs.toBuffer({
    bcid: "gs1datamatrix",
    text: "(01)" + gtin + "(17)280101(10)" + lot + "(21)" + serial,
    ...fixtureSettings,
  });
const plain = (text: string) =>
  bwipjs.toBuffer({ bcid: "datamatrix", text, ...fixtureSettings });

const readerBinary = await readFile(
  new URL(import.meta.resolve("zxing-wasm/reader/zxing_reader.wasm")),
);
prepareZXingModule({
  overrides: { wasmBinary: new Uint8Array(readerBinary).buffer },
});

type Fixture = {
  png: Buffer;
  x: number;
  y: number;
  size?: number;
  angle?: number;
  invert?: boolean;
  low?: boolean;
  broken?: boolean;
  warp?: boolean;
};
async function buildPhoto(
  page: Page,
  fixtures: Fixture[],
  width = 600,
  height = 390,
  name?: string,
) {
  const png = await page.evaluate(
    async ({ fixtures, width, height, name }) => {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d")!;
      context.fillStyle = "#fff";
      context.fillRect(0, 0, width, height);
      for (const data of fixtures) {
        const image = new Image();
        image.src = "data:image/png;base64," + data.base64;
        await image.decode();
        const w = data.size ?? image.width;
        const h = Math.round((w * image.height) / image.width);
        const symbol = document.createElement("canvas");
        symbol.width = image.width;
        symbol.height = image.height;
        const pixels = symbol.getContext("2d")!;
        pixels.fillStyle = "#fff";
        pixels.fillRect(0, 0, image.width, image.height);
        pixels.drawImage(image, 0, 0);
        if (data.invert || data.low) {
          const raster = pixels.getImageData(0, 0, image.width, image.height);
          for (let i = 0; i < raster.data.length; i += 4) {
            let color = raster.data[i] < 128 ? 0 : 255;
            if (data.invert) color = 255 - color;
            if (data.low) color = color ? 152 : 120;
            raster.data[i] = raster.data[i + 1] = raster.data[i + 2] = color;
          }
          pixels.putImageData(raster, 0, 0);
        }
        context.save();
        context.translate(data.x, data.y);
        if (data.angle) context.rotate(data.angle);
        if (data.warp) context.transform(1, 0.08, 0.12, 1, 0, 0);
        context.imageSmoothingEnabled = false;
        context.fillStyle = data.invert
          ? "#000"
          : data.low
            ? "#989898"
            : "#fff";
        context.fillRect(-w / 2 - 12, -h / 2 - 12, w + 24, h + 24);
        context.drawImage(symbol, -w / 2, -h / 2, w, h);
        if (data.broken)
          context.fillRect(-w / 2, -h / 2, w, Math.ceil(0.85 * h));
        context.restore();
      }
      if (name) {
        context.font = "bold 40px sans-serif";
        context.fillStyle = "#000";
        context.fillText(name, 42, 59);
      }
      return canvas.toDataURL().split(",")[1];
    },
    {
      fixtures: fixtures.map(({ png, ...fixture }) => ({
        ...fixture,
        base64: png.toString("base64"),
      })),
      width,
      height,
      name,
    },
  );
  return Buffer.from(png, "base64");
}

async function upload(page: Page, buffer: Buffer) {
  await page
    .locator("#photo-file")
    .setInputFiles({ name: "synthetisch.png", mimeType: "image/png", buffer });
}

async function checked(page: Page) {
  await expect(
    page
      .locator(
        "#result:not([hidden]), #chooser:not([hidden]), #feedback:not([hidden])",
      )
      .first(),
  ).toBeVisible();
  if (await page.locator("#result").isHidden()) {
    const feedback = await page.locator("#feedback").textContent();
    const candidates = await page.locator("#candidates").textContent();
    throw new Error(
      "Scan produced no single result. " + (feedback || candidates || ""),
    );
  }

  await expect(page.locator("#validation")).toHaveAttribute(
    "data-state",
    "valid",
  );
  await expect(
    page.getByRole("button", { name: "PNG speichern" }),
  ).toBeEnabled();
}

async function openApp(page: Page) {
  await page.goto("/impfmatrix/");
}

async function downloaded(page: Page) {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "PNG speichern" }).click(),
  ]);
  return readFile(await download.path());
}

test("ordinary and GS1 exports preserve exact bytes, metadata and label DPI", async ({
  page,
}) => {
  await openApp(page);
  const fixture = await gs1("0012");
  await upload(
    page,
    await buildPhoto(page, [{ png: fixture, x: 280, y: 180 }]),
  );
  await checked(page);
  await expect(page.getByText("0007", { exact: true })).toBeVisible();
  await expect(page.getByText(gtin, { exact: true })).toBeVisible();
  await expect(page.getByText("280101", { exact: true })).toBeVisible();
  await expect(page.getByText("0012", { exact: true })).toBeVisible();
  await expect(page.locator("#serial-warning")).toBeVisible();
  await page.getByLabel("Impfstoffname").fill("Test-Impfstoff");
  await checked(page);
  const source = (await readBarcodes(fixture, { formats: ["DataMatrix"] }))[0];
  expect(source.symbologyIdentifier).toBe("]d2");
  expect(source.bytes).toContain(29);
  const result = await downloaded(page);
  expect(result.readUInt32BE(16)).toBe(432);
  expect(result.readUInt32BE(41)).toBe(Math.round(203 / 0.0254));
  const copy = (await readBarcodes(result, { formats: ["DataMatrix"] }))[0];
  expect(copy.bytes).toEqual(source.bytes);
  expect(copy.bytesECI).toEqual(source.bytesECI);
  expect(copy.symbologyIdentifier).toBe(source.symbologyIdentifier);
  await page.getByRole("button", { name: "Einstellungen" }).click();
  await page.getByLabel("Auflösung").selectOption("300");
  await page.getByLabel("Etikettenhöhe (mm)").fill("45");
  await page.getByRole("button", { name: "Übernehmen" }).click();
  await checked(page);
  const result300 = await downloaded(page);
  expect(result300.readUInt32BE(16)).toBe(638);
  expect(result300.readUInt32BE(20)).toBe(531);
  expect(result300.readUInt32BE(41)).toBe(Math.round(300 / 0.0254));
  const copy300 = (
    await readBarcodes(result300, { formats: ["DataMatrix"] })
  )[0];
  expect(copy300.bytes).toEqual(source.bytes);
  expect(copy300.symbologyIdentifier).toBe("]d2");
});

for (const [name, alteration, dimensions] of [
  ["inverted", { invert: true }, [600, 390]],
  ["small with a large image", { size: 42 }, [2700, 1900]],
  ["rotated", { angle: Math.PI / 4 }, [600, 390]],
  ["low contrast", { low: true }, [600, 390]],
  ["skewed", { warp: true }, [600, 390]],
] as const) {
  test("scans and verifies an ordinary " + name + " code", async ({ page }) => {
    await openApp(page);
    const [width, height] = dimensions;
    const photo = await buildPhoto(
      page,
      [
        {
          png: await plain("IMPFMATRIX-001"),
          x: width - 170,
          y: height - 115,
          ...alteration,
        },
      ],
      width,
      height,
    );
    await upload(page, photo);
    try {
      await checked(page);
    } catch (error) {
      if ("angle" in alteration)
        console.log("ROTATED_FIXTURE=" + photo.toString("base64"));
      throw error;
    }
    await page.getByText("Code-Rohdaten").click();
    await expect(page.locator("#bytes")).toContainText("IMPFMATRIX-001");
    await expect(page.locator("#bytes")).toContainText("]d1");
  });
}

test("identical copies are deduplicated while serial numbers and lots remain distinct", async ({
  page,
}) => {
  await openApp(page);
  const first = await gs1("0012");
  const second = await gs1("0013");
  const third = await gs1("0014", "0008");
  await upload(
    page,
    await buildPhoto(
      page,
      [
        { png: first, x: 140, y: 140 },
        { png: first, x: 440, y: 140 },
        { png: second, x: 140, y: 420 },
        { png: third, x: 440, y: 420 },
      ],
      600,
      580,
    ),
  );
  await expect(page.locator("#candidates button")).toHaveCount(3);
  for (const serial of ["0012", "0013", "0014"]) {
    await page
      .locator("#candidates")
      .getByRole("button", { name: new RegExp("Seriennummer " + serial) })
      .click();
    await checked(page);
    if (serial !== "0014")
      await page.getByRole("button", { name: "Codes dieses Fotos" }).click();
  }
  await expect(page.locator("#batch li")).toHaveCount(3);
  await expect(
    page.locator("#batch li").filter({ hasText: "Charge 0008" }),
  ).toHaveCount(1);
  await page.getByRole("button", { name: "Sitzung leeren" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Sitzung leeren" })
    .click();
  await expect(page.locator("#batch li")).toHaveCount(0);
});

test("an incomplete or missing code cannot be exported", async ({ page }) => {
  await openApp(page);
  const fixture = await plain("IMPFMATRIX-001");
  await upload(
    page,
    await buildPhoto(page, [{ png: fixture, x: 240, y: 145, broken: true }]),
  );
  await expect(page.locator("#feedback")).toContainText(
    "Kein lesbarer DataMatrix-Code",
  );
  await expect(
    page.getByRole("button", { name: "PNG speichern" }),
  ).toBeHidden();
});

test("reloads, scans, reads local OCR and validates output fully offline", async ({
  page,
  context,
}) => {
  test.slow();
  const external: string[] = [];
  context.on("request", (request) => {
    if (request.url().startsWith("https://")) external.push(request.url());
  });
  await openApp(page);
  await expect(page.locator("#offline")).toHaveText("Offline bereit");
  await page.evaluate(() =>
    navigator.serviceWorker.ready.then(() => undefined),
  );
  await expect
    .poll(() =>
      page.evaluate(() => Boolean(navigator.serviceWorker.controller)),
    )
    .toBe(true);
  const photo = await buildPhoto(
    page,
    [{ png: await gs1("0012"), x: 260, y: 190 }],
    600,
    390,
    "TEST VACCINE",
  );
  await context.setOffline(true);
  await page.reload();
  await upload(page, photo);
  await checked(page);
  await page
    .getByRole("button", { name: "Text auf dem Foto erkennen" })
    .click();
  await expect(page.locator("#ocr-lines")).toContainText(/TEST VACCINE/i, {
    timeout: 70_000,
  });
  await expect(page.getByLabel("Impfstoffname")).toHaveValue("");
  expect(external).toEqual([]);
});

test("language, theme and preferences survive reload without restoring codes", async ({
  page,
}) => {
  await openApp(page);
  await upload(
    page,
    await buildPhoto(page, [
      { png: await plain("IMPFMATRIX-001"), x: 260, y: 190 },
    ]),
  );
  await checked(page);
  await page.getByRole("button", { name: "Einstellungen" }).click();
  await page.getByLabel("Sprache").selectOption("en");
  await page.getByLabel("Darstellung").selectOption("dark");
  await page.getByRole("button", { name: "Übernehmen" }).click();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Scan DataMatrix" }),
  ).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("#batch li")).toHaveCount(0);
});
