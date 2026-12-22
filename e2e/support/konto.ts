/**
 * Testkonten der E2E-Instanz. Die Instanz ist flüchtig (eigenes Datenverzeichnis e2e/.data, Port 4810) –
 * die Werte sind reine Testwerte und gelten nirgends sonst.
 */
export const PORT = process.env["E2E_PORT"] ?? "4810";
export const BASE_URL = `http://127.0.0.1:${PORT}`;
export const ADMIN = { email: "e2e-admin@moqli.test", name: "E2E Admin", password: "e2e-Admin-geheim-2026", org: "E2E Organisation" };
export const PASSWORT = "e2e-Person-geheim-2026";
export const AUTH_FILE = new URL(`../.auth/admin-${PORT}.json`, import.meta.url).pathname;
