# Daily English

A study app for improving English. It runs in any browser and can be installed on a
phone's home screen like an app.

| Section | What you do |
|---|---|
| Today | Daily XP goal, streak, word of the day, and a six-step plan |
| Words | 105 words (A2 to C1) on flashcards with spaced repetition, plus a searchable list |
| Read | 8 graded passages (A2 to C1) with read-aloud, tap-for-meaning glossary words and comprehension questions; the AI can write new ones on any topic |
| Quiz | Grammar, word-meaning and find-the-word rounds, with an explanation for every answer |
| Listen | Dictation with word-by-word checking; 8 audio stories and conversations (A2 to B2) with a voice per speaker, a hidden transcript and comprehension questions; and sound pairs (ship/sheep, light/right...) |
| Speak | Read a sentence aloud; the words that were understood turn green |
| AI tutor | Role-play conversations with corrections, and a writing checker |

Chinese translations (繁體中文) can be switched on or off on the Today page.

## Using it

- **Website:** with GitHub Pages serving the `docs/` folder, the app is at
  `https://<your-user>.github.io/wall-street-analyst/english/`.
- **Phone app:** open that address on your phone, then choose *Add to Home Screen*
  (iPhone: Share menu; Android: browser menu, then *Install app*). It then opens
  full-screen and works offline, except the AI tutor.
- **Locally:** run `python3 -m http.server` in this folder and visit
  `http://localhost:8000`, or open `index.html` directly.

Progress is saved in the browser on each device. Speaking practice needs a browser with
speech recognition (Chrome, Edge or Safari); elsewhere you rate yourself instead.

## The AI tutor

On a normal website the tutor asks for your own Anthropic API key. The key stays in that
browser's storage and is sent only to `api.anthropic.com`; usage is billed to your
Anthropic account. When the app runs as a Claude artifact, the tutor uses your Claude
account instead and no key is needed.

## Files

| File | What it is |
|---|---|
| `index.html` | Page layout and styles |
| `app.js` | App logic |
| `data.js` | Lesson content: words, reading passages, audio stories, grammar questions, sentences, sound pairs, tutor scenarios |
| `sw.js`, `manifest.webmanifest`, `icon.svg` | Home-screen install and offline support |

To add words or questions, edit `data.js` and follow the format of the existing entries.
