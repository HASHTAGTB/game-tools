# @game-tools/ui

The UI kit (Base UI + Motion + Tailwind) and the theme of the game tools.
It ships as TypeScript source: the app's Vite and Tailwind build it, so there is no build step here.

```ts
import { Button } from "@game-tools/ui/button";
import { cn } from "@game-tools/ui/cn";
```

```css
@import "tailwindcss";
@import "@game-tools/ui/theme.css"; /* palette, type, fonts, base styles; makes Tailwind see this package's classes */
```

The app provides the peer dependencies (React, Base UI, Motion, lucide-react, clsx, tailwind-merge, zustand).

Keep this package free of the app's own code: no `@/…` imports. How things move is mapped at the top of
`src/motion.ts`.
