/**
 * PaperSignal's CSS Modules adaptation of the shadcn/ui New York primitives.
 * See THIRD_PARTY_NOTICES.md. Keep native React 19 ref and form semantics.
 */
import type { ComponentProps } from "react";
import styles from "./ui.module.css";

function cx(...classes: (string | undefined)[]) {
  return classes.filter(Boolean).join(" ");
}

export function Button({ className, variant = "default", size = "default", type = "button", ...props }:
  ComponentProps<"button"> & {
    variant?: "default" | "outline" | "secondary" | "ghost";
    size?: "default" | "sm" | "icon";
  }) {
  return <button data-slot="button" data-variant={variant} data-size={size}
    className={cx(styles.button, styles[variant], className)} type={type} {...props} />;
}

export function Input({ className, type = "text", ...props }: ComponentProps<"input">) {
  return <input type={type} data-slot="input" className={cx(styles.input, className)} {...props} />;
}

export function Badge({ className, variant = "default", ...props }:
  ComponentProps<"span"> & { variant?: "default" | "outline" | "secondary" | "warning" }) {
  return <span data-slot="badge" data-variant={variant}
    className={cx(styles.badge, styles[variant], className)} {...props} />;
}

export function Card({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="card" className={cx(styles.card, className)} {...props} />;
}
