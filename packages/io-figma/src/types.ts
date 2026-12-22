/**
 * Lose Typen für die Kiwi-Message. Das Schema ist dateiabhängig, deshalb sind nur die
 * Felder typisiert, auf die Moqli sich verlässt; alles andere bleibt `unknown`.
 */
export interface FigGUID { sessionID: number; localID: number }
export interface FigParentIndex { guid: FigGUID; position: string }

export interface FigNodeChange {
  guid: FigGUID;
  parentIndex?: FigParentIndex;
  type?: string;
  name?: string;
  phase?: string;
  [key: string]: unknown;
}

export interface FigBlob { bytes: Uint8Array }

export interface FigMessage {
  type?: string;
  nodeChanges?: FigNodeChange[];
  blobs?: FigBlob[];
  [key: string]: unknown;
}

export const guidKey = (g: FigGUID): string => `${g.sessionID}:${g.localID}`;
