// Beispiel-Plugin für Moqli: läuft in einem abgeschotteten Rahmen, `moqli` ist die Schnittstelle zum Editor.
// Alle Aufrufe sind asynchron; `await` ist oben im Code erlaubt.

if (moqli.command === "count") {
  const sel = await moqli.getSelection();
  await moqli.close(sel.length === 1 ? "1 Ebene ausgewählt" : `${sel.length} Ebenen ausgewählt`);
} else {
  const pattern = (await moqli.storage.get("muster")) ?? "{name} {n}";
  document.body.innerHTML = `
    <style>
      body { padding: 12px; display: grid; gap: 8px; }
      input, button { font: inherit; padding: 4px 8px; box-sizing: border-box; }
      button { cursor: pointer; }
      .hint { opacity: .7; font-size: 12px; }
    </style>
    <label>Muster <input id="muster" style="width: 100%" /></label>
    <div class="hint"><code>{n}</code> Nummer, <code>{name}</code> bisheriger Name</div>
    <div id="info" class="hint"></div>
    <button id="los">Nummerieren</button>`;
  const input = document.getElementById("muster");
  const info = document.getElementById("info");
  input.value = pattern;

  const zeige = async () => {
    const sel = await moqli.getSelection();
    info.textContent = sel.length ? `${sel.length} ausgewählt` : "Wähle Ebenen aus";
  };
  moqli.on("selectionchange", zeige);
  await zeige();
  await moqli.ui.show({ title: "Ebenen nummerieren", width: 280, height: 190 });

  document.getElementById("los").onclick = async () => {
    const sel = await moqli.getSelection();
    if (!sel.length) return moqli.notify("Keine Ebenen ausgewählt");
    // in Leserichtung: oben nach unten, links nach rechts
    sel.sort((a, b) => a.y - b.y || a.x - b.x);
    const ops = sel.map((n, i) => ({ op: "update", id: n.id, props: { name: input.value.replaceAll("{n}", String(i + 1)).replaceAll("{name}", n.name.replace(/\s+\d+$/, "")) } }));
    try {
      await moqli.apply(ops);
      await moqli.storage.set("muster", input.value);
      await moqli.notify(`${sel.length} Ebenen umbenannt`);
    } catch (e) {
      await moqli.notify(e.message, { error: true });
    }
  };
}
