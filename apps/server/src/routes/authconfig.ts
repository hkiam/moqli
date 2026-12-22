/**
 * Anmeldedienste schreibgeschützt für die Verwaltung (Welle 15.2): OIDC-Anbieter aus den Umgebungsvariablen mit
 * Issuer, Client-ID, Scopes und Rücksprungadressen. Geheimnisse verlassen den Server nicht (nur „gesetzt“).
 * Ändern geht weiter nur über die Umgebungsvariablen (MOQLI_OIDC_<ID>_…) und einen Neustart.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { baseUrl, parse, type Services } from "../services.ts";

/** Geheimnis maskieren: nur, ob es gesetzt ist, und die Länge in Punkten (höchstens 8) */
export const mask = (v: string | undefined) => (v ? "•".repeat(Math.min(8, v.length)) : null);

export function authConfigRoutes(app: FastifyInstance, s: Services) {
  app.get("/api/orgs/:orgId/auth-config", async (req) => {
    const { orgId } = parse(z.object({ orgId: z.uuid() }), req.params);
    await s.access.requireOrg(req.principal, orgId, "admin");
    const base = baseUrl(s, req);
    const c = s.config;
    return {
      publicUrl: c.publicUrl ?? null,
      localLogin: c.localLogin,
      sessionDays: c.sessionDays,
      oidcAllowInsecure: c.oidcAllowInsecure,
      /** Geheimnisse in der Datenbank versiegelt (MOQLI_SECRET_KEY) – betrifft u. a. TOTP-Geheimnisse und KI-Schlüssel */
      secretKey: !!c.secretKey,
      providers: c.oidc.map((p) => ({
        id: p.id,
        name: p.name,
        issuer: p.issuer,
        clientId: p.clientId,
        clientSecret: mask(p.clientSecret),
        scopes: p.scopes.split(/\s+/).filter(Boolean),
        redirectUri: `${base}/api/auth/oidc/${p.id}/callback`,
        backchannelLogoutUri: `${base}/api/auth/oidc/${p.id}/backchannel-logout`,
        postLogoutRedirectUri: `${base}/login`,
        discoveryUrl: p.discoveryUrl ?? null,
        autoCreate: p.autoCreate,
        defaultOrgRole: p.defaultOrgRole,
        groupsClaim: p.groupsClaim,
        logout: p.logout !== false,
        authParams: p.authParams ?? {},
        envPrefix: `MOQLI_OIDC_${p.id.toUpperCase()}_`,
      })),
    };
  });
}
