export type Matrix = { width: number; height: number; data: Uint8ClampedArray };
export type Identity = {
  bytes: Uint8Array;
  bytesECI: Uint8Array;
  symbologyIdentifier: string;
  contentType: string;
  hasECI: boolean;
  sequenceSize: number;
  sequenceIndex: number;
  sequenceId: string;
  readerInit: boolean;
};
export type Barcode = Identity & { matrix: Matrix; text: string };

export const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

export function identityKey(code: Identity): string {
  return JSON.stringify([
    hex(code.bytes),
    hex(code.bytesECI),
    code.symbologyIdentifier,
    code.contentType,
    code.hasECI,
    code.sequenceSize,
    code.sequenceIndex,
    code.sequenceId,
    code.readerInit,
  ]);
}

export function canRender(code: Barcode): boolean {
  const { width, height, data } = code.matrix;
  return (
    code.bytes.length > 0 &&
    /^\]d[0-9A-Z]$/.test(code.symbologyIdentifier) &&
    code.sequenceSize === -1 &&
    !code.readerInit &&
    width >= 8 &&
    height >= 8 &&
    width <= 144 &&
    height <= 144 &&
    width * height === data.length &&
    data.includes(0) &&
    data.includes(255) &&
    data.every((pixel) => pixel === 0 || pixel === 255)
  );
}

export type GS1Fields = {
  gtin?: string;
  lot?: string;
  expiry?: string;
  serial?: string;
  incomplete: boolean;
};

const aiFormat: Record<
  string,
  [
    key: "gtin" | "expiry" | "lot" | "serial" | null,
    length: number,
    variable: boolean,
  ]
> = {
  "01": ["gtin", 14, false],
  "10": ["lot", 20, true],
  "11": [null, 6, false],
  "13": [null, 6, false],
  "15": [null, 6, false],
  "17": ["expiry", 6, false],
  "21": ["serial", 20, true],
};

export function parseGS1(
  code: Pick<Identity, "bytes" | "contentType" | "symbologyIdentifier">,
): GS1Fields | undefined {
  if (code.symbologyIdentifier !== "]d2" && code.contentType !== "GS1") return;
  const data = new TextDecoder("iso-8859-1").decode(code.bytes);
  const fields: GS1Fields = { incomplete: false };
  const separator = "\x1d";
  let offset = 0;

  while (offset < data.length) {
    const format = aiFormat[data.slice(offset, offset + 2)];
    if (!format) {
      fields.incomplete = true;
      break;
    }
    const [key, length, variable] = format;
    offset += 2;
    const separatorIndex = data.indexOf(separator, offset);
    const end = variable
      ? separatorIndex === -1
        ? data.length
        : separatorIndex
      : offset + length;
    const value = data.slice(offset, end);

    if (
      variable
        ? !/^[\x21-\x7e]+$/.test(value) || value.length > length
        : !/^\d+$/.test(value) || value.length !== length
    ) {
      fields.incomplete = true;
      break;
    }
    if (key && fields[key] !== undefined) {
      delete fields[key];
      fields.incomplete = true;
      break;
    }
    if (key) fields[key] = value;
    offset = end + Number(data[end] === separator);
  }
  return fields;
}
