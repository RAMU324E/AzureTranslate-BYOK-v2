export type UiTheme = "system" | "light" | "dark";

/** Apply the user's preferred UI theme to the current extension document. */
export function applyUiTheme(theme: UiTheme | undefined): void {
  const root = document.documentElement;
  if (theme === "light" || theme === "dark") {
    root.dataset.theme = theme;
    root.style.colorScheme = theme;
  } else {
    delete root.dataset.theme;
    root.style.colorScheme = "light dark";
  }
}
