export const EOS_THEME_STORAGE_KEY = "eos-theme";
export const EOS_DEFAULT_THEME = "light" as const;

export type EosTheme = "light" | "dark";

export const EOS_THEME_LABELS: Record<EosTheme, string> = {
  light: "Light Mode",
  dark: "Dark Mode"
};
