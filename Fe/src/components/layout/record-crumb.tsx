"use client";

import * as React from "react";

type Setter = (title: string | null) => void;

const RecordTitleContext = React.createContext<{ title: string | null; setTitle: Setter }>({
  title: null,
  setTitle: () => {}
});

export function RecordTitleProvider({ children }: { children: React.ReactNode }) {
  const [title, setTitle] = React.useState<string | null>(null);
  const value = React.useMemo(() => ({ title, setTitle }), [title]);
  return <RecordTitleContext.Provider value={value}>{children}</RecordTitleContext.Provider>;
}

export function useRecordTitle(): string | null {
  return React.useContext(RecordTitleContext).title;
}

/**
 * Rendered by a record page to name the last breadcrumb ("Rahul Sharma"
 * instead of the reference code). Renders nothing itself.
 */
export function RecordCrumb({ title }: { title: string }) {
  const { setTitle } = React.useContext(RecordTitleContext);
  React.useEffect(() => {
    setTitle(title);
    return () => setTitle(null);
  }, [title, setTitle]);
  return null;
}
