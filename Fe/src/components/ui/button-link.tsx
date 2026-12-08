import * as React from "react";
import Link from "next/link";
import { buttonClass, type ButtonProps } from "@/components/ui/primitives";

/**
 * A navigation link styled as a Button. Use instead of nesting `<Button>`
 * inside `<Link>`/`<a>` (invalid interactive nesting and a double tab stop).
 * `native` renders a plain `<a>` for API/file downloads that must bypass the
 * client router (CSV exports, error reports).
 */
export function ButtonLink({
  href,
  variant = "primary",
  size = "md",
  className,
  native = false,
  children,
  ...props
}: Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & {
  href: string;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  native?: boolean;
}) {
  const cls = buttonClass({ variant, size, className });
  if (native) {
    return (
      <a href={href} className={cls} {...props}>
        {children}
      </a>
    );
  }
  return (
    <Link href={href} className={cls} {...props}>
      {children}
    </Link>
  );
}
