import expect from "expect";
import { Config } from "../src/Config";
import { FileMatcher } from "../src/FileMatcher";
import { findBreachesInText } from "../src/findBreachesInText";
import { Match } from "../src/match";
import { Policy } from "../src/Policy";

const inline = (search = "console.log") =>
  new Policy("No console.log", "desc", "**/*.ts", [search], 0, undefined, false, { id: "no-console", mode: "inline-comment" });

const matchesOf = (policy: Policy, text: string) => {
  const found: Match[] = [];
  policy.processFile(new FileMatcher("a.ts", text), (m) => found.push(m));
  return found.map((m) => m.startLineNumber);
};

describe("inline-comment mode", () => {
  it("honours ignore-next-line on the line above and ignore-line on the same line", () => {
    const text = [
      "console.log(1);",
      "// diffjam-ignore-next-line no-console",
      "console.log(2);",
      "console.log(3); // diffjam-ignore-line no-console",
      "console.log(4);",
    ].join("\n");
    expect(matchesOf(inline(), text)).toEqual([0, 4]);
  });

  it("only suppresses the line directly below a next-line comment", () => {
    expect(matchesOf(inline(), "// diffjam-ignore-next-line no-console\n\nconsole.log(1);")).toEqual([2]);
  });

  it("does not confuse the two directives", () => {
    expect(matchesOf(inline(), "console.log(1); // diffjam-ignore-next-line no-console\nx")).toEqual([0]);
  });

  it("matches ids exactly, accepts a list, and leaves comment closers and reasons alone", () => {
    expect(matchesOf(inline(), "// diffjam-ignore-next-line no-console-extra\nconsole.log(1);")).toEqual([1]);
    expect(matchesOf(inline(), "/* diffjam-ignore-next-line other, no-console */\nconsole.log(1);")).toEqual([]);
    expect(matchesOf(inline(), "{/* diffjam-ignore-next-line no-console*/}\nconsole.log(1);")).toEqual([]);
    expect(matchesOf(inline(), "// diffjam-ignore-next-line no-console -- legacy CLI\nconsole.log(1);")).toEqual([]);
  });

  it("ignores comments entirely in counts mode, so existing baselines are unchanged", () => {
    const counts = new Policy("No console.log", "desc", "**/*.ts", ["console.log"], 5, undefined, false, { id: "no-console" });
    expect(matchesOf(counts, "// diffjam-ignore-next-line no-console\nconsole.log(1);")).toEqual([1]);
  });

  it("tolerates zero unsuppressed matches regardless of baseline, and is never cinchable", () => {
    const policy = inline();
    policy.baseline = 10;
    expect(policy.isCountAcceptable([])).toEqual(true);
    expect(policy.isCountAcceptable([{} as Match])).toEqual(false);
    expect(policy.isCountCinchable([])).toEqual(false);
  });

  it("is applied by findBreachesInText too, so the editor agrees with the CLI", () => {
    const conf = new Config({ "No console.log": inline() }, "x.yaml");
    const gitignore = { isIgnored: () => false } as any;
    expect(findBreachesInText("a.ts", "// diffjam-ignore-next-line no-console\nconsole.log(1);\nconsole.log(2);", conf, gitignore).map((b) => b.startLineNumber)).toEqual([2]);
  });

  describe("config", () => {
    it("reads mode and id, and no longer requires a baseline", () => {
      const policy = Policy.fromJson("p", { description: "d", filePattern: "*.ts", search: "x", id: "p-1", mode: "inline-comment" });
      expect(policy.mode).toEqual("inline-comment");
      expect(policy.toJson()).toEqual({ description: "d", filePattern: "*.ts", search: "x", id: "p-1", mode: "inline-comment" });
    });

    it("keeps counts as the default and round-trips an existing policy untouched", () => {
      const json = { description: "d", filePattern: "*.ts", search: "x", baseline: 3 };
      expect(Policy.fromJson("p", json).toJson()).toEqual(json);
    });

    it("rejects an unknown mode, inline-comment without an id, and an id that can't sit in a comment", () => {
      const base = { description: "d", filePattern: "*.ts", search: "x" };
      expect(() => Policy.fromJson("p", { ...base, mode: "nope" })).toThrow(/mode must be one of/);
      expect(() => Policy.fromJson("p", { ...base, mode: "inline-comment" })).toThrow(/requires an id/);
      expect(() => Policy.fromJson("p", { ...base, baseline: 0, id: "has space" })).toThrow(/id must match/);
      expect(() => Policy.fromJson("p", base)).toThrow(/baseline is required/);
    });

    it("finds a policy by id as well as by name", () => {
      const conf = new Config({ "No console.log": inline() }, "x.yaml");
      expect(conf.getPolicyByNameOrId("no-console")!.name).toEqual("No console.log");
      expect(conf.getPolicyByNameOrId("No console.log")!.id).toEqual("no-console");
    });
  });
});
