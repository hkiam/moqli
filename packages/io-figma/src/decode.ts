/**
 * Dekodierung von Schema und Message aus den Chunks.
 * Das Schema steckt in jeder Datei; dadurch sind wir robust gegen Versionswechsel bei Figma.
 */
import { compileSchema, decodeBinarySchema, prettyPrintSchema, type Schema } from "kiwi-schema";
import { readFigArchive, type FigArchive } from "./container.ts";
import type { FigMessage } from "./types.ts";

export interface DecodedFig {
  archive: FigArchive;
  schema: Schema;
  message: FigMessage;
}

export function decodeSchema(bytes: Uint8Array): Schema {
  return decodeBinarySchema(bytes);
}

export function schemaToText(schema: Schema): string {
  return prettyPrintSchema(schema);
}

export function decodeFig(file: Uint8Array): DecodedFig {
  const archive = readFigArchive(file);
  const schema = decodeSchema(archive.chunks[0]!);
  const compiled = compileSchema(schema) as { decodeMessage(bytes: Uint8Array): FigMessage };
  const message = compiled.decodeMessage(archive.chunks[1]!);
  return { archive, schema, message };
}
