# diffjam

Diffjam is a command-line utility for documenting, tracking, and discouraging bad patterns in your codebase.

Diffjam allows you to create "policies" -- rules you want to enforce across your codebase. For example, if you wanted to prevent calls to `console.log` in your frontend you might define a configuration file

```yaml
policies:
  No console.log calls on frontend:
    baseline: 0
    description: Do not call console.log on the frontend
    filePattern: frontend/**/*.*
    hiddenFromOutput: false
    search:
      - regex:console.log\\(.*\\)
```

and run `yarn diffjam check` to enforce the policy

```
$ yarn diffjam check

searching for policy violations: [====================] 100% 0.0s
❌️ No console.log: 1 (expected 0 or fewer)
Violation:
src/effects/useQuota.tsx:8 -       console.log('abc');
 Do not call console.log on the frontend

❌️ Check failed.
Done in 519 ms.
error Command failed with exit code 1.
```

You tell diffjam how to count occurrences of violations of the policies
by providing strings to search for like `TODO`, and then diffjam counts instances of TODO in the codebase.
It can also be used in a githook to prevent new cases of a bad pattern.

Adherence to the policies isn't all-or-nothing. Diffjam can be used in builds to track the number of
violations over time and help you burn them down, or it can track the
number of good patterns and help you increase that number of over time.

## Per-occurrence exceptions: `mode: inline-comment`

A `baseline` is one shared number, so it does not survive concurrent branches: two PRs that each bump a policy from 0 to 2 merge cleanly into `baseline: 2` with 4 violations, and the main branch fails. It also leaves slack behind when a violation is fixed and nobody runs `cinch`, which the next new violation silently fills.

A policy can instead opt into `mode: inline-comment`. It needs an `id` and has no `baseline`; every match fails unless a comment next to it names the policy:

```yaml
policies:
  No console.log calls on frontend:
    id: no-console-log
    mode: inline-comment
    description: Do not call console.log on the frontend
    filePattern: frontend/**/*.*
    search:
      - regex:console.log\\(.*\\)
```

```ts
// diffjam-ignore-next-line no-console-log
console.log("allowed: the line above names the policy");

console.log("also allowed"); // diffjam-ignore-line no-console-log -- an optional reason
```

One comment can name several policies (`diffjam-ignore-next-line id-a, id-b`). The exception travels with its code, so concurrent branches merge correctly and a fixed violation takes its exception with it. Policies without `mode` keep the default `counts` behaviour, so a config can migrate one policy at a time:

1. `diffjam list <policy name or id>` prints every current match as `path:line:col<TAB>line`, uncapped.
2. Add an ignore comment above each one.
3. Set `id` and `mode: inline-comment` and drop `baseline`, in the same change.

## Installing

- `yarn add diffjam --dev`

## Running

- `yarn run diffjam`

## non-interactive commands

- `diffjam init`: creates a new configuration file with an example policy.
- `diffjam add` : add a new policy to your configuration file.
- `diffjam count` : see the current values for all quests.

- `diffjam cinch` : Change the baselines to strictest passable valuable for the code.
- `diffjam check` : Same as `count`, but it exits with a code of 1 if the counts aren't good enough for the baselines.
- `diffjam modify [name]` : Interactively modify the policy with a given name
- `diffjam remove [name]` : Removes the policy with a given name from your configuration file
- `diffjam list <name or id>` : Prints every match of one policy, one per line, with no cap

### using an alernative configuration file

diffjam uses diffjam.yaml as the default config file. To use another, specify it with the `--config` flag for any command
`diffjam [command] --config=alternate-config.yaml`

## Development

The development README is [here](devREADME.md).
