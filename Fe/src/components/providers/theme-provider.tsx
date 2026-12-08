"use client";

import * as React from "react";
import { ThemeProvider as NextThemesProvider } from "next-themes";
import { EOS_DEFAULT_THEME, EOS_THEME_STORAGE_KEY } from "@/config/theme";

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  return (
    <NextThemesProvider
      attribute="class"
      defaultTheme={EOS_DEFAULT_THEME}
      enableSystem={false}
      storageKey={EOS_THEME_STORAGE_KEY}
      disableTransitionOnChange
    >
      {children}
    </NextThemesProvider>
  );
}
