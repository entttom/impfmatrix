# ImpfMatrix

ImpfMatrix erstellt vergrößerte DataMatrix-Scanvorlagen aus Fotos von Impfstoffverpackungen. Die TypeScript-Anwendung läuft statisch im Browser. Fotos und Codes bleiben auf dem Gerät und werden bis zum Neuladen im Arbeitsspeicher gehalten. Nur Druckeinstellungen, Sprache und Darstellung werden gespeichert.

## Foto, Etikett und Ausdruck

1. **Foto aufnehmen** oder **Foto auswählen**. Auf dem Desktop lässt sich ein Bild auf die Startfläche ziehen.
2. Bei mehreren unterschiedlichen Codes den gewünschten Code auswählen. Über **Codes dieses Fotos** lassen sich weitere Codes aus demselben Foto übernehmen.
3. Den Impfstoffnamen laut Packung eintragen. **Text auf dem Foto erkennen** liefert optional lokale Vorschläge. Die Beschriftung ändert die Barcode-Daten nicht.
4. Sobald **Inhalt erfolgreich geprüft** erscheint, **Bild teilen**, **PNG speichern** oder **Drucken** wählen. Beim [TYPONOS PM290](https://www.typonos.com/products/typonos-pm290-mini-sticker-printer-portable-bluetooth-sticker-maker-machine-with-3-rolls-paper-green) die PNG-Datei als Bild in [Labelnize (App Store)](https://apps.apple.com/at/app/labelnize/id6450258039) importieren. **A4-Übersicht** druckt die Erfassungsliste.
5. Bei vorhandener Seriennummer die Vorlage vor Verwendung für eine andere Packung oder Impfdosis mit deren Originalcode abgleichen.

Die Druckvoreinstellung verwendet 54 mm Papierbreite, 203 dpi und 3 mm Rand je Seite. Diese Werte sind ein Ausgangspunkt für den ersten Testdruck. Die exakte nutzbare Druckbreite und Auflösung des vorhandenen Druckers sind vor Ort zu prüfen. Für vorgeschnittene Etiketten eine feste Höhe eintragen. Bei Endlosrollen kann die Höhe automatisch berechnet werden. In der Drucker-App Skalierung, Zuschnitt und Bildoptimierungen prüfen, damit die weiße Ruhezone vollständig bleibt.

## Entwicklung

Benötigt werden Node.js 24 LTS und npm. Die Erstinstallation der Pakete benötigt Netzzugriff.

```sh
npm install
npm run dev
npm test
npm run lint
npm run format:check
npm run build
npx playwright install chromium webkit
npm run test:e2e
```

`npm run preview` startet den Produktionsbuild lokal. Der Service Worker ist im Produktionsbuild aktiv. Am iPhone die Seite in Safari öffnen, auf **Offline bereit** warten und bei Bedarf **Zum Home-Bildschirm** wählen. Nach Bereinigung des Browserspeichers müssen die App-Dateien erneut geladen werden.

## GitHub Pages

Den Projektordner mit dem gewünschten Repository verbinden. Unter **Settings → Pages → Build and deployment** als Quelle **GitHub Actions** auswählen und auf `main` pushen oder den Workflow manuell starten. Tests laufen auch für Pull Requests. Ein erfolgreicher Build auf `main` wird automatisch veröffentlicht. Durch relative URLs funktioniert derselbe Build im Repository-Unterverzeichnis und unter einer eigenen Domain. Eine eigene Domain wird in den Pages-Einstellungen eingerichtet.

## Validierung

ImpfMatrix ist eine Druckhilfe ohne zertifizierte e-Impfpass-Schnittstelle. Die Softwareprüfung liest die erzeugte PNG mit derselben Decoderbibliothek zurück und vergleicht ihre vollständigen Nutzdaten und Symbologie-Metadaten. Für die praktische Freigabe sind Vergleichsscans von Originalpackung und Ausdruck mit dem eingesetzten iPhone, Drucker und der verwendeten e-Impfpass-Anwendung erforderlich.

- [Architektur und Bibliothekswahl](docs/architecture.md)
- [Manuelle Gerätetests](docs/device-tests.md)
- [Drittanbieter-Lizenzen](THIRD_PARTY_NOTICES.md)
