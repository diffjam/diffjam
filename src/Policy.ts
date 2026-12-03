import cluster from "cluster";
import { isBoolean, isNumber, isString, partition } from "lodash";
import mm from 'micromatch';
import { FileMatcher } from "./FileMatcher";
import { hasProp } from "./hasProp";
import { Match } from "./match";

const regexPrefix = "regex:";
const inversePrefix = "-:";

export type Needles = {
  regex: RegExp;
  otherRegexes: RegExp[];
  positive: string[];
  negative: string[];
}
// `counts` (the default) tolerates up to `baseline` matches. `inline-comment` tolerates none,
// except those suppressed by a `diffjam-ignore-line <id>` / `diffjam-ignore-next-line <id>`
// comment. A shared count can't survive concurrent branches: two PRs that each bump 0 -> 2
// merge cleanly into a baseline of 2 with 4 matches. An exception that lives next to its code
// merges with it.
export const POLICY_MODES = ["counts", "inline-comment"] as const;
export type PolicyMode = typeof POLICY_MODES[number];

// The id is what an ignore comment names, so it has to survive being written in a comment
// in any language: no spaces, and no characters that end a comment.
const policyIdPattern = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;

export interface PolicyOptions {
  id?: string;
  mode?: PolicyMode;
}

export interface PolicyJson {
  description: string;
  filePattern: string | string[];
  ignoreFilePatterns?: string[];
  search: string | string[];
  baseline?: number;
  hiddenFromOutput?: boolean;
  id?: string;
  mode?: PolicyMode;
}

const escapeStringRegexp = (str: string) =>
  str
    .replace(/[|\\{}()[\]^$+*?.]/g, "\\$&")
    .replace(/-/g, "\\x2d");


export class Policy {
  public ran: boolean = false;
  public needles: Needles
  public ignoreFilePatterns: undefined | string[];
  public filePattern: string[]
  public search: string[]
  public id: string | undefined
  public mode: PolicyMode

  constructor(
    public name: string,
    public description: string,
    filePattern: string | string[],
    search: string | string[],
    public baseline: number,
    ignoreFilePatterns?: string | string[],
    public hiddenFromOutput: boolean = false,
    options: PolicyOptions = {},
  ) {
    this.id = options.id;
    this.mode = options.mode || "counts";
    if (this.id !== undefined && !policyIdPattern.test(this.id)) {
      throw new Error(`Error in policy (${name}): id must match ${policyIdPattern}`);
    }
    if (this.mode === "inline-comment" && !this.id) {
      throw new Error(`Error in policy (${name}): mode inline-comment requires an id, so comments can name the policy`);
    }
    this.search = Array.isArray(search) ? search : [search];
    this.filePattern = Array.isArray(filePattern) ? filePattern : [filePattern];
    
    try {
      this.needles = Policy.searchConfigToNeedles(this.search);
    } catch (err) {
      if (err instanceof Error) {
        throw new Error(`Error in policy (${name}): ${err.message}`);
      } else {
        throw new Error(`Error in policy (${name})`);
      }
    }

    if (ignoreFilePatterns && ignoreFilePatterns.length) {
      if (!Array.isArray(ignoreFilePatterns)) {
        this.ignoreFilePatterns = [ignoreFilePatterns];
      } else {
        this.ignoreFilePatterns = ignoreFilePatterns;
      }
    }
  }

  toJson(): PolicyJson {
    const json: PolicyJson = {
      description: this.description,
      filePattern: this.filePattern.length === 1 ? this.filePattern[0] : this.filePattern,
      search: this.search.length === 1 ? this.search[0] : this.search,
    };
    if (this.mode === "counts") json.baseline = this.baseline;
    if (this.id) json.id = this.id;
    if (this.mode !== "counts") json.mode = this.mode;
    if (this.hiddenFromOutput) json.hiddenFromOutput = this.hiddenFromOutput;
    if (this.ignoreFilePatterns) json.ignoreFilePatterns = this.ignoreFilePatterns;
    return json
  }

  // `mm.any` recompiles its globs on every call, which dominates the runtime on large repos
  // (every file is checked against every policy), so compile them once and reuse the matchers.
  private fileMatchers?: {
    filePattern: string[];
    ignoreFilePatterns: string[] | undefined;
    include: Array<(filePath: string) => boolean>;
    ignore: Array<(filePath: string) => boolean>;
  };

  private getFileMatchers() {
    const cached = this.fileMatchers;
    if (cached && cached.filePattern === this.filePattern && cached.ignoreFilePatterns === this.ignoreFilePatterns) {
      return cached;
    }
    return this.fileMatchers = {
      filePattern: this.filePattern,
      ignoreFilePatterns: this.ignoreFilePatterns,
      include: this.filePattern.map(pattern => mm.matcher(pattern)),
      ignore: (this.ignoreFilePatterns || []).map(pattern => mm.matcher(pattern)),
    };
  }

  isFileUnderPolicy(filePath: string): boolean {
    const { include, ignore } = this.getFileMatchers();
    return include.some(isIncluded => isIncluded(filePath)) &&
      !ignore.some(isIgnored => isIgnored(filePath));
  }

  get isInlineCommentMode(): boolean {
    return this.mode === "inline-comment";
  }

  processFile(file: FileMatcher, onMatch: (match: Match, policy: this) => void): void {
    if (!this.isFileUnderPolicy(file.path)) return;
    return file.findMatches(this.needles, match => {
      if (this.isInlineCommentMode && file.isSuppressed(match, this.id!)) return;
      onMatch(match, this);
    });
  }

  // In inline-comment mode the allowance is always zero: every tolerated match carries its own comment.
  get allowedCount(): number {
    return this.isInlineCommentMode ? 0 : this.baseline;
  }

  isCountAcceptable(matches: Match[]): boolean {
    return matches.length <= this.allowedCount;
  }

  isCountCinchable(matches: Match[]): boolean {
    return !this.isInlineCommentMode && matches.length < this.baseline;
  }

  // Converts array of `search` strings to a `Needles` object. This will include a regex to search for
  // but also includes other search terms that may be used that will determine if we either include or exclude
  // a match.
  static searchConfigToNeedles(search: string[]): Needles {
    const [inverseTerms, positiveTerms] = partition(search, term => term.startsWith(inversePrefix));
    const [regexTerms, simplePositiveTerms] = partition(positiveTerms, term => term.startsWith(regexPrefix));

    if (regexTerms.length) {
      if (inverseTerms.length) {
        throw new Error(`regex search terms (${regexTerms[0]}) cannot be combined with inverse search terms (${inverseTerms[0]})`);
      }
    } else if (!simplePositiveTerms.length) {
      throw new Error(`no positive search terms found`);
    }

    const [firstRegexTerm, ...otherRegexTerms] = regexTerms.map(term => term.slice(regexPrefix.length));

    const positive = simplePositiveTerms.map(escapeStringRegexp);

    return {
      regex: new RegExp(firstRegexTerm || positive.shift()!, "gm"),
      negative: inverseTerms.map(term => term.slice(inversePrefix.length)),
      positive,
      otherRegexes: otherRegexTerms.map(term => new RegExp(term)),
    };
  }

  static fromJson(name: string, obj: any): Policy {
    try {
      if (!obj) {
        throw new Error("input was empty");
      }

      if (hasProp(obj, "mode") && !POLICY_MODES.includes(obj.mode)) {
        throw new Error(`mode must be one of: ${POLICY_MODES.join(", ")}`);
      }
      const mode: PolicyMode = obj.mode || "counts";
      if (hasProp(obj, "id") && !isString(obj.id)) {
        throw new Error("id must be a string");
      }
      if (mode === "counts" && !hasProp(obj, "baseline")) {
        throw new Error("baseline is required");
      }
      if (hasProp(obj, "baseline") && !isNumber(obj.baseline)) {
        throw new Error("baseline must be a number");
      }
      if (!hasProp(obj, "search")) {
        throw new Error("search is required");
      }
      if (!(isString(obj.search) || (Array.isArray(obj.search) && obj.search.every(isString)))) {
        throw new Error("search must be a string or an array of strings");
      }
      if (!(isString(obj.filePattern) || (Array.isArray(obj.filePattern) && obj.filePattern.every(isString)))) {
        throw new Error("filePattern must be a string or an array of strings");
      }
      if (!hasProp(obj, "description")) {
        throw new Error("description is required");
      }
      if (!isString(obj.description)) {
        throw new Error("description must be a string");
      }
      if (hasProp(obj, "hiddenFromOutput") && !isBoolean(obj.hiddenFromOutput)) {
        throw new Error("hiddenFromOutput must be a boolean");
      }

      return new Policy(
        name,
        obj.description,
        obj.filePattern,
        obj.search,
        hasProp(obj, "baseline") ? obj.baseline : 0,
        obj.ignoreFilePatterns,
        Boolean(obj.hiddenFromOutput),
        { id: obj.id, mode },
      );
    } catch (err) {
      if (err instanceof Error) {
        throw new Error(`Error in policy (${name}): ${err.message}`);
      } else {
        throw new Error(`Error in policy (${name})`);
      }
    }
  }
}
