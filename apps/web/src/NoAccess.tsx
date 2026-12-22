/**
 * Kein Zugriff auf eine Datei (oder es gibt sie nicht): wie in Figma Zugriff anfragen. Die Personen, die die Datei
 * freigeben dürfen, bekommen eine E-Mail und sehen die Anfrage im Teilen-Dialog.
 */
import { useEffect, useState } from "react";
import { Button, Field, Select, Textarea } from "@fluentui/react-components";
import { LockClosedRegular } from "@fluentui/react-icons";
import { FILE_ROLES, ROLE_LABEL } from "./AccessPanel.tsx";
import { api, type FileGrantRole } from "./api.ts";
import { navigate } from "./router.ts";
import { attempt, ErrorNote, fmtDate, Note } from "./ui.tsx";

export function NoAccess({ fileId, user }: { fileId: string; user: { name: string; email: string } }) {
  const [mine, setMine] = useState<Awaited<ReturnType<typeof api.myAccessRequest>>>();
  const [loaded, setLoaded] = useState(false);
  const [role, setRole] = useState<FileGrantRole>("viewer");
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.myAccessRequest(fileId).then((r) => { setMine(r); setLoaded(true); }, () => setLoaded(true)); }, [fileId]);

  const send = async () => {
    setBusy(true);
    await attempt(async () => {
      await api.requestAccess(fileId, role, message.trim());
      setMine({ status: "open", role, createdAt: new Date().toISOString() });
    }, setError);
    setBusy(false);
  };
  const switchAccount = () => void api.logout().finally(() => { location.href = `/login?returnTo=${encodeURIComponent(location.pathname + location.search)}`; });

  return (
    <div className="center">
      <div className="no-access">
        <LockClosedRegular className="no-access-icon" />
        <h2>Du hast keinen Zugriff auf diese Datei</h2>
        <p className="muted">Angemeldet als {user.name} ({user.email}). Fehlt dir der Zugriff, kannst du ihn anfragen – oder der Link stimmt nicht.</p>
        <ErrorNote error={error} />
        {!loaded ? null : mine?.status === "open" ? (
          <Note intent="success">Anfrage gesendet am {fmtDate(mine.createdAt)} ({ROLE_LABEL[mine.role]}). Du bekommst eine E-Mail, sobald jemand sie bearbeitet hat.</Note>
        ) : (
          <>
            {mine?.status === "declined" && <p className="muted">Deine letzte Anfrage vom {fmtDate(mine.createdAt)} wurde abgelehnt. Du kannst erneut anfragen.</p>}
            <Field label="Ich möchte die Datei">
              <Select value={role} onChange={(_, d) => setRole(d.value as FileGrantRole)}>
                {FILE_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
              </Select>
            </Field>
            <Field label="Nachricht (optional)">
              <Textarea value={message} maxLength={1000} onChange={(_, d) => setMessage(d.value)} placeholder="z. B. Für das Review am Donnerstag" />
            </Field>
            <Button appearance="primary" disabled={busy} onClick={() => void send()}>Zugriff anfragen</Button>
          </>
        )}
        <div className="no-access-links">
          <Button appearance="subtle" onClick={() => navigate("/")}>Zur Übersicht</Button>
          <Button appearance="subtle" onClick={switchAccount}>Mit anderem Konto anmelden</Button>
        </div>
      </div>
    </div>
  );
}
