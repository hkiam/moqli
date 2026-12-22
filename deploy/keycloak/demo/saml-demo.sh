#!/usr/bin/env bash
# Beispiel für „SAML über Keycloak“: legt im laufenden Keycloak einen Realm „firma“ an, der als
# SAML-Anbieter auftritt (stellvertretend für Entra ID, ADFS, Shibboleth …), und bindet ihn im Realm
# „moqli“ als Identitätsanbieter „firma“ ein. Moqli selbst spricht weiter nur OIDC mit Keycloak.
#
#   DEMO_PASSWORD=<passwort> deploy/keycloak/demo/saml-demo.sh
#
# Danach in Moqli: MOQLI_OIDC_KEYCLOAK_AUTH_PARAMS=kc_idp_hint=firma (Anmeldung springt direkt zur Firma).
# Nur zum Ausprobieren – in echt bindet man den SAML-Anbieter der Firma über dessen Metadaten-URL ein.
set -euo pipefail
cd "$(dirname "$0")"
: "${DEMO_PASSWORD:?DEMO_PASSWORD setzen (Passwort der Beispielperson erika)}"
KC_PUBLIC_URL="${KC_PUBLIC_URL:-http://localhost:8180}"
KC_EXEC="${KC_EXEC:-docker compose exec -T keycloak}"
kcadm() { $KC_EXEC /opt/keycloak/bin/kcadm.sh "$@"; }

$KC_EXEC bash -c '/opt/keycloak/bin/kcadm.sh config credentials --server http://localhost:8080 --realm master --user "${KC_BOOTSTRAP_ADMIN_USERNAME:-admin}" --password "$KC_BOOTSTRAP_ADMIN_PASSWORD"' >/dev/null

if ! kcadm get realms/firma >/dev/null 2>&1; then
  sed "s#KC_PUBLIC_URL#${KC_PUBLIC_URL}#g" firma-realm.json | kcadm create realms -f -
  kcadm create users -r firma -s username=erika -s email=erika@firma.example -s firstName=Erika -s lastName=Muster -s enabled=true -s emailVerified=true
  kcadm set-password -r firma --username erika --new-password "$DEMO_PASSWORD"
  gid=$(kcadm get groups -r firma -q search=design --fields id --format csv --noquotes | head -1)
  uid=$(kcadm get users -r firma -q username=erika --fields id --format csv --noquotes | head -1)
  kcadm update "users/$uid/groups/$gid" -r firma -s realm=firma -s userId="$uid" -s groupId="$gid" -n
fi

if ! kcadm get identity-provider/instances/firma -r moqli >/dev/null 2>&1; then
  # Signaturzertifikat aus den SAML-Metadaten der Firma – Antworten werden damit geprüft
  cert=$(curl -fsS "${KC_PUBLIC_URL}/realms/firma/protocol/saml/descriptor" | sed -n 's#.*<ds:X509Certificate>\([^<]*\)</ds:X509Certificate>.*#\1#p' | head -1)
  [ -n "$cert" ] || { echo "Zertifikat der Firma nicht gefunden" >&2; exit 1; }
  sed -e "s#KC_PUBLIC_URL#${KC_PUBLIC_URL}#g" -e "s#FIRMA_CERT#${cert}#" firma-idp.json | kcadm create identity-provider/instances -r moqli -f -
  for a in email firstName lastName; do
    kcadm create identity-provider/instances/firma/mappers -r moqli -f - <<JSON
{ "name": "$a", "identityProviderAlias": "firma", "identityProviderMapper": "saml-user-attribute-idp-mapper",
  "config": { "syncMode": "INHERIT", "attribute.name": "$a", "user.attribute": "$a" } }
JSON
  done
  # SAML-Gruppe „design“ → Keycloak-Gruppe „moqli-design“ → Claim „groups“ → Team in Moqli
  kcadm create identity-provider/instances/firma/mappers -r moqli -f - <<'JSON'
{ "name": "design", "identityProviderAlias": "firma", "identityProviderMapper": "saml-advanced-group-idp-mapper",
  "config": { "syncMode": "FORCE", "attributes": "[{\"key\":\"groups\",\"value\":\"design\"}]", "are.attribute.values.regex": "false", "group": "/moqli-design" } }
JSON
fi
echo "Fertig: Realm „firma“ (SAML-Anbieter, Person erika) ist in Realm „moqli“ als Anbieter „firma“ eingebunden."
