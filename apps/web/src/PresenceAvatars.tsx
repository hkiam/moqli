/** Anwesende im Kopf mit Überlauf „+n“ (Welle 13.4): Klick folgt, das Menü listet die übrigen mit Seite. */
import { Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Tooltip } from "@fluentui/react-components";
import type { Presence } from "./live.ts";
import { overflowLabel, splitPresence } from "./presenceoverflow.ts";
import { Avatar } from "./ui.tsx";

/** Plätze im Kopf: ab fünf Personen vier Avatare und „+n“ */
const MAX = 5;

export function PresenceAvatars({ others, following, spotlight, pageNames, onFollow }: {
  others: Presence[]; following: string | undefined; spotlight: string | undefined; pageNames: Map<string, string>; onFollow(clientId: string): void;
}) {
  const { shown, rest } = splitPresence(others, MAX, [following, spotlight]);
  const name = (p: Presence) => p.user?.name ?? "Gast über Link";
  const where = (p: Presence) => (p.pageId && pageNames.get(p.pageId)) || undefined;
  return (
    <>
      {shown.map((p) => (
        <Tooltip key={p.clientId} relationship="label" content={`${name(p)}${where(p) ? ` – ${where(p)}` : ""}${p.spotlight ? " (Spotlight)" : ""} · ${following === p.clientId ? "Nicht mehr folgen" : "Klicken, um zu folgen"}`}>
          <button className={`ghost bare${following === p.clientId ? " following" : ""}`} style={{ color: p.color }} aria-pressed={following === p.clientId} onClick={() => onFollow(p.clientId)}>
            <Avatar name={p.user?.name ?? "Gast"} color={p.color} size={26} title="" />
          </button>
        </Tooltip>
      ))}
      {rest.length > 0 && (
        <Menu positioning="below-end">
          <MenuTrigger disableButtonEnhancement>
            <Tooltip relationship="label" content={`${rest.length} weitere: ${rest.slice(0, 6).map(name).join(", ")}${rest.length > 6 ? " …" : ""}`}>
              <button className="ghost bare presence-more" aria-label={`${rest.length} weitere Personen anzeigen`}>{overflowLabel(rest.length)}</button>
            </Tooltip>
          </MenuTrigger>
          <MenuPopover>
            <MenuList>
              {rest.map((p) => (
                <MenuItem key={p.clientId} icon={<Avatar name={p.user?.name ?? "Gast"} color={p.color} size={20} title="" />} secondaryContent={where(p)} onClick={() => onFollow(p.clientId)}>
                  {name(p)}{p.spotlight ? " (Spotlight)" : ""}
                </MenuItem>
              ))}
            </MenuList>
          </MenuPopover>
        </Menu>
      )}
    </>
  );
}
