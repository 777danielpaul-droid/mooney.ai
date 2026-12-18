# Mooney AI Studios – technischer Status

> **Stand:** 16.12.2026  
> **Grundlage:** statische Codeprüfung des bereitgestellten ZIP-Exports `mooney.ai-main`.  
> **Wichtig:** Dieser Bericht beschreibt, was im Quellcode erkennbar implementiert ist. Er ist kein Nachweis, dass externe APIs mit echten Zugangsdaten erfolgreich laufen. Live-Provider-Tests und ein vollständiger Browser-Test wurden nicht durchgeführt.

## Status-Legende

- **Implementiert (Code):** Im Repository ist eine konkrete Implementierung vorhanden.
- **Teilweise:** Grundgerüst oder Teilfunktion vorhanden; wichtige Fähigkeiten fehlen oder sind nicht nachgewiesen.
- **Nicht vorhanden:** In den geprüften Dateien keine Implementierung gefunden.
- **Nicht getestet:** Der Code kann vorhanden sein, aber sein Laufzeitverhalten wurde nicht verifiziert.

## 1. Editor-Grundlage

| Bereich | Status | Nachweis / Hinweis |
|---|---|---|
| Mehrspur-Timeline und Clip-Operationen | Implementiert (Code) | `apps/web/src/features/timeline/`, `packages/timeline-engine/` |
| Medienimport und lokale Speicherung | Implementiert (Code) | `features/media/`, `packages/media-engine/`; README beschreibt IndexedDB und lokale Projekte |
| Echtzeitvorschau | Implementiert (Code) | `features/preview/`, PixiJS-Renderer |
| Wiedergabe / Audio-Engine | Implementiert (Code) | `features/playback/`, `packages/playback-engine/` |
| Projekt speichern/laden | Implementiert (Code) | `features/project/`, `packages/project-io/` |
| Export mit Audio | Implementiert (Code) | `features/export/`, `packages/export-engine/`; Laufzeittest ausstehend |
| Animation, Masken, Farbe, Effekte, Captions | Implementiert (Code) | Jeweilige `features/`-Ordner und Engines; Funktionsumfang ist nicht vollständig durch UI-Tests verifiziert |

**Empfehlung:** Diese Kern-Engine zunächst nicht neu schreiben. Erst mit echten Projekten Import → Schnitt → Wiedergabe → Export als durchgängigen Ablauf testen.

## 2. KI-Musik

**Status: Teilweise – Provider-Grundgerüst vorhanden, echte Musikqualität und API-Kompatibilität nicht verifiziert.**

Vorhanden:
- `features/music/MusicPanel.tsx`, `musicProviders.ts`, `musicSettings.ts`, `musicStore.ts`.
- Ein generischer HTTP-Provider mit `generic`- und `huggingface`-Format.
- Verarbeitung direkter Audioantworten, Base64-/URL-Ergebnisse und asynchroner Jobs mit Polling.
- Import des Ergebnisses in die lokale Medienbibliothek und Platzierung an der Timeline-Position über die gemeinsame Generierungsverwaltung.
- Lokaler Python-Server unter `tools/music-server/server.py` mit `--stub`-Testmodus und MusicGen-Pfad.

Grenzen / konkrete Prüfpunkte:
- Es gibt **keine dedizierten Adapter** für Suno, ElevenLabs Music oder ACE Studio. Ein generischer Endpunkt allein garantiert keine Kompatibilität mit deren jeweiligen APIs.
- Im UI sind Song, Beat, SFX und Lyrics vorgesehen. Der Server übergibt den Prompt jedoch an MusicGen; Lyrics werden nicht über eine separate Gesangs-/Lyrics-Synthese-API verarbeitet. Verlässlicher Gesang ist damit nicht belegt.
- **Konkreter möglicher Modell-ID-Fehler:** `musicSettings.ts` setzt `musicgen-small` als Standard. `musicProviders.ts` sendet diesen Wert im JSON-Feld `model`; `server.py` verwendet ihn direkt für `from_pretrained(model_id)`. Der Server-Standard wäre dagegen `facebook/musicgen-small`. Wird der UI-Standard gesendet, kann der Modellabruf deshalb mit einer ungültigen Modell-ID scheitern. Entweder UI-Standard auf `facebook/musicgen-small` setzen oder den Alias serverseitig auflösen.
- Der Stub-Modus erzeugt ausdrücklich nur einen synthetischen Testton. Ein erfolgreicher Stub-Test belegt nur Transport/Import/Timeline-Pipeline, nicht die Qualität oder Funktion von MusicGen.
- Der Music-Server bindet standardmäßig an `127.0.0.1`; das ist für lokale Nutzung gedacht, nicht als öffentlich erreichbarer Produktionsdienst.

**Nächster Test:** Erst `--stub` starten und den kompletten Ablauf bis zur Timeline prüfen. Danach den echten MusicGen-Aufruf mit einer gültigen Modell-ID separat testen.

## 3. KI-Video

**Status: Implementiert (Code) – mehrere konkrete Provider-Adapter vorhanden; Live-Kompatibilität nicht getestet.**

In `features/video/videoProviders.ts` sind vier Provider-Zweige registriert:
- Agnes
- Pollinations
- OpenCode
- Custom Endpoint

Vorhandene Abläufe umfassen je nach Provider Request-Erstellung, asynchrones Polling, Fortschrittsmeldungen, Fehlerbehandlung und Rückgabe eines Video-Blobs. Referenzmedien können bei bestimmten Modi zu Pollinations Media hochgeladen werden.

Wichtige Einschränkungen:
- Referenzbilder/-videos werden bei entsprechenden Abläufen an einen externen Upload-Dienst übertragen. Das ist nicht rein lokal; Nutzer müssen dies bewusst auslösen und über die Datenübertragung informiert werden.
- Custom nutzt den gemeinsamen `generateSimple`-Pfad und erwartet damit ein kompatibles Request-/Job-Protokoll. Ein beliebiger Videoanbieter wird dadurch nicht automatisch kompatibel.
- Modellnamen und API-Verträge können sich beim Anbieter ändern. Die fest hinterlegten Modelllisten und Request-Felder müssen gegen die aktuelle Dokumentation geprüft werden.
- Kein echter API-Aufruf wurde mit Nutzer-Keys ausgeführt; erfolgreiche Generierung ist daher nicht bestätigt.

**Nächster Test:** Je Provider einen Minimaltest mit kurzem Prompt, anschließend Bildreferenz und Import in die Timeline prüfen. Kosten und Uploads vorher kontrollieren.

## 4. KI-Assistent

**Status: Teilweise – Chat-Provider und Editor-Tools sind vorhanden; keine vollständige Produktionssteuerung.**

Vorhanden:
- Provider-Implementierungen/Settings in `features/editor/assistantProviders.ts` und `assistantPuter.ts`.
- Tool-Spezifikationen und Ausführung in `assistantTools.ts`.
- Projektzustand kann dem Assistenten als Kontext bereitgestellt werden.
- Werkzeuge für Projektstatus, Wiedergabe/Playhead, Clips splitten/duplizieren/verschieben/auswählen/löschen, Clips stummschalten, Audio abtrennen, Exportbereich, Seitenverhältnis, Tracks, Snapping, Timeline-Zoom, Undo/Redo und Projektname.

Noch nicht als Assistenten-Tools implementiert:
- Musikgenerierung aus dem Chat heraus.
- Videogenerierung aus dem Chat heraus.
- Audio tatsächlich anhören und musikalisch analysieren.
- Videoinhalt visuell verstehen.
- Export ausführen sowie Medien importieren.
- Effekte, Farbe, Masken, Keyframes und Captions direkt bearbeiten.

`assistantKnowledge.ts` sagt ausdrücklich, dass der Assistent Medien nicht sehen oder hören kann und listet die nicht unterstützten Aktionen auf.

**Nächster Schritt:** Erst die vorhandenen Editor-Tools zuverlässig testen. Danach gezielt Generator-Aktionen ergänzen, statt einen zweiten Assistenten oder eine zweite Tool-Schicht zu bauen.

## 5. Audioanalyse und Audiobearbeitung

| Funktion | Status | Was sie tatsächlich macht |
|---|---|---|
| Whisper-Transkription | Implementiert (Code) | Sprache transkribieren; keine allgemeine Musikanalyse |
| Stem Separation / HT-Demucs | Implementiert (Code) | Worker + ONNX-Pipeline für Vocal-/Instrumental-Stems; Laufzeit/Modell-Download nicht getestet |
| Vocal Removal | Implementiert (Code) | Center-Vocal-Cancellation/Phasenauslöschung; kein KI-Voice-Removal |
| Stimm-/Sängererkennung | Nicht vorhanden (im geprüften Umfang) | Keine erkennbare Sprecher-/Sängeridentifikation |
| Voice Cloning | Nicht vorhanden (im geprüften Umfang) | Kein eigener Clone-Workflow gefunden |
| Voice Conversion | Nicht vorhanden (im geprüften Umfang) | Kein eigener Conversion-Workflow gefunden |
| Musikalische Beschreibung/Analyse | Nicht vorhanden (im geprüften Umfang) | Keine erkennbare Analyse von Harmonie, Instrumenten, Gesangsstil oder Songstruktur |

**Überschneidung:** `vocalRemoval.ts` und `stems/` bearbeiten beide die Trennung von Gesang und Musik, verwenden aber unterschiedliche Verfahren. Das ist keine identische Doppelimplementierung. Die Oberfläche könnte sie später unter einem gemeinsamen Bereich „Vocal & Stem Tools“ bündeln und die Verfahren klar unterscheiden.

## 6. API-Schlüssel und Einstellungen

**Status: Teilweise zentralisiert; lokale Speicherung im Browser.**

- `features/settings/apiKeysStore.ts` enthält einen zentralen Schlüssel-/Provider-Store und migriert vorhandene Werte aus älteren Feature-Stores.
- Die einzelnen Bereiche besitzen weiterhin eigene Settings-Dateien und `localStorage`-Schlüssel (`assistant-settings`, `video-settings`, `music-settings`).
- `assistantProviders.ts`, `videoSettings.ts` und `musicSettings.ts` speichern Konfigurationen im Browser-`localStorage`.
- Die Schlüssel werden im Browser gehalten und von dort an Provider gesendet. Das ist für eine persönliche lokale Anwendung möglich, aber keine sichere Geheimnisverwaltung für eine öffentliche Multiuser-SaaS-Anwendung.

**Aufräumkandidat:** Eine eindeutige Quelle für Provider-Zuordnung und API-Schlüssel festlegen. Alte Speicherorte nur noch für Migration lesen und anschließend nicht mehr parallel beschreiben. Für öffentliche Nutzung Schlüssel serverseitig verwalten und Provider-Aufrufe über das Backend führen.

## 7. Gemeinsame Generierungs-Pipeline

**Status: Implementiert (Code).**

`features/generate/` stellt gemeinsame Verträge, Jobverwaltung, Queue/Concurrency, Abbruch, Fortschritt und Ergebnisimport bereit. Musik und Video verwenden diese Infrastruktur. Das ist eine sinnvolle gemeinsame Basis und sollte nicht pro Generator neu gebaut werden.

## 8. Was wurde tatsächlich geprüft?

- ZIP-Dateistruktur und die oben genannten Quellcodedateien statisch gelesen.
- Python-Syntaxprüfung für `tools/music-server/server.py`: erfolgreich (`py_compile`).
- Keine externen Provider mit echten Zugangsdaten aufgerufen.
- Kein vollständiger Next.js-Build, TypeScript-Typecheck oder Browser-End-to-End-Test ausgeführt.
- Ein ZIP-Export enthält keine lokalen, nicht committeten Änderungen außerhalb des Archivs.

## 9. Empfohlene Reihenfolge – vorerst keine neuen Features

1. **Baseline sichern:** aktuellen Stand committen/branch anlegen; keine Architekturänderungen.
2. **Editor-Kern testen:** Projekt öffnen, Medien importieren, schneiden, abspielen, speichern, erneut öffnen und exportieren.
3. **Music-Stub testen:** `python3 tools/music-server/server.py --stub --port 5000`; Endpoint im Music-Panel auf `http://localhost:5000/generate` stellen; `generic` verwenden; Testton bis zur Timeline verfolgen.
4. **MusicGen reparieren/testen:** Modell-ID-Alias korrigieren; echte lokale Generierung separat prüfen. Noch keine Voice-Cloning-API hinzufügen.
5. **Video-Provider einzeln testen:** zuerst ein Provider, dann weitere; pro Test Prompt → Statuspolling → Blob-Download → Medienimport → Timeline.
6. **Assistent testen:** jedes vorhandene Tool mit einem kleinen, reversiblen Vorgang prüfen; falsche Wissensbehauptungen in `assistantKnowledge.ts` korrigieren.
7. **Schlüsselverwaltung konsolidieren:** erst nach Funktionsnachweis und mit Migration/Kompatibilität.
8. **Erst danach Audio Intelligence planen:** Analyse, Voice Conversion und ggf. Voice Cloning als separate Provider-Fähigkeiten mit Einwilligungs-/Rechteprüfung.

## 10. Arbeitsregel für die nächsten Änderungen

Vor jeder neuen Funktion zuerst prüfen:
- Gibt es bereits einen Engine-/Provider-Vertrag dafür?
- Kann die bestehende Generierungs-Pipeline verwendet werden?
- Gibt es die Funktion bereits im Original-/Editor-Kern?
- Ist sie implementiert, nur in der UI sichtbar oder tatsächlich Ende-zu-Ende getestet?

**Keine vorhandene Engine ersetzen und keine zweite Pipeline bauen, solange ein konkreter technischer Grund dafür fehlt.**
