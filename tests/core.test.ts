import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canRender,
  hex,
  identityKey,
  parseGS1,
  type Barcode,
} from "../src/barcode.ts";
import {
  defaultPrint,
  labelLayout,
  mmToDots,
  pngWithDpi,
} from "../src/label.ts";

function barcode(text: string, overrides: Partial<Barcode> = {}): Barcode {
  const bytes = new TextEncoder().encode(text);
  return {
    text,
    bytes,
    bytesECI: bytes,
    symbologyIdentifier: "]d2",
    contentType: "GS1",
    hasECI: false,
    sequenceId: "",
    sequenceIndex: -1,
    sequenceSize: -1,
    readerInit: false,
    matrix: {
      width: 10,
      height: 10,
      data: Uint8ClampedArray.from(
        { length: 100 },
        (_, index) => (index % 2) * 255,
      ),
    },
    ...overrides,
  };
}

test("GS1 display preserves zeros and variable length fields separated by ASCII 29", () => {
  const code = barcode("010001234560001217280100100007\x1d210012");
  assert.deepEqual(parseGS1(code), {
    gtin: "00012345600012",
    expiry: "280100",
    lot: "0007",
    serial: "0012",
    incomplete: false,
  });
  assert.ok(hex(code.bytes).includes("1d"));
});

test("AIs in the contents of a variable field are not taken as boundaries", () => {
  assert.deepEqual(parseGS1(barcode("10AB210012")), {
    lot: "AB210012",
    incomplete: false,
  });
  assert.deepEqual(parseGS1(barcode("210012\x1d10A")), {
    serial: "0012",
    lot: "A",
    incomplete: false,
  });
});

test("Unknown AIs, duplicate or incomplete fields are not guessed", () => {
  assert.deepEqual(parseGS1(barcode("010001234560001299AB210012")), {
    gtin: "00012345600012",
    incomplete: true,
  });
  assert.deepEqual(parseGS1(barcode("1728")), { incomplete: true });
  assert.deepEqual(parseGS1(barcode("10\x1d210012")), { incomplete: true });
  assert.deepEqual(parseGS1(barcode("10A\x1d10B")), { incomplete: true });
  assert.equal(
    parseGS1(
      barcode("210012", { contentType: "Text", symbologyIdentifier: "]d1" }),
    ),
    undefined,
  );
});

test("Deduplication includes exact bytes, symbol metadata, GS1 and serial number", () => {
  const first = barcode("10A\x1d21001");
  assert.equal(
    identityKey(first),
    identityKey(barcode("10A\x1d21001", { text: "display only" })),
  );
  assert.notEqual(identityKey(first), identityKey(barcode("10A\x1d21002")));
  assert.notEqual(identityKey(first), identityKey(barcode("10A21001")));
  assert.notEqual(
    identityKey(first),
    identityKey({ ...first, symbologyIdentifier: "]d1" }),
  );
  assert.notEqual(
    identityKey(first),
    identityKey({ ...first, bytesECI: Uint8Array.of(29, 0, 255) }),
  );
  assert.notEqual(identityKey(first), identityKey({ ...first, hasECI: true }));
  assert.notEqual(
    identityKey(first),
    identityKey({ ...first, sequenceIndex: 1 }),
  );
});

test("Export guard rejects incomplete matrices and nonstandalone symbols", () => {
  const code = barcode("10001");
  assert.ok(canRender(code));
  assert.ok(!canRender({ ...code, sequenceSize: 2 }));
  assert.ok(!canRender({ ...code, readerInit: true }));
  assert.ok(
    !canRender({
      ...code,
      matrix: { ...code.matrix, data: Uint8ClampedArray.of(0, 255) },
    }),
  );
  code.matrix.data[10] = 128;
  assert.ok(!canRender(code));
});

test("Label geometry uses square whole dots, two modules of whitespace and the requested 203 or 300 DPI", () => {
  const code = { width: 32, height: 14 };
  for (const [dpi, width] of [
    [203, 432],
    [300, 638],
  ] as const) {
    const settings = { ...defaultPrint, dpi };
    const layout = labelLayout(code, settings, 2);
    assert.equal(layout.width, width);
    assert.equal(
      layout.x >= layout.module * 2 + mmToDots(settings.side, dpi),
      true,
    );
    assert.equal(
      layout.y,
      layout.module * 2 + mmToDots(settings.vertical, dpi),
    );
    assert.equal(
      layout.module,
      Math.floor((width - mmToDots(settings.side, dpi) * 2) / 36),
    );
    const fixed = labelLayout(code, { ...settings, height: 20 }, 1);
    assert.equal(fixed.height, mmToDots(20, dpi));
    assert.ok(fixed.y + (14 + 2) * fixed.module < fixed.textY);
    assert.throws(
      () =>
        labelLayout(
          { width: 144, height: 144 },
          { ...settings, height: 12 },
          2,
        ),
      RangeError,
    );
  }
});

test("PNG export replaces pHYs metadata without changing other chunks", async () => {
  const sample = Uint8Array.from(
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf90AAAAASUVORK5CYII=",
      "base64",
    ),
  );
  const png = await pngWithDpi(sample.buffer, 203).arrayBuffer();
  const next = await pngWithDpi(png, 300).arrayBuffer();
  for (const [buffer, dpi] of [
    [png, 203],
    [next, 300],
  ] as const) {
    const bytes = new Uint8Array(buffer);
    const view = new DataView(buffer);
    assert.equal(new TextDecoder().decode(bytes.subarray(37, 41)), "pHYs");
    assert.equal(view.getUint32(41), Math.round(dpi / 0.0254));
    assert.equal(view.getUint32(45), view.getUint32(41));
    assert.equal(view.getUint8(49), 1);
    assert.equal(bytes.length, sample.length + 21);
    assert.deepEqual(bytes.subarray(0, 33), sample.subarray(0, 33));
    assert.deepEqual(bytes.subarray(54), sample.subarray(33));
  }
});

test("PNG density tagging rejects a corrupt header", () => {
  assert.throws(() => pngWithDpi(new ArrayBuffer(33), 203));
});
