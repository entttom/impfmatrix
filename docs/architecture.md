# Architektur

## Barcode

ZXing-WASM stellt die dekodierten Bytes, ECI-Bytes, AIM-Symbologiekennung und das abgetastete Modulraster bereit. Der Browser lädt nur das Reader-Modul. Die Writer-API kann DataMatrix aus Text oder Bytes erzeugen und unterstützt GS1. BWIPP/bwip-js bietet einen GS1-Writer mit Application-Indicator-Syntax. Beide Writer würden das Original aus einem Eingabeformat neu codieren. Das ausgelesene Bytefeld allein unterscheidet etwa FNC1 als Feldtrenner und ein wörtliches ASCII 29 nicht in allen Fällen.

Die Anwendung verwendet deshalb das normalisierte Modulraster des Decoders und rendert es punktgenau neu. Dadurch bleiben auch Zeichen und Codewörter erhalten, die beim Übergang über einen String verloren gehen könnten. Aus dem AI-Parser fließen lediglich der separat beschriftete Chargentext und die Anzeige der Felder in die Anwendung ein. Mit bwip-js erzeugte Testcodes prüfen unabhängige Eingangsdaten. Die Verifizierung liest die finalen PNG-Bytes und vergleicht beide Bytefolgen, GS1-Symbologie, ECI-Status und Sequenzmerkmale. Mehrteilige Symbole basierend auf Structured Append sowie Reader-Programming-Symbole bleiben für den Export gesperrt.

Der Worker scannt eine Übersicht und danach überlappende Ausschnitte in nativer Auflösung. Falls erforderlich, folgen Graustufen mit Kontrastanhebung, globale Schwellenwertbildung, adaptive Binarisierung und geschärfte Vergrößerungen. ZXing behandelt invertierte, gedrehte und perspektivisch verzerrte Ausrichtungen bei der Dekodierung. Die Anwendung dedupliziert über die vollständige dekodierte Identität, einschließlich Seriennummern. Die Liste der gefundenen Code-Kandidaten basiert auf den tatsächlich dekodierbaren Symbolen im Bild.

## Layout und Ausgabe

Canvas zeichnet jedes schwarze Modul auf eine ganzzahlige Zahl quadratischer Druckpunkte. Um den Barcode liegen auf allen Seiten zwei zusätzliche weiße Module zuzüglich physischer Druckränder. Eine feste Etikettenhöhe begrenzt die Modulgröße. Die PNG speichert die Auflösung zusätzlich im pHYs-Chunk. Unterhalb des Codes ist Platz für den Impfstoffnamen und optional die Charge. Browserdruck und A4-Übersicht verwenden dieselben verifizierten PNG-Dateien. Der physische Ausdruck hängt auch von Druckertreiber, Papier, Druckkopf und Skalierung ab.

## OCR und Offline-Betrieb

Tesseract.js wird erst bei Anforderung der Texterkennung initialisiert. Worker, WASM-Kerne sowie deutsche und englische Modelle werden beim Build lokal bereitgestellt und vom Service Worker vorab geladen. Ergebnisse bleiben Auswahlvorschläge, bis der Anwender einen Namen übernimmt. Ausschließlich die Druck-, Sprach- und Darstellungseinstellungen werden lokal persistent gespeichert. Der Service Worker speichert statische Programmdateien und OCR-Modelle. Fotos werden ihm nicht als HTTP-Anfrage übergeben.

## Referenzen

- [ZXing-WASM API](https://sec-ant.github.io/zxing-wasm/docs/)
- [GS1 DataMatrix Guideline](https://www.gs1.org/sites/default/files/docs/barcodes/GS1_DataMatrix_Guideline.pdf)
- [BWIPP über bwip-js](https://github.com/metafloor/bwip-js)
- [Tesseract.js, lokale Installation](https://github.com/naptha/tesseract.js/blob/master/docs/local-installation.md)
- [Vite PWA](https://vite-pwa-org.netlify.app/)
