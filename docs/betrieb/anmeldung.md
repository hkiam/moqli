# Anmeldung und SSO

Moqli kennt drei Wege der Anmeldung, die sich kombinieren lassen:

- **Lokale Konten** mit Passwort, optional mit zweitem Faktor (TOTP) oder Passkey. Abschaltbar mit
  `MOQLI_LOCAL_LOGIN=false`.
- **OIDC** über einen oder mehrere Identitätsanbieter (Entra ID, Keycloak, Authentik, Zitadel,
  GitLab …).
- **SAML** über Keycloak als Vermittler.

Teams lassen sich aus Gruppen des Identitätsanbieters füllen. Für das automatische Anlegen und
Sperren von Personen gibt es SCIM 2.0.

## Microsoft Entra ID

1. **Entra Admin Center → App-Registrierungen → Neue Registrierung**
   - Name: Moqli; Kontotyp: „Nur Konten in diesem Organisationsverzeichnis“
   - Umleitungs-URI (Web): `https://moqli.example.org/api/auth/oidc/entra/callback`
2. **Zertifikate & Geheimnisse → Neuer geheimer Clientschlüssel** – den Wert notieren.
3. Optional **Tokenkonfiguration → Gruppenanspruch hinzufügen** (Sicherheitsgruppen, Objekt-ID). Danach in Moqli unter **Verwaltung → Teams** die Objekt-ID der Gruppe beim Team eintragen.
4. Moqli konfigurieren:

```bash
MOQLI_PUBLIC_URL=https://moqli.example.org
MOQLI_OIDC=entra
MOQLI_OIDC_ENTRA_ISSUER=https://login.microsoftonline.com/<Verzeichnis-ID>/v2.0
MOQLI_OIDC_ENTRA_CLIENT_ID=<Anwendungs-ID>
MOQLI_OIDC_ENTRA_CLIENT_SECRET=<Geheimnis>
```

Weitere Anbieter kommen kommagetrennt dazu, z. B. `MOQLI_OIDC=entra,keycloak` mit `MOQLI_OIDC_KEYCLOAK_…`.

### SAML über Keycloak

Moqli spricht nur OIDC. SAML-Anbieter (Entra ID als SAML, ADFS, Shibboleth, ältere Verzeichnisse) bindet man über Keycloak als Vermittler ein: Keycloak nimmt die SAML-Antwort an und meldet die Person per OIDC bei Moqli an.

1. **Keycloak starten** – mit Docker Compose im Profil `sso`. In `.env`: `MOQLI_OIDC=keycloak`, `MOQLI_KEYCLOAK_SECRET` und `KEYCLOAK_ADMIN_PASSWORD` (je ein langer Zufallswert), ohne TLS zum Ausprobieren `MOQLI_OIDC_ALLOW_INSECURE=1`; dann `docker compose --profile sso up -d`. Der Realm `moqli` samt Client `moqli` kommt aus `deploy/keycloak/moqli-realm.json`: Rücksprung- und Abmeldeadressen, PKCE, Claim `groups` mit den Gruppennamen, Back-Channel Logout an Moqli. Die öffentliche Adresse von Keycloak steht in `KC_PUBLIC_URL` (Standard `http://localhost:8180`), die von Moqli in `MOQLI_PUBLIC_URL`. Für den Betrieb Keycloak mit `start`, PostgreSQL und TLS betreiben.
2. **SAML-Anbieter anlegen** – Keycloak-Verwaltung → Realm `moqli` → Identity providers → „SAML v2.0“, Alias z. B. `firma`, Metadaten-URL des Anbieters importieren (Entra ID: Unternehmensanwendung → Einmaliges Anmelden → „App-Verbundmetadaten-URL“). Beim Anbieter als Entity-ID `<KC_PUBLIC_URL>/realms/moqli` und als Antwort-URL `<KC_PUBLIC_URL>/realms/moqli/broker/firma/endpoint` eintragen. „Trust email“ einschalten, sonst verknüpft Moqli die Person nicht mit einem vorhandenen Konto gleicher Adresse.
3. **Attribute und Gruppen zuordnen** – Mapper „Attribute Importer“ für E-Mail, Vor- und Nachname; „Advanced Attribute to Group“ legt Personen mit einer SAML-Gruppe in eine Keycloak-Gruppe. Den Gruppennamen in Moqli unter **Verwaltung → Teams** beim Team eintragen.
4. **Direkt zum Anbieter** – `MOQLI_KEYCLOAK_AUTH_PARAMS=kc_idp_hint=firma`: Der Knopf „Mit Firmenkonto anmelden“ führt ohne Keycloak-Zwischenseite zur Anmeldung der Firma.

Abmelden in Moqli beendet auch die Sitzung in Keycloak und beim SAML-Anbieter. Umgekehrt meldet Keycloak über den Back-Channel (`/api/auth/oidc/<id>/backchannel-logout`), wenn eine Sitzung dort endet – durch Abmelden in einer anderen Anwendung, Sperren oder „Sign out“ in der Keycloak-Verwaltung –, und Moqli beendet die zugehörige Sitzung.

Zum Ausprobieren ohne echten SAML-Anbieter legt `DEMO_PASSWORD=<passwort> deploy/keycloak/demo/saml-demo.sh` einen zweiten Realm `firma` an, der als SAML-Anbieter auftritt (Person `erika`, Gruppe `design` → Keycloak-Gruppe `moqli-design`), und bindet ihn wie oben ein.

