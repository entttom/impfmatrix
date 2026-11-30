import "./style.css";
import { registerSW } from "virtual:pwa-register";
import {
  canRender,
  hex,
  identityKey,
  parseGS1,
  type Barcode,
  type GS1Fields,
} from "./barcode.ts";
import { defaultPrint, type PrintSettings } from "./label.ts";
import { translate, type Language, type Message } from "./i18n.ts";
import { renderLabel, type Label } from "./render.ts";
import { Scanner } from "./scanner.ts";

type Theme = "system" | "light" | "dark";
type Settings = { lang: Language; theme: Theme; print: PrintSettings };
type Entry = {
  id: string;
  code: Barcode;
  name: string;
  fields?: GS1Fields;
  cache?: { key: string; label: Label };
};

function element<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

const intake = element("intake");
const scanning = element("scanning");
const progress = element<HTMLProgressElement>("progress");
const chooser = element("chooser");
const result = element("result");
const resultTitle = element("result-title");
const nameInput = element<HTMLInputElement>("vaccine");
const ocrButton = element<HTMLButtonElement>("ocr");
const photoInput = element<HTMLInputElement>("photo-file");
const cameraInput = element<HTMLInputElement>("camera-file");
const shareButton = element<HTMLButtonElement>("share");
const downloadButton = element<HTMLButtonElement>("download");
const printButton = element<HTMLButtonElement>("print");
const printAll = element<HTMLButtonElement>("print-all");
const preferenceDialog = element<HTMLDialogElement>("settings");
const preferenceForm = element<HTMLFormElement>("preferences");
const resetDialog = element<HTMLDialogElement>("reset-dialog");
const paper = element("paper");
const paperImage = element<HTMLImageElement>("label-image");
const validation = element("validation");
const batch = element<HTMLUListElement>("batch");
const scanner = new Scanner();
const entries = new Map<string, Entry>();
const preferenceKey = "impfmatrix.preferences.v1";

let settings = loadSettings();
let active: Entry | undefined;
let candidates: Barcode[] = [];
let latestPhoto: File | undefined;
let photoIds = new Set<string>();
let ocrResults: string[] = [];
let ocrBusy = false;
let scanVersion = 0;
let labelVersion = 0;
let renderTimer: number | undefined;
let previewUrl: string | undefined;
let currentLabel: Label | undefined;
let feedback: Message | undefined;
let validationMessage: Message = "validating";
let offlineStatus: Message | undefined;
let lastPrintUrls: string[] = [];
let printRevision = 0;
let batchPrinting = false;
let mode: "intake" | "scanning" | "chooser" | "result" = "intake";

const t = (key: Message) => translate(settings.lang, key);

function loadSettings(): Settings {
  const defaultLanguage = navigator.language.toLowerCase().startsWith("de")
    ? "de"
    : "en";
  const defaults: Settings = {
    lang: defaultLanguage,
    theme: "system",
    print: { ...defaultPrint },
  };
  try {
    const saved = JSON.parse(localStorage.getItem(preferenceKey) ?? "null");
    if (!saved || typeof saved !== "object") return defaults;
    const p = saved.print;
    const bounded = (
      value: unknown,
      min: number,
      max: number,
    ): value is number =>
      typeof value === "number" &&
      Number.isFinite(value) &&
      value >= min &&
      value <= max;
    if (
      p &&
      bounded(p.width, 18, 110) &&
      bounded(p.side, 0, 25) &&
      bounded(p.vertical, 0, 25) &&
      p.side * 2 < p.width &&
      (p.height === null || bounded(p.height, 12, 180)) &&
      (p.height === null || p.vertical * 2 < p.height) &&
      (p.dpi === 203 || p.dpi === 300) &&
      typeof p.lot === "boolean"
    ) {
      defaults.print = {
        width: p.width,
        dpi: p.dpi,
        side: p.side,
        vertical: p.vertical,
        height: p.height,
        lot: p.lot,
      };
    }
    if (saved.lang === "de" || saved.lang === "en") defaults.lang = saved.lang;
    if (
      saved.theme === "light" ||
      saved.theme === "dark" ||
      saved.theme === "system"
    )
      defaults.theme = saved.theme;
  } catch {
    // Storage can be unavailable in some browser privacy modes.
  }
  return defaults;
}

function announce(message?: Message) {
  feedback = message;
  const note = element("feedback");
  note.textContent = message ? t(message) : "";
  note.hidden = !message;
}

function updateLanguageAndTheme() {
  document.documentElement.lang = settings.lang;
  document.documentElement.dataset.theme = settings.theme;
  document.querySelectorAll<HTMLElement>("[data-i18n]").forEach((node) => {
    node.textContent = t(node.dataset.i18n as Message);
  });
  for (const [attribute, data] of [
    ["aria-label", "i18n-label"],
    ["alt", "i18n-alt"],
    ["placeholder", "i18n-placeholder"],
  ]) {
    document
      .querySelectorAll<HTMLElement>("[data-" + data + "]")
      .forEach((node) => {
        node.setAttribute(
          attribute,
          t(node.getAttribute("data-" + data) as Message),
        );
      });
  }
  updateThemeColor();
  setOfflineStatus(offlineStatus);
  updateOcr();
  announce(feedback);
  updateValidation(validationMessage);
  if (active) updateDetails(active);
  if (mode === "chooser") renderCandidates();
  renderSession();
}

function updateThemeColor() {
  const dark =
    settings.theme === "dark" ||
    (settings.theme === "system" &&
      matchMedia("(prefers-color-scheme: dark)").matches);
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", dark ? "#111b18" : "#f4f6f3");
}

function setOfflineStatus(value?: Message) {
  offlineStatus = value;
  const offline = element("offline");
  offline.hidden = !value;
  offline.textContent = value ? t(value) : "";
}

function show(panel: typeof mode) {
  mode = panel;
  intake.hidden = mode !== "intake";
  scanning.hidden = mode !== "scanning";
  chooser.hidden = mode !== "chooser";
  result.hidden = mode !== "result";
}

function clearPreview() {
  releasePrint();
  clearTimeout(renderTimer);
  labelVersion++;
  paperImage.removeAttribute("src");
  paper.hidden = true;
  element("label-size").textContent = "";
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = undefined;
  currentLabel = undefined;
  updateValidation("validating");
}

function updateValidation(status: Message) {
  validationMessage = status;
  validation.textContent = t(status);
  validation.dataset.state =
    status === "unverified"
      ? "invalid"
      : status === "verified"
        ? "valid"
        : "pending";
  shareButton.disabled =
    downloadButton.disabled =
    printButton.disabled =
      !currentLabel;
}

function intakeView() {
  scanVersion++;
  active = undefined;
  latestPhoto = undefined;
  photoIds = new Set();
  candidates = [];
  ocrResults = [];
  ocrBusy = false;
  clearPreview();
  announce();
  show("intake");
  renderSession();
}

function updateDetails(entry: Entry) {
  const fields = element("fields");
  fields.replaceChildren();
  for (const key of ["gtin", "lot", "expiry", "serial"] as const) {
    const text = entry.fields?.[key];
    if (!text) continue;
    const label = document.createElement("dt");
    const value = document.createElement("dd");
    label.textContent = t(key);
    // Preserve the raw YYMMDD value, including leading zeros and day 00.
    value.textContent = text;
    fields.append(label, value);
  }

  const warning = element("serial-warning");
  warning.hidden = Boolean(
    entry.fields && !entry.fields.serial && !entry.fields.incomplete,
  );
  warning.textContent = t(
    entry.fields?.serial
      ? "serialWarning"
      : entry.fields?.incomplete
        ? "incompleteWarning"
        : "plainWarning",
  );
  const code = entry.code;
  const raw = [
    code.symbologyIdentifier + " · " + code.contentType,
    code.text,
    t("rawBytes") + " · " + hex(code.bytes),
    t("rawECI") + " · " + hex(code.bytesECI),
  ];
  if (entry.fields?.incomplete) raw.push(t("unknownFields"));
  element("bytes").textContent = raw.join("\n");
}

function labelFor(entry: Entry, printSettings: PrintSettings): Promise<Label> {
  const key = JSON.stringify([entry.name, printSettings]);
  if (entry.cache?.key === key) return Promise.resolve(entry.cache.label);
  return renderLabel(
    entry.code,
    { name: entry.name, lot: entry.fields?.lot },
    printSettings,
    scanner,
  ).then((label) => {
    if (key === JSON.stringify([entry.name, settings.print]))
      entry.cache = { key, label };
    return label;
  });
}

function scheduleLabel(delay = 0) {
  clearPreview();
  if (!active) return;
  const entry = active;
  const revision = labelVersion;
  renderTimer = window.setTimeout(async () => {
    try {
      const label = await labelFor(entry, settings.print);
      if (labelVersion !== revision) return;
      previewUrl = URL.createObjectURL(label.png);
      paperImage.src = previewUrl;
      paper.hidden = false;
      element("label-size").textContent =
        label.width +
        " × " +
        label.height +
        " px · " +
        settings.print.dpi +
        " dpi";
      currentLabel = label;
      updateValidation("verified");
    } catch (error) {
      if (labelVersion !== revision) return;
      updateValidation("unverified");
      announce(error instanceof RangeError ? "labelError" : "unsafe");
    }
  }, delay);
}

function openEntry(entry: Entry) {
  active = entry;
  announce();
  show("result");
  nameInput.value = entry.name;
  result.querySelector("details")?.removeAttribute("open");
  element("choose-code").hidden = candidates.length < 2;
  updateDetails(entry);
  updateOcr();
  renderSession();
  scheduleLabel();
  resultTitle.focus();
}

function addCode(code: Barcode) {
  const id = identityKey(code);
  const entry = entries.get(id) ?? {
    id,
    code,
    name: "",
    fields: parseGS1(code),
  };
  if (!canRender(entry.code) && canRender(code)) entry.code = code;
  entries.set(id, entry);
  openEntry(entry);
}

function detailLine(fields?: GS1Fields): string {
  return (["gtin", "lot", "serial"] as const)
    .flatMap((key) => {
      const value = fields?.[key];
      return value ? [t(key) + " " + value] : [];
    })
    .join(" · ");
}

function icon(name: string): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const use = document.createElementNS(svg.namespaceURI, "use");
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  use.setAttribute("href", "#i-" + name);
  svg.append(use);
  return svg;
}

function choice(text: string, action: () => void) {
  const button = document.createElement("button");
  button.className = "button secondary";
  button.type = "button";
  button.textContent = text;
  button.append(icon("arrow"));
  button.addEventListener("click", action);
  return button;
}

function renderCandidates() {
  element("candidates").replaceChildren(
    ...candidates.map((code, index) => {
      const description = detailLine(parseGS1(code)) || code.text.slice(0, 90);
      return choice(
        t("candidate") + " " + (index + 1) + " · " + description,
        () => addCode(code),
      );
    }),
  );
}

async function acquire(file: File) {
  intakeView();
  const version = scanVersion;
  if (file.size > 40 * 1024 * 1024) {
    announce("tooLarge");
    return;
  }
  latestPhoto = file;
  progress.value = 0;
  show("scanning");
  try {
    const codes = await scanner.scan(file, (value) => {
      if (version === scanVersion) progress.value = value;
    });
    if (version !== scanVersion) return;
    if (!codes.length) {
      intakeView();
      announce("noCode");
      return;
    }
    photoIds = new Set(codes.map(identityKey));
    if (codes.length === 1) {
      addCode(codes[0]);
    } else {
      candidates = codes;
      renderCandidates();
      show("chooser");
      element("chooser-title").focus();
    }
  } catch (error) {
    if (version !== scanVersion) return;
    intakeView();
    const message = error instanceof Error ? error.message : "";
    announce(
      message === "size"
        ? "tooLarge"
        : message === "engine"
          ? "scanError"
          : "badImage",
    );
  }
}

function updateOcr() {
  const available = active && latestPhoto && photoIds.has(active.id);
  ocrButton.hidden = !available;
  ocrButton.disabled = ocrBusy;
  ocrButton.textContent = t(ocrBusy ? "ocrBusy" : "ocr");
  element("ocr-options").hidden = !available || ocrResults.length === 0;
  element("ocr-lines").replaceChildren(
    ...ocrResults.map((line) =>
      choice(line, () => {
        nameInput.value = line;
        nameInput.dispatchEvent(new Event("input"));
        ocrResults = [];
        updateOcr();
        nameInput.focus();
      }),
    ),
  );
}

function renderSession() {
  element("session").hidden = entries.size === 0;
  printAll.disabled = batchPrinting;
  batch.replaceChildren(
    ...[...entries.values()].map((entry) => {
      const item = document.createElement("li");
      const open = document.createElement("button");
      open.type = "button";
      open.className = "text-button entry";
      open.textContent = entry.name.trim() || t("unnamed");
      if (entry === active) open.setAttribute("aria-current", "true");
      const description =
        detailLine(entry.fields) || entry.code.text.slice(0, 64);
      if (description) {
        const small = document.createElement("small");
        small.textContent = description;
        open.append(small);
      }
      open.addEventListener("click", () => openEntry(entry));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "icon-button";
      remove.setAttribute(
        "aria-label",
        t("remove") + " · " + (entry.name.trim() || t("unnamed")),
      );
      remove.append(icon("x"));
      remove.addEventListener("click", () => {
        entries.delete(entry.id);
        if (entry === active) intakeView();
        renderSession();
        (batch.querySelector("button") ?? element("choose-photo")).focus();
      });
      item.append(open, remove);
      return item;
    }),
  );
}

function fileName(entry: Entry) {
  const text = [entry.name.trim() || "ImpfMatrix", entry.fields?.lot]
    .filter(Boolean)
    .join("-");
  return text.replace(/[^\p{L}\p{N}_.-]+/gu, "-").slice(0, 90) + ".png";
}

function download(label: Label, entry: Entry) {
  const url = URL.createObjectURL(label.png);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName(entry);
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function releasePrint() {
  printRevision++;
  for (const url of lastPrintUrls) URL.revokeObjectURL(url);
  lastPrintUrls = [];
  const print = element("print-content");
  print.replaceChildren();
  delete print.dataset.mode;
  element("print-page-size").textContent = "";
}

function printImage(label: Label, width: number) {
  const img = new Image();
  const url = URL.createObjectURL(label.png);
  lastPrintUrls.push(url);
  img.src = url;
  img.alt = t("labelAlt");
  img.style.width = width + "mm";
  return img;
}

function setPrintPage(size: string, margin: string) {
  element("print-page-size").textContent =
    "@page { size: " + size + "; margin: " + margin + " }";
}

function bindAcquisition() {
  element("take-photo").addEventListener("click", () => cameraInput.click());
  element("choose-photo").addEventListener("click", () => photoInput.click());
  element("retry").addEventListener("click", () => cameraInput.click());
  element("choose-code").addEventListener("click", () => {
    announce();
    releasePrint();
    renderCandidates();
    show("chooser");
    element("chooser-title").focus();
  });
  element("next").addEventListener("click", () => {
    intakeView();
    cameraInput.click();
  });
  for (const input of [cameraInput, photoInput]) {
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      input.value = "";
      if (file) void acquire(file);
    });
  }
  intake.addEventListener("dragover", (event) => {
    if (!event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    intake.dataset.drag = "true";
  });
  intake.addEventListener("dragleave", (event) => {
    if (!intake.contains(event.relatedTarget as Node | null))
      delete intake.dataset.drag;
  });
  intake.addEventListener("drop", (event) => {
    event.preventDefault();
    delete intake.dataset.drag;
    const file = event.dataTransfer?.files[0];
    if (file) void acquire(file);
  });
}

function bindResult() {
  nameInput.addEventListener("input", () => {
    if (!active) return;
    active.name = nameInput.value;
    active.cache = undefined;
    renderSession();
    announce();
    scheduleLabel(200);
  });
  ocrButton.addEventListener("click", async () => {
    const file = latestPhoto;
    if (!file) return;
    const version = scanVersion;
    ocrBusy = true;
    ocrResults = [];
    announce();
    updateOcr();
    try {
      const { readNames } = await import("./ocr.ts");
      const lines = await readNames(file);
      if (version !== scanVersion) return;
      ocrResults = lines;
      if (!lines.length) announce("ocrEmpty");
    } catch {
      if (version === scanVersion) announce("ocrError");
    } finally {
      if (version === scanVersion) {
        ocrBusy = false;
        updateOcr();
      }
    }
  });
  downloadButton.addEventListener("click", () => {
    if (currentLabel && active) download(currentLabel, active);
  });
  shareButton.addEventListener("click", async () => {
    if (!currentLabel || !active) return;
    const label = currentLabel;
    const entry = active;
    const file = new File([label.png], fileName(entry), { type: "image/png" });
    try {
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file] });
        return;
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
    }
    download(label, entry);
    announce("shareFallback");
  });
  window.addEventListener("afterprint", releasePrint);
  printButton.addEventListener("click", async () => {
    if (!currentLabel) return;
    const label = currentLabel;
    const { width, dpi } = settings.print;
    releasePrint();
    const print = element("print-content");
    const revision = printRevision;
    const image = printImage(label, width);
    print.append(image);
    try {
      await image.decode();
      if (revision !== printRevision) return;
      print.dataset.mode = "label";
      setPrintPage(
        width + "mm " + ((label.height * 25.4) / dpi).toFixed(3) + "mm",
        "0",
      );
      window.print();
    } catch {
      if (revision !== printRevision) return;
      releasePrint();
      announce("printError");
    }
  });
}

function bindSession() {
  element("reset").addEventListener("click", () => {
    resetDialog.returnValue = "";
    resetDialog.showModal();
  });
  resetDialog.addEventListener("close", () => {
    if (resetDialog.returnValue !== "reset") return;
    entries.clear();
    releasePrint();
    intakeView();
    element("choose-photo").focus();
  });
  printAll.addEventListener("click", async () => {
    batchPrinting = true;
    printAll.disabled = true;
    announce();
    const snapshot = [...entries.values()].map((entry) => ({ ...entry }));
    const printSettings = settings.print;
    try {
      const labels: Label[] = [];
      for (const entry of snapshot)
        labels.push(await labelFor(entry, printSettings));
      if (
        snapshot.some((entry) => entries.get(entry.id)?.name !== entry.name) ||
        printSettings !== settings.print
      )
        return;
      releasePrint();
      const revision = printRevision;
      const print = element("print-content");
      const heading = document.createElement("h1");
      heading.textContent = t("a4Title");
      const list = document.createElement("div");
      list.className = "print-list";
      const images = labels.map((label) => {
        const img = printImage(label, Math.min(printSettings.width, 85));
        const figure = document.createElement("figure");
        figure.append(img);
        list.append(figure);
        return img;
      });
      print.append(heading, list);
      await Promise.all(images.map((img) => img.decode()));
      if (revision !== printRevision) return;
      print.dataset.mode = "a4";
      setPrintPage("A4 portrait", "12mm");
      window.print();
    } catch {
      releasePrint();
      announce("printError");
    } finally {
      batchPrinting = false;
      printAll.disabled = false;
    }
  });
}

function settingInput(name: string) {
  return preferenceForm.elements.namedItem(name) as
    HTMLInputElement | HTMLSelectElement;
}

function bindSettings() {
  element("open-settings").addEventListener("click", () => {
    settingInput("lang").value = settings.lang;
    settingInput("theme").value = settings.theme;
    for (const key of ["width", "dpi", "side", "vertical", "height"] as const) {
      settingInput(key).value = settings.print[key]?.toString() ?? "";
    }
    (settingInput("lot") as HTMLInputElement).checked = settings.print.lot;
    preferenceDialog.showModal();
  });
  element("close-settings").addEventListener("click", () =>
    preferenceDialog.close(),
  );
  preferenceForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const width = Number(settingInput("width").value);
    const side = Number(settingInput("side").value);
    const height = settingInput("height").value
      ? Number(settingInput("height").value)
      : null;
    const vertical = Number(settingInput("vertical").value);
    if (side * 2 >= width || (height !== null && vertical * 2 >= height)) {
      const field = settingInput(side * 2 >= width ? "side" : "vertical");
      field.setCustomValidity(t("labelError"));
      field.reportValidity();
      field.setCustomValidity("");
      return;
    }
    const updatedPrint: PrintSettings = {
      width,
      side,
      height,
      vertical,
      dpi: settingInput("dpi").value === "300" ? 300 : 203,
      lot: (settingInput("lot") as HTMLInputElement).checked,
    };
    const changed =
      JSON.stringify(updatedPrint) !== JSON.stringify(settings.print);
    settings = {
      lang: settingInput("lang").value === "en" ? "en" : "de",
      theme: settingInput("theme").value as Theme,
      print: changed ? updatedPrint : settings.print,
    };
    try {
      localStorage.setItem(preferenceKey, JSON.stringify(settings));
    } catch {
      // Continue with in-memory settings when storage is disabled.
    }
    preferenceDialog.close();
    if (changed && active) {
      announce();
      scheduleLabel();
    }
    updateLanguageAndTheme();
  });
  matchMedia("(prefers-color-scheme: dark)").addEventListener(
    "change",
    updateThemeColor,
  );
}

updateLanguageAndTheme();
bindAcquisition();
bindResult();
bindSession();
bindSettings();

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  registerSW({
    immediate: true,
    onOfflineReady: () => setOfflineStatus("offline"),
    onRegisterError: () => setOfflineStatus("offlineError"),
  });
  void navigator.serviceWorker.ready.then(() => setOfflineStatus("offline"));
}
