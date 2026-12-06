# Third-party notices

Ghosttrace stands on the shoulders of open-source work. Thank you! 💜

## Recursive

The tracing engine in `src/engine/**` (analyzer, AST transformer and tracing worker) is derived from
**Recursive** by Seonghyeon Kim: https://github.com/oilater/recursive

Changes made here: bundled for offline use in a VS Code webview, whole-file analysis with entry-function
selection, `Map`/`Set` values captured as tagged JSON instead of `{}`.

```
MIT License

Copyright (c) 2026 Seonghyeon Kim

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Runtime libraries

[acorn](https://github.com/acornjs/acorn) and acorn-walk (MIT), [astring](https://github.com/davidbonnet/astring) (MIT),
[sucrase](https://github.com/alangpierce/sucrase) (MIT). Their licenses ship with their packages.
