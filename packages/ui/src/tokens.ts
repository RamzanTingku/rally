// Generated from docs/design/tokens.json by scripts/sync.mjs. Do not edit.
// Rally design tokens: A+B blend. 'operations' for staff tools (admin, staff app), 'celebration' for clients and guests (portal, forms, attendee app).

export const operations = {
  "color": {
    "paper": "#f4f3ef",
    "surface": "#ffffff",
    "ink": "#1b1f24",
    "muted": "#5b5f66",
    "line": "#d8d5cc",
    "strong": "#1b1f24",
    "blue": "#1f4fd1",
    "amber": "#f2a81d",
    "amberText": "#8a5a00",
    "green": "#1d7a46",
    "red": "#b8321f",
    "greenBg": "#e3f1e8",
    "redBg": "#f9e3df",
    "amberBg": "#fbefd2",
    "blueBg": "#e4eafb",
    "nav": "#1b1f24"
  },
  "font": {
    "heading": "Space Grotesk",
    "body": "IBM Plex Sans",
    "mono": "IBM Plex Mono",
    "bangla": "Hind Siliguri"
  },
  "radius": {
    "control": 8,
    "card": 12
  }
} as const;

export const celebration = {
  "color": {
    "ivory": "#fbf6ee",
    "surface": "#ffffff",
    "ink": "#2a1d1a",
    "muted": "#6b5a54",
    "line": "#eaddcc",
    "brand": "#7a1f2b",
    "marigold": "#e8a317",
    "leaf": "#2f6b4f",
    "danger": "#a3321f",
    "soft": "#f6ece0",
    "leafBg": "#e2efe7",
    "dangerBg": "#fbe4dc"
  },
  "font": {
    "heading": "Fraunces",
    "body": "Inter",
    "mono": "IBM Plex Mono",
    "bangla": "Hind Siliguri"
  },
  "radius": {
    "field": 14,
    "card": 20,
    "button": 999
  }
} as const;

export const shared = {
  "space": [
    4,
    8,
    12,
    16,
    20,
    24,
    32
  ],
  "touchTarget": {
    "min": 44,
    "phonePrimary": 56
  },
  "rules": [
    "Text contrast at least 4.5:1",
    "Amber and marigold are fills, never text",
    "Transit line: filled = done, ring = now, red ring = problem"
  ]
} as const;
