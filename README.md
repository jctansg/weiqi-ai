# Weiqi AI

Play weiqi, baduk or go against a built-in playout engine or your own AI. Every AI move is validated against the legal move list, so a weak model can never make an illegal move.

**Live:** https://jctansg.github.io/weiqi-ai/

## Features
- Full weiqi rules — liberties, group capture, suicide and ko legality, passes, area scoring with komi 7.5
- 9×9 and 13×13 boards, picked on the start card
- Built-in random-playout engine as a zero-setup fallback — fully playable offline
- Optional AI opponent on any OpenAI-compatible endpoint (BYOK), with configurable model, temperature and API key
- Automatic move validation: illegal AI moves are refused and the model is re-asked (up to 3 attempts)
- Move list, captures, undo (single or whole-round), pass, new game and end-game scoring dialog
- Works as a PWA — installable and cached for offline play
- Twelve languages, picked from the language selector in the topbar

## Languages

English, 中文, हिन्दी, Español, Français, Bahasa Indonesia, Português, Русский, العربية, 日本語, 한국어, Tiếng Việt — pick a language in the topbar.

## Play

- Works instantly against the built-in engine — no setup needed
- Optional AI opponent: OpenAI-compatible endpoint in settings; every AI move is validated against the legal move list
- Key stays in this browser's localStorage (`weiqi-ai.v1`)

## Run locally

Any static server from the repo root or this folder:

```bash
python3 -m http.server 8000
# → http://localhost:8000/weiqi-ai/index.html
```

## Structure

```
weiqi-ai/
├── index.html … vn.html   # one page per language
├── style.css              # all styles
├── app.js                 # game engine + AI logic (ES module)
├── i18n.js                # dictionaries + t()/applyStaticI18n()
├── sw.js                  # service worker (PWA offline cache)
├── manifest.webmanifest   # PWA manifest
└── icon.svg / og-image.png
```

## License

MIT
