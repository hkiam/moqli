import "./insecure.ts";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { FluentProvider } from "@fluentui/react-components";
import { App } from "./App.tsx";
import { darkTheme, lightTheme, useDarkMode } from "./theme.ts";
import { UiHost } from "./ui.tsx";
import { installFeedbackLog } from "./feedback.ts";
import { answerTabCensus } from "./tabcensus.ts";
import "./styles.css";

function Root() {
  const dark = useDarkMode();
  return (
    <FluentProvider theme={dark ? darkTheme : lightTheme} className="app-root" applyStylesToPortals>
      <App />
      <UiHost />
    </FluentProvider>
  );
}

installFeedbackLog();
// andere Tabs fragen beim Verbindungshinweis, wie viele Moqli-Tabs offen sind (tabcensus.ts)
answerTabCensus();
createRoot(document.getElementById("root")!).render(<StrictMode><Root /></StrictMode>);
