/**
 * Gamepad als Auslöser im Prototyp (wie Figma „Taste/Gamepad“): Die Interaktion bleibt ein Tastenauslöser, die
 * Belegung heißt „Gamepad:A“ usw. Die Namen folgen der Standardbelegung der Gamepad-API (Xbox-Anordnung).
 */
export const GAMEPAD_BUTTONS = ["A", "B", "X", "Y", "LB", "RB", "LT", "RT", "View", "Menu", "LS", "RS", "Up", "Down", "Left", "Right", "Home"] as const;
export type GamepadButton = (typeof GAMEPAD_BUTTONS)[number];

export const GAMEPAD_LABEL: Record<GamepadButton, string> = {
  A: "A", B: "B", X: "X", Y: "Y", LB: "Schulter links", RB: "Schulter rechts", LT: "Trigger links", RT: "Trigger rechts",
  View: "Ansicht/Select", Menu: "Menü/Start", LS: "Stick links drücken", RS: "Stick rechts drücken",
  Up: "Steuerkreuz hoch", Down: "Steuerkreuz runter", Left: "Steuerkreuz links", Right: "Steuerkreuz rechts", Home: "Home",
};

const PREFIX = "Gamepad:";

export const gamepadBinding = (b: GamepadButton) => `${PREFIX}${b}`;

/** Index der Taste in `Gamepad.buttons` für eine Belegung „Gamepad:…“, sonst undefined */
export function gamepadIndexOf(binding: string | undefined): number | undefined {
  if (!binding?.startsWith(PREFIX)) return undefined;
  const i = GAMEPAD_BUTTONS.indexOf(binding.slice(PREFIX.length) as GamepadButton);
  return i < 0 ? undefined : i;
}

export const isGamepadBinding = (binding: string | undefined) => gamepadIndexOf(binding) !== undefined;

/** Lesbar: „Gamepad A“, „Gamepad Steuerkreuz hoch“ */
export function formatGamepadBinding(binding: string): string | undefined {
  const i = gamepadIndexOf(binding);
  return i === undefined ? undefined : `Gamepad ${GAMEPAD_LABEL[GAMEPAD_BUTTONS[i]!]}`;
}

/**
 * Neu gedrückte Tasten seit dem letzten Abfragen (steigende Flanke), über alle angeschlossenen Gamepads.
 * `prev` wird fortgeschrieben (Schlüssel: Gamepad-Index).
 */
export function newlyPressed(pads: readonly ({ index: number; buttons: readonly { pressed: boolean }[] } | null)[], prev: Map<number, boolean[]>): string[] {
  const out: string[] = [];
  for (const pad of pads) {
    if (!pad) continue;
    const before = prev.get(pad.index) ?? [];
    const now = pad.buttons.map((b) => b.pressed);
    now.forEach((p, i) => { if (p && !before[i] && i < GAMEPAD_BUTTONS.length) out.push(gamepadBinding(GAMEPAD_BUTTONS[i]!)); });
    prev.set(pad.index, now);
  }
  return out;
}
