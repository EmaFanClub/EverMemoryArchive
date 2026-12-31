import { readFileSync } from "node:fs";

// Build-time only. Both Room and the standalone importer use this same banner.
export function notices(...names) {
  return names
    .map((name) => {
      const file = name === "rxjs" ? "LICENSE.txt" : "LICENSE";
      const text = readFileSync(new URL(`./node_modules/${name}/${file}`, import.meta.url), "utf8");
      return `/*! ${name}\n${text}\n*/`;
    })
    .join("\n");
}

// Three vendors fflate 0.8.2 with only a link to its MIT license.
export const acquireNotices =
  notices("three", "modern-tar") +
  `
/*! fflate 0.8.2
MIT License

Copyright (c) 2023 Arjun Barrett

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
*/`;
