import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { detectDelimiter, excelDate, parseCsv, parseDataFile, parseJsonData } from "../src/index.ts";

/** kleinste .xlsx: geteilte Texte, Zahl, Datum (Stil 1 = Format 14), Wahrheitswert, Inline-Text */
function xlsx(): Uint8Array {
  const sheet = `<worksheet><sheetData>
    <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c></row>
    <row r="2"><c r="A2" t="s"><v>4</v></c><c r="B2"><v>1200.5</v></c><c r="C2" s="1"><v>45352</v></c><c r="D2" t="b"><v>1</v></c></row>
    <row r="4"><c r="A4" t="inlineStr"><is><t>Bernd &lt;B&gt;</t></is></c><c r="D4" t="b"><v>0</v></c></row>
  </sheetData></worksheet>`;
  return zipSync({
    "xl/workbook.xml": strToU8(`<workbook><sheets><sheet name="Kunden" sheetId="1" r:id="rId1"/><sheet name="Alt" sheetId="2" r:id="rId2" state="hidden"/></sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>`),
    "xl/sharedStrings.xml": strToU8(`<sst><si><t>Name</t></si><si><t>Umsatz</t></si><si><t>Seit</t></si><si><t>Aktiv</t></si><si><r><t>Anna </t></r><r><t>&amp; Co</t></r></si></sst>`),
    "xl/styles.xml": strToU8(`<styleSheet><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>`),
    "xl/worksheets/sheet1.xml": strToU8(sheet),
  });
}

describe("Datenquellen einlesen", () => {
  it("CSV mit Semikolon, Anführungszeichen und Zeilenumbrüchen in Zellen", () => {
    const text = '﻿Name;Preis;Text\r\n"Müller; Söhne";3,50;"Zeile 1\nZeile 2"\r\nTee;1.234,5;"sagt ""Hallo"""\r\n';
    expect(detectDelimiter(text)).toBe(";");
    const t = parseCsv(text);
    expect(t.fields.map((f) => f.type)).toEqual(["text", "number", "text"]);
    expect(t.records).toEqual([
      { Name: "Müller; Söhne", Preis: 3.5, Text: "Zeile 1\nZeile 2" },
      { Name: "Tee", Preis: 1234.5, Text: 'sagt "Hallo"' },
    ]);
  });

  it("JSON: erste Liste von Objekten, Pfad und Einzelobjekt", () => {
    const r = parseJsonData(JSON.stringify({ meta: { total: 2 }, data: { items: [{ id: 1, titel: "A" }, { id: 2, titel: "B", neu: true }] } }));
    expect(r.path).toBe("data.items");
    expect(r.fields.map((f) => f.name)).toEqual(["id", "titel", "neu"]);
    expect(r.records[0]).toEqual({ id: 1, titel: "A", neu: null });
    expect(parseJsonData('{"a":{"b":[1,2]}}', "a.b").records).toEqual([{ Wert: 1 }, { Wert: 2 }]);
    expect(parseJsonData('{"name":"Solo"}').records).toEqual([{ name: "Solo" }]);
    expect(() => parseJsonData("{}", "x.y")).toThrow(/Pfad x\.y/);
  });

  it("Excel: Tabellenblätter, geteilte Texte, Datum, Wahrheitswerte, Lücken", () => {
    const r = parseDataFile("kunden.xlsx", xlsx());
    expect(r.kind).toBe("excel");
    expect(r.sheets).toEqual(["Kunden"]);
    expect(r.fields).toEqual([{ name: "Name", type: "text" }, { name: "Umsatz", type: "number" }, { name: "Seit", type: "date" }, { name: "Aktiv", type: "boolean" }]);
    expect(r.records).toEqual([
      { Name: "Anna & Co", Umsatz: 1200.5, Seit: "2024-03-01", Aktiv: true },
      { Name: "Bernd <B>", Umsatz: null, Seit: null, Aktiv: false },
    ]);
    expect(excelDate(45352.5)).toBe("2024-03-01T12:00:00Z");
    expect(() => parseDataFile("alt.xls", new Uint8Array([0xd0, 0xcf]))).toThrow(/\.xls/);
  });
});
