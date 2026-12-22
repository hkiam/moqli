# language: de
@bereich:leistung
Funktionalität: Große Dateien seitenweise – Zuschauer einer stark bearbeiteten Seite halten kein Seiten-Doc
  Als Designerin schaue ich in einer sehr großen Datei zu, während eine andere Person auf derselben Seite arbeitet. Ihre
  Änderungen bekommt mein Browser als geänderte Ebenen (Abo `view:`), statt das Seiten-Doc der großen Seite anzuhängen –
  das spart Speicher und Rechenzeit (docs/19, Phase 6, Strang AH). Vergleich: `localStorage["moqli.zuschauer"]="0"`
  (bisher: die erste fremde Änderung hängt das Seiten-Doc an). 30.000 Knoten, 100.000 mit E2E_BIGFILE=1.

  @MOQLI-T395 @ui @leistung
  Szenario: Zuschauer-Tab einer großen Seite mit fremden Änderungen: Speicher mit Knoten-Updates und mit Seiten-Doc
    Angenommen ich bin als Administration angemeldet
    Und der synthetische Testkörper mit einer großen Seite ist als Datei angelegt
    Wenn ich der großen Seite im Zuschauermodus "Seiten-Doc" zusehe, während eine andere Person 10 Änderungen macht, und den Speicher messe
    Und ich der großen Seite im Zuschauermodus "Knoten-Updates" zusehe, während eine andere Person 10 Änderungen macht, und den Speicher messe
    Dann hält der Zuschauer-Tab mit Knoten-Updates kein Seiten-Doc und weniger Speicher als mit Seiten-Doc, und die Messwerte stehen im Bericht
