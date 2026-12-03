/*
  Finds matches for a given set of `needles` to search for, calling `onMatch`
  for each match found.

  The `needles` has a primary regex with the global and multiline flags, so
  we cycle through each of its matches using `.exec`. Any other regexes in 
  the `needles` are used to further filter whether the first line matched in 
  meets other terms.

  If this is indeed a match, we compute the line number and column number as 
  well as format the match for display.
*/
import chalk from "chalk";
import { findLastIndex, last } from "lodash";
import { Match } from "./match";
import { Needles } from "./Policy";

const newLineRegExp = new RegExp("\n", "gm");

// `diffjam-ignore-line a, b` / `diffjam-ignore-next-line a`. The ids end at the first character
// that can't be in one, so a closing `*/`, `-->` or a trailing `-- reason` is left alone.
const ignoreDirective = /diffjam-ignore-(line|next-line)\s+([A-Za-z0-9][A-Za-z0-9_.-]*(?:\s*,\s*[A-Za-z0-9][A-Za-z0-9_.-]*)*)/g;

export class FileMatcher {
  private newLineIndexes: number[] = [];

  constructor(public path: string, public contents: string) {
    let newLineRegExpMatch: RegExpExecArray | null;
    while ((newLineRegExpMatch = newLineRegExp.exec(contents))) {
      this.newLineIndexes.push(newLineRegExpMatch.index);
    }
  }

  // 0-indexed, without the trailing newline.
  lineText(lineNumber: number): string | undefined {
    if (lineNumber < 0 || lineNumber > this.newLineIndexes.length) return undefined;
    const start = lineNumber === 0 ? 0 : this.newLineIndexes[lineNumber - 1] + 1;
    const end = lineNumber < this.newLineIndexes.length ? this.newLineIndexes[lineNumber] : this.contents.length;
    return this.contents.substring(start, end);
  }

  // A match is suppressed by a `diffjam-ignore-line <id>` on the line it starts on,
  // or a `diffjam-ignore-next-line <id>` on the line above it.
  isSuppressed(match: Match, policyId: string): boolean {
    return (
      lineIgnores(this.lineText(match.startLineNumber), "line", policyId) ||
      lineIgnores(this.lineText(match.startLineNumber - 1), "next-line", policyId)
    );
  }

  findMatches(needles: Needles, onMatch: (match: Match) => void) {
    let regexMatch: RegExpExecArray | null;
    while (regexMatch = needles.regex.exec(this.contents)) {
      const found = regexMatch[0];
      const foundStartIndex = regexMatch.index;
      const foundLength = found.length;
      const foundEndIndex = foundStartIndex + foundLength;

      const startLineNumber = this.newLineIndexes.length && (
        foundStartIndex > last(this.newLineIndexes)!
          ? this.newLineIndexes.length
          : this.newLineIndexes.findIndex((index) => index > foundStartIndex)
      )

      const startLineIndex = startLineNumber === 0 ? 0 : this.newLineIndexes[startLineNumber - 1] + 1;
      const startLineEndsIndex = this.newLineIndexes[startLineNumber];

      const foundOnStartLine = foundEndIndex > startLineEndsIndex ? this.contents.substring(foundStartIndex, startLineEndsIndex) : found;
      const beforeInSameLine = this.contents.substring(startLineIndex, foundStartIndex);
      const afterInSameLine = foundEndIndex > startLineEndsIndex ? "" : this.contents.substring(foundStartIndex + foundLength, this.newLineIndexes[startLineNumber] || this.contents.length);

      const startWholeLine = beforeInSameLine + foundOnStartLine + afterInSameLine;

      if (needles.negative.some(term => startWholeLine.includes(term))) {
        continue;
      }
      if (!needles.positive.every(term => startWholeLine.includes(term))) {
        continue;
      }
      if (!needles.otherRegexes.every(term => term.test(startWholeLine))) {
        continue;
      }

      const endLineNumber = this.newLineIndexes.length && (
        1 + findLastIndex(this.newLineIndexes, (index) => index < foundEndIndex)
      );

      const endLineIndex = endLineNumber === 0 ? 0 : this.newLineIndexes[endLineNumber - 1] + 1;

      const startColumn = foundStartIndex - startLineIndex;
      const endColumn = foundEndIndex - endLineIndex;

      const startWholeLineFormatted = beforeInSameLine + chalk.bold(foundOnStartLine) + afterInSameLine;
      const breachPath = `${this.path}(${startLineNumber + 1}:${startColumn + 1})`;

      onMatch({
        startLineNumber,
        endLineNumber,
        startColumn,
        endColumn,
        found,
        startWholeLine,
        startWholeLineFormatted,
        breachPath,
        path: this.path,
      });
    }
  }
}

export function findMatches(fileContents: string, needles: Needles) {
  const fileMatcher = new FileMatcher("", fileContents);
  const matches: Match[] = [];
  fileMatcher.findMatches(needles, (match) => matches.push(match));
  return matches;
}

function lineIgnores(line: string | undefined, kind: "line" | "next-line", policyId: string): boolean {
  if (!line || !line.includes("diffjam-ignore-")) return false;
  ignoreDirective.lastIndex = 0;
  let directive: RegExpExecArray | null;
  while ((directive = ignoreDirective.exec(line))) {
    if (directive[1] !== kind) continue;
    if (directive[2].split(",").some((id: string) => id.trim() === policyId)) return true;
  }
  return false;
}
