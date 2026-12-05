import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/** Knows the theme's own shadow names (theme.css), so `shadow-panel` and `shadow-lift` replace each other. */
const twMerge = extendTailwindMerge({ extend: { theme: { shadow: ["panel", "lift"] } } });

export const cn = (...v: ClassValue[]) => twMerge(clsx(v));
