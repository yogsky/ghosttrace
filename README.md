# Ghosttrace 👻

**See what your function actually does.** Pick a JavaScript or TypeScript function, give it some arguments, and step through the run: every call, every variable, every `Map` and `Set`, with the executing line lit up right in your editor.

No `console.log`, no breakpoints, no config. Nothing to install in your project, and it works offline.

![Ghosttrace tracing Two Sum: arguments form, stepping, optional inline values](media/demo.gif)

## Why you'll use it

- **Learn and debug algorithms faster.** Sliding windows, two pointers, DP, backtracking, BFS: watch the state change one step at a time instead of reasoning about it in your head.
- **Rewind.** Step backwards as easily as forwards, or drag the slider to any moment of the run.
- **See the data structures.** `Map`s and `Set`s render as tables, with changed and new entries highlighted.
- **Understand recursion.** A live **call tree** grows as the recursion unfolds, next to the call stack, with the active call highlighted.
- **Stay in your editor.** The current line is highlighted in your file, and (optionally) the variables it uses appear faded at the end of the line.

## Quick start

1. Open a `.js`, `.ts`, `.jsx` or `.tsx` file.
2. Put the cursor in a function and run **Ghosttrace: Trace Function** from the Command Palette or the right-click menu. (Prefer a button? Enable `ghosttrace.codeLens` to get **👻 Trace** above every function.)
3. Enter the arguments in the panel and press **Run**. Placeholders are inferred from your types, JSDoc, defaults and parameter names, and **use example** fills one in. Your last values are remembered per function.
4. Step through the run.

Arguments can be JSON or any JS literal: `'ABBA'`, `[1, 2, 3]`, `{ a: 1 }`.

## Controls

| Action | Button | Key |
| --- | --- | --- |
| Step forward / back | ▶ ◀ | `→` `←` |
| Play / pause | ▶ / ⏸ | `Space` |
| Step over (skip the calls made from this line) | **Step over** | `o` |
| Step out (finish the current call) | **Step out** | `u` |
| Run to the line under your editor cursor | Command: **Ghosttrace: Run Trace to Cursor Line** | |
| Re-run with the same arguments | **↻ Re-run** | `r` |
| Change the arguments | **Edit arguments** | |

Edited the code? The panel tells you, and one click on **Re-run** traces the new version with the same arguments. Turn on `ghosttrace.rerunOnSave` and it does that every time you save.

## Settings

All of them apply instantly, no reload.

| Setting | Default | What it does |
| --- | --- | --- |
| `ghosttrace.codeLens` | `false` | Show **👻 Trace** above every top-level function. |
| `ghosttrace.rerunOnSave` | `false` | Re-run the open trace whenever you save the traced file. |
| `ghosttrace.inlineValues` | `off` | `currentLine` shows the executing line's variables at the end of that line, e.g. `// k = 2 → 3   freq = Map(2) {…}`. |
| `ghosttrace.inlineValues.maxLength` | `60` | Longest inline value before it is cut with `…`. |
| `ghosttrace.icon` | `full` | `full`, `gutterOnly` or `off`: where the ghost appears. |
| `ghosttrace.animations` | `auto` | `auto` follows your OS reduced-motion setting; `off` never animates. |
| `ghosttrace.playback.speed` | `1` | Starting speed: 0.5, 1, 2 or 4. |
| `ghosttrace.maxSteps`, `maxLoopIterations`, `timeoutMs` | | Safety limits that stop runaway code. |

## Good to know

- **Your code runs in a sandboxed webview worker** with `fetch`, `XMLHttpRequest`, `WebSocket` and `importScripts` removed. Ghosttrace only runs the function you chose, and never sends your code anywhere.
- **One function per run.** The whole file is analyzed, so helpers and constants it uses stay in scope. Files with `import`s can't be analyzed as a whole: select the function and trace the selection instead.
- **Arguments must be literals** (numbers, strings, arrays, objects, ...). There is no way yet to pass a `Map`, a `Set` or a class instance.
- A `Map` or `Set` nested inside a plain object is shown as `{}`.
- JavaScript and TypeScript only.
- Editing the file clears the line highlight until you re-run, because line numbers would no longer match.

## Develop

```bash
npm install
npm run typecheck
npm run build      # dist/extension.js, dist/webview.js, dist/worker.js
npm run package    # builds a .vsix
```

Press F5 (**Run Extension**) to open a development window on `samples/`: five LeetCode-style functions, each with good arguments listed in its header comment.

## Thanks 💜

Ghosttrace's analyzer, instrumenting transformer and tracing worker come from **[Recursive](https://github.com/oilater/recursive)** by Seonghyeon Kim (MIT), the open-source visualizer that made this possible. Thank you! Full license text in `THIRD_PARTY_NOTICES.md`.
