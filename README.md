# maitre-cli

Run several Claude Code agents as a crew from your terminal, and switch Claude accounts when one runs out.

You work in one Claude Code session, the **chef**. It (or you) starts **commis**: headless `claude -p` sessions, each in its own git worktree, that report back when they are done. No tmux, no browser, no runtime dependencies.

```
╭─ maitre crew · 1 chef · 5 commis · 2 needs you ──────────────────────────────╮
│    room               state                           account  model   age   │
│  ▾ ▲ shop             5 crew · 2 needs you            work     -       12m   │
│    ├─● shop-patch     working (Edit)                  work     -       4m    │
│    ├─▲ shop-pricing   asks: Postgres or SQLite?       work     -       6m    │
│    ├─☾ shop-docs      napping: uncommitted changes (… work     haiku   11m   │
│    ├─✦ shop-tests     reported, archives in 8m        backup   sonnet  9m    │
│    ╰─✘ shop-search    failed (usage): You've hit you… work     -       5m    │
╰──────────────────────────────────────────────────────────────────────────────╯
```

## Install

Needs Node 20 or newer, git and [Claude Code](https://claude.com/claude-code). `gh` is optional and used to check for open pull requests.

```sh
git clone https://github.com/danielrdg/maitre-cli.git
cd maitre-cli
npm install
npm link
```

This installs `maitre-cli` and the short alias `mtc`.

## Quick start

In a git repository:

```sh
maitre-cli claude
```

That is Claude Code as usual, registered as a chef. Ask it to delegate something, or start a commis yourself from another terminal:

```sh
maitre-cli crew spawn tests --chef my-repo --brief "Add tests for the cart total"
maitre-cli crew --watch
```

The chef's name is the folder name unless you pass `--room`. Only `maitre-cli claude` creates a chef.

## Several repositories

Keep your clones in one folder? Open the chef there:

```sh
cd ~/code
maitre-cli claude
```

The chef is told which repositories the folder holds (its subfolders and theirs, extra worktrees of a clone left out). Ask for the work by name, such as "fix the login in api and update the button in web", and it starts a commis in each. By hand, `--repo` takes a folder name or a path:

```sh
maitre-cli crew spawn login --chef code --repo api --brief "Fix the login redirect"
```

When a chef has commis in more than one repository, the tree shows which one each is in.

## Voice

`maitre-cli claude` is Claude Code, so its [voice dictation](https://code.claude.com/docs/en/voice-dictation) works: type `/voice`, then hold Space and talk. Set your language in `/config`. It needs a claude.ai login and a local microphone.

Dictation often gets names wrong, especially English ones said in another language. The text in the prompt stays as it was heard, but the chef is told to read an odd word as the term it sounds like. When you correct it ("I said maitre-cli"), it saves the word, and later sessions start knowing it. The list is shared by all your accounts:

```sh
maitre-cli vocab                              # what it has learned
maitre-cli vocab add "my tricly" "maitre-cli"
maitre-cli vocab remove "my tricly"
```

## The brigade

A commis is not one session. Its task passes through stations, each a separate Claude session with its own model and its own instructions:

| Station | Default model | What it does |
|---|---|---|
| sous-chef | `opus`, effort high | Reads the code and writes the plan. Cannot edit files |
| passe (plan) | `fable`, effort high | Challenges the plan before any code exists, and writes down the cases it will test the result with |
| cuisinier | `sonnet` | Does the work and commits. Sends searches to the plongeur, a `haiku` subagent |
| passe (work) | same session as above | Runs its cases, the plan's checks and the tests, then approves or sends the work back |

The cuisinier fixes what the pass sent back and the pass looks again, up to `rounds` reviews (3). The report then says whether the work was approved, and what is still open if it was not. A plan the pass objects to is revised once.

Four rules are enforced by `maitre-cli`, not left to the prompts:

- The pass's test cases are held back. They are written before the code and never shown to the sous-chef or the cuisinier, so the work cannot be shaped to pass them. The cuisinier only learns of a case that failed.
- Only a last line of `VERDICT: APPROVED` approves. A review with no verdict counts as sent back.
- A pass that sent work back cannot just approve the fix. It has to name, for each mistake, the file whose check now fails if the mistake returns, and `maitre-cli` compares that file with the commits (see Rules from mistakes).
- The sous-chef and the pass run without `Edit` and `Write`. The pass may still start the repository's interpreter for its cases (see Tests).

Watch them talk while they work:

```sh
maitre-cli crew talk shop-discount     # one commis, live until it finishes
maitre-cli crew talk                   # every open commis
```

`crew --watch` also shows the last thing said in the selected room. A question from any station stops the brigade until you `crew answer`. A follow-up to a finished brigade goes to the cuisinier and through the pass again.

Each role is a markdown file in [`roles/`](roles). A file with the same name in the `roles` folder of the config directory replaces it. Models, effort and rounds are in `crew.brigade` (see Configuration). `crew spawn --solo` uses a single session, and `"enabled": false` makes that the default.

A brigade costs several sessions per task, two of them on the most expensive models. `crew show <room>` says what each station cost, and `crew` has a cost column in a terminal 90 columns wide or more. The figures are the ones Claude Code reports, at API prices, also on a subscription.

### The second review (off by default)

After the pass approves, and only then, the `inspecteur` can read the work once more. It is the Codex CLI, a model from another vendor, which makes other mistakes than a Claude model reviewing Claude. It is off until you turn it on for a repository (see Configuration), because **it sends the diff of the work to OpenAI**.

- It gets the task, the plan and the committed diff as text, and answers with objections as JSON. Each has a file and line, the problem, and evidence: an input and the wrong result. Codex runs in a read-only sandbox, started from a minimal environment. Your Claude login and `OPENAI_API_KEY` are not passed on; Codex finds its own login in `CODEX_HOME`.
- The objections go to the cuisinier, once. For each id it fixes it, with a check that fails without the fix, or contests it with evidence. Then Codex judges the reply and gives each objection a final status: `fixed`, `withdrawn` or `open`. A task has one reply and at most two Codex calls, also across a restart of the supervisor.
- If the cuisinier changed the work, the pass confirms the new state before the report. That confirmation does not start another second review.
- What is still `open` is in the report for you to decide. It never turns an approval into a refusal. If Codex cannot run (not installed, not logged in, usage limit, timeout, an answer that is not valid), the review is skipped and the report says so in one line. The pass's approval stands.
- Rooms started by `improve`, `--solo` rooms and follow-ups get none. A follow-up report says that the review covered the work before the follow-up.
- Its tokens are recorded in the room (`second.usage`) and written in the report. They are never added to the dollars, which are Claude's.

The held-back cases are also kept in the room's record. A pass that has to start a new conversation, after a move to another account, is given them again. No other station is.

## Rules from mistakes

A mistake found in code the crew wrote becomes a check in that repository, so that the same mistake fails by itself the next time.

- When the pass sends work back, the cuisinier also adds a check that fails on the code as it was: a test, a lint rule, a type, or something the project's CI runs.
- To approve, the pass lists each mistake with the file that holds its check, or the reason no machine can check it. If the list is missing, or names a file the work does not touch, the pass is asked once more. What is still owed then is written in the report.
- The list is kept per repository in `rules.json`, next to `config.json`. Every later commis in that repository gets it in its brief.

Some mistakes are conventions of the repository that no machine can check: a name, a place, something not to do. When the pass lists one as `none: convention, in <AGENTS.md>`, the work also adds one short line to the `AGENTS.md` nearest to the code it touches, if the repository has one and it does not say that already. A mistake that has a check does not go to `AGENTS.md`. A generated `AGENTS.md`, or one that only points elsewhere, is followed to its source. This is in the role files only: maitre-cli does not check it, and it has no code for it.

For a mistake found outside a brigade, in a review, in CI or by you, the chef session is told to add the check and save it. By hand:

```sh
maitre-cli rule                                        # the list for this repository
maitre-cli rule add "never print a label on the line of a command" --guard test/map.test.mjs
maitre-cli rule remove 3
```

Without `--guard` a mistake is kept as one that nothing checks yet; saving it again with `--guard` settles it. `--repo <name>` picks another repository.

`maitre-cli` confirms that the named file is part of the work. Whether its check really catches the mistake is the pass's judgement. A `--solo` commis gets the list but has no pass to hold it to this.

## Improving itself

maitre-cli writes down, in code and not by asking a model, each time it got in the way:

- a turn that failed after its retries (the kind and the text);
- a stall;
- a brigade that ended NOT approved;
- an approval that still owed its GUARDS after the pass was asked;
- a tool call that permissions denied (the `permission_denials` of Claude Code's `result` event);
- a commis that stopped to ask because its worktree has no installed dependencies (a question that mentions `npm ci`, `node_modules` or a missing install).

Usage limits, credits and sign-in failures are left out: they are about your accounts, not about maitre-cli.

The records are grouped by a signature with no path, id, number, time or name in it, for example `denied:Bash:curl`, `not-approved` or `failed:throttled:api error: request rejected (<n>)`. A command line gives only its program name, and only when that is a plain word. Each group keeps a count, the first and last time, the latest rooms and one short sample.

`friction.json` is in the state directory, next to the rooms. The samples can hold text from private repositories, so the file never leaves your machine.

```sh
maitre-cli improve        # the groups, most frequent first, and what was already tried for each
```

### Starting a fix

```sh
maitre-cli improve run        # a brigade on maitre-cli's own clone, for the most frequent group not tried yet
maitre-cli improve run 2      # for group 2 of the list
```

The brigade works on the clone maitre-cli runs from, branched from an up-to-date `origin/main` in its own worktree. Your checkout is not touched: its branch, commits and files stay as they are. If maitre-cli does not run from a git clone with a remote, the command says so and stops. The clone needs `npm ci` first, because the worktree uses its `node_modules`.

The brief names the signature, the count and the sample, and tells the brigade to confirm the defect with a failing test first. If it is not a defect of maitre-cli, the brigade changes nothing and says why. It is told that the failure happened in other work, and that no code, test or commit may carry the sample or a room name.

- One improvement is open at a time.
- A group is tried once. It comes back only if it happened again after its fix was merged.
- `improve run` uses `--chef <room>`, or `MAITRE_CLI_ROOM` inside a chef session, like `crew spawn`.

### Shipping it

```sh
maitre-cli improve ship <room>
```

It refuses, before running `git push` or `gh`, unless the pass approved the work, the worktree is clean, nothing was committed after the approval, and every mistake has its check or a stated reason. It also refuses when a commit message or an added line mentions a room of the group or repeats a stretch of its sample. Then it pushes the approved commit to a new branch, opens a pull request with `gh`, waits for CI, and merges only when every gate holds. Otherwise the pull request stays open and the output names the gate that failed. Running it again reuses the pull request. A pull request you merged by hand is recorded the next time you run `ship` for that room.

The pull request title and body, and the squash commit, carry only the public part of the signature and the count. For a `failed` or `stalled` group that is the kind, such as `failed:error`, without the text of the message. They never carry the sample or a room name.

The gates, all checked in code (`src/gates.ts`):

1. `improve.merge` is `true` in `config.json`. The default is `false`: with it off, `ship` opens the pull request and stops, without waiting for CI.
2. Every CI check finished and succeeded, and there is at least one. Pending, failed, skipped and unknown all stop it.
3. The head commit on GitHub is the one the pass approved. The merge also passes `--match-head-commit`, so a push that arrives meanwhile is refused by GitHub.
4. The pull request has no unresolved review thread. More than 100 threads, or a failed read, count as unresolved.
5. The change touches none of the protected files, whether it adds, changes, renames or deletes them.

The protected files always wait for you: `src/checks.ts`, `supervisor.ts`, `brigade.ts`, `crew.ts`, `chef.ts`, `git.ts`, `config.ts`, `accounts.ts`, `account-cli.ts`, `mcp.ts`, `proc.ts`, `codex.ts`, `gates.ts`, `improve.ts`, `rooms.ts`, `rules.ts`, `friction.ts`, `store.ts` and `cli.ts` in `src/`, the tests of the gates, `improve`, the friction log and the rules, `tsconfig.json`, everything under `roles/`, `.github/`, `.claude/`, `scripts/` and `bin/`, `.mcp.json`, and every `package.json` and `package-lock.json`. The list is in `src/gates.ts`, which is on it.

It never force-pushes, never uses `--admin`, `--auto` or `--no-verify`, never deletes the remote branch and never edits `config.json`. After a merge it fast-forwards the clone and builds it, but only when the clone is on `main` with a clean tree. Otherwise it prints what to run.

### Automatic mode

Off by default. With `"improve": { "auto": true }`:

- When a chef session opens, it starts `improve run` in the background if a group not yet tried has happened at least `improve.threshold` times (default 3) and no improvement is open.
- When the supervisor of an improvement reports an approved fix, it runs `improve ship` for that room in a separate process, because waiting for CI inside the supervisor would stop its heartbeat.
- `improve.weekly` (default 1) is the most improvements started in seven days, because each one costs several sessions. The `improve run` you start by hand count toward the week but are never refused by it. `0` turns automatic starts off.
- Nothing here can keep a session from opening: failures go to `logs/improve.log` in the state directory. Merging still needs `improve.merge`.

Limits:

- Whole files are protected, so a fix in `supervisor.ts`, `brigade.ts`, `crew.ts` or `git.ts` always waits for you. Most fixes will.
- The merge is a squash into `main`.
- CI is waited for up to 45 minutes. After that the pull request stays open.
- The scan for text of the friction log is a heuristic. Text that the fix rewrote in other words passes. Host names and e-mail addresses in a message are not masked in the signature, which is why only its public part may be cited.
- The remote branch is left in place after a merge.
- `gh` must be installed and signed in for `ship`.

## The crew

| Command | What it does |
|---|---|
| `crew` | The tree. `crew --watch` keeps it open: arrows move and fold, `a` archives, `r` relinks, `q` quits |
| `crew spawn <name> --brief "…"` | New commis. Also `--brief-file`, `--repo`, `--model` (the cuisinier's), `--account`, `--chef`, `--solo` |
| `crew talk [<room>]` | What the stations said and did, live. `--no-follow` prints and exits |
| `crew show <room>` | Report, question or error in full, also after the room was archived |
| `crew answer <room> "…"` | Answers a question, or gives a finished commis a follow-up |
| `crew relink <room>` | Restarts a commis that stopped. `--account <name>` moves it to another account |
| `crew adopt <room> --into <chef>` | Gives an orphan a new chef |
| `crew archive <room>` | Removes the worktree, and the branch when nothing would be lost with it. `--discard` drops pending work and keeps the branch |
| `crew prune` | Forgets rooms archived more than `crew.keepDays` days ago. `--days <n>` uses another age |
| `crew doctor` | Ghosts, orphans and failures, each with the command that fixes it. Exits 1 if it finds any |
| `crew news` | What the crew reported, asked or failed at since the chef was last told. The chef session runs it by itself |

| Mark | ASCII | State |
|---|---|---|
| `●` | `*` | working |
| `▲` | `!` | asks you something |
| `✦` | `+` | reported, cooling |
| `☾` | `z` | napping, or a chef whose session is closed |
| `◆` | `o` | starting, or a chef whose session is open |
| `⚠` | `?` | ghost: its supervisor is not running |
| `✘` | `x` | failed or orphan |

**Reports.** A commis runs `maitre-cli crew report "…"` when it is done. If it forgets, its last message becomes the report.

**Questions.** Nobody can answer a prompt inside a headless session. A commis that needs a decision runs `maitre-cli crew ask "…"` and ends its turn; `crew answer` resumes the same session with your reply.

**News.** The chef session is not interrupted while you type or while it works. With your next message it receives a note of what its crew reported, asked or failed at since the last one, each thing once, through a `UserPromptSubmit` hook passed with `--settings`. A commis that was archived in the meantime is included. Set `"news": false` to turn it off; the status line and `crew` show the same.

**Archiving.** Ten minutes after its report (`crew.coolMinutes`), a commis is archived. It stays open, napping, while it has uncommitted files, commits that are neither pushed nor merged into the branch it started from, or an open pull request. If `gh` cannot say whether a pushed branch has a pull request, it stays open too. A chef cannot be archived while it has commis, and a commis cannot start commis.

**Cleaning up.** Archiving also deletes the commis' local branch when every commit on it is somewhere else too: in the commit or the branch it started from, or on a remote. Otherwise the branch stays, and it always stays after `--discard` and with `"keepBranches": true`. Branches on a remote are never deleted. The record, the talk and the log of a room are removed 30 days after it was archived (`crew.keepDays`, `0` keeps them for ever), when a chef opens or when you run `crew prune`. After that, `crew show` no longer finds the room.

**Permissions.** A commis runs with `--permission-mode acceptEdits` and nobody to approve anything else: it can edit files, `git add`, `git commit`, report and ask. Everything else that would prompt is denied.

**Tests.** The pass is told to run the tests, so a commis may also run the test command its repository declares: `npm test` (or `pnpm`, `yarn`, `bun`) when `package.json` has a `test` script, `cargo test`, `go test`, `pytest`, `./gradlew test`, `mvn test` and `make test`, each when its file is there. `crew spawn` says which ones it found. That command runs code from the repository, which the commis can edit, so it is no longer limited to editing files: set `"detectTests": false` in `crew` if you do not want that. In a brigade, the pass may also start the interpreter of what the repository is written in, to execute cases that are in no test file: `node` (or `bun`) with a `package.json`, `python` and `python3`, `go run` and `cargo run`. No other station gets that rule. The pass still has no `Edit` or `Write`, but a script it runs can write files, so that rule is no longer a guarantee that the pass changes nothing: set `"detectRunners": false` to withhold the interpreter.

With no test command found and no rule of your own in `crew.allowedTools`, `crew spawn` warns that the pass can only read the diff.

**Places.** At most `crew.maxActive` commis (4) run Claude at the same time, over all chefs. The others wait, oldest first, and show as `queued`. A commis that asks, fails or reports frees its place. `0` removes the limit.

**Errors that pass.** A turn that ends in a 429, a server error (5xx, overloaded) or a stall is started again in the same session, up to `crew.retries` times (3), after `crew.retrySeconds` (30), then twice that, and so on. A stall is a Claude that printed nothing for `crew.idleMinutes` (20): it is stopped. `0` never stops one. After the last try the commis is failed, as before.

## The terminal

[`terminal/`](terminal) is a terminal application of its own, for Linux, macOS and Windows: tabs of shells and chef
sessions, the crew always visible at the left, and a view for each commis where you read its brigade, answer it,
restart it and archive it, without typing a `crew` command. It is new and has not yet been run on a real display.

```sh
cd terminal
npm install
npm start
```

It has its own dependencies (Electron, xterm.js, node-pty); the CLI still has none at run time. See
[terminal/README.md](terminal/README.md) for the shortcuts, the settings and what is not done.

## Accounts and failover

An account is a Claude Code config directory, selected with `CLAUDE_CONFIG_DIR`.

```sh
maitre-cli account add work --current     # the login you have now, CLAUDE_CONFIG_DIR included
maitre-cli account add backup             # a new, empty config directory
maitre-cli account login backup
maitre-cli account status
```

A new directory starts empty: your settings, `CLAUDE.md` and plugins are not copied into it.

MCP servers are the exception. When Claude starts on another account, `maitre-cli` passes it the user-scope servers of your main one (the `--current` account, or the first in the list) with `--mcp-config`. Nothing is written into Claude Code's own files. Any token in those definitions goes to the other account's sessions too, so keep that in mind if one account is personal and the other is for work. Servers that authenticate with a token in their configuration work right away. Servers you sign in to through the browser need one sign-in per account, with `/mcp`. Connectors added on claude.ai belong to that claude.ai account, and servers added for a single project are not passed on. A commis can only call an MCP tool that `crew.allowedTools` lets it use.

New work goes to the active account (`account use <name>`), then down the list. When a commis hits a usage limit or an empty credit balance, that account is set aside until the reset time Claude reports, or for `failover.retryMinutes` when there is none. Then it is first in line again. The commis that hit it moves to the next free account by itself and carries on in the same worktree. `account reset <name>` clears it by hand. If every account is out, `crew spawn` fails and says why.

Other errors never switch accounts: a plain 429 and an overloaded server are tried again on the account the commis had, and an expired login leaves it failed there.

Claude Code cannot resume a conversation from another config directory, so a commis that moves starts a new session: it gets its task again and reads what is already in the worktree. You can move one by hand with `crew relink <room> --account <name>`. With `"failover": { "enabled": false }`, nothing moves by itself.

Failures are detected only in commis. If your own chef session hits a limit, run `maitre-cli account use backup` and open it again.

For an account with its own directory, `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` and `CLAUDE_CODE_OAUTH_TOKEN` are removed from the environment, because they would override that account's login.

`maitre-cli claude --account backup` opens a session on a specific account. Anything after `--` goes to `claude`.

## Status line

`maitre-cli claude` sets Claude Code's status line for that session, through `--settings`, to show the room, its account and its crew:

```
maître ▸ shop [work] ●▲☾✦✘ 5 crew ▲ 2 needs you
```

Set `"statusLine": false` to keep your own. maitre-cli never edits your Claude settings files.

## Configuration

`config.json` lives in `~/.config/maitre-cli` (or `$XDG_CONFIG_HOME/maitre-cli`) on Linux, `~/Library/Application Support/maitre-cli` on macOS and `%APPDATA%\maitre-cli` on Windows. Every key is optional; an invalid value is ignored with a warning.

```json
{
  "accounts": [{ "name": "work", "current": true }, { "name": "backup" }],
  "active": "work",
  "failover": { "enabled": true, "retryMinutes": 60 },
  "crew": {
    "coolMinutes": 10,
    "permissionMode": "acceptEdits",
    "allowedTools": ["Bash(git add:*)", "Bash(git commit:*)"],
    "detectTests": true,
    "detectRunners": true,
    "maxActive": 4,
    "idleMinutes": 20,
    "retries": 3,
    "retrySeconds": 30,
    "keepBranches": false,
    "keepDays": 30,
    "brigade": {
      "enabled": true,
      "rounds": 3,
      "planReview": true,
      "roles": {
        "sous-chef": { "model": "opus", "effort": "high" },
        "cuisinier": { "model": "sonnet" },
        "passe": { "model": "fable", "effort": "high" },
        "plongeur": { "model": "haiku" }
      },
      "secondReview": { "enabled": false, "repos": [], "timeoutMinutes": 10 }
    }
  },
  "statusLine": true,
  "news": true,
  "improve": { "merge": false, "auto": false, "threshold": 3, "weekly": 1 }
}
```

`crew.brigade.secondReview` turns on the second review. It runs only when `enabled` is `true` **and** the task's repository is in `repos`; an empty list means no repository, and `enabled` with an empty list warns. `model` and `effort` (lowercase letters) are passed to Codex when set, and `timeoutMinutes` (more than 0, at most 120) stops a call that takes too long. A repository is named by its key, the same one the rules from mistakes use: the last two components of `git remote get-url origin` without `.git` (`git@host:owner/name.git` is `owner/name`), or, with no `origin`, the absolute path printed by `git rev-parse --path-format=absolute --git-common-dir`. The host is ignored, so the same `owner/name` on another host, or a path remote that ends the same way, matches too. `MAITRE_CLI_CODEX` overrides how Codex is started, like `MAITRE_CLI_CLAUDE`. On Windows only `codex.exe` is found; a `.cmd` shim counts as not found.

`improve.merge` lets `improve ship` merge by itself when every gate holds. `improve.auto`, `improve.threshold` and `improve.weekly` are explained under "Improving itself".

Rooms, worktrees and logs are kept in `~/.local/state/maitre-cli` on Linux, a `state` folder next to the config on macOS and `%LOCALAPPDATA%\maitre-cli` on Windows. `MAITRE_CLI_HOME` puts everything in one folder.

Colour follows the terminal (truecolor or 256) and respects `NO_COLOR` and `FORCE_COLOR`. `MAITRE_ASCII=1` draws in ASCII, which is also the default for non-UTF-8 locales and the classic Windows console.

`MAITRE_CLI_CLAUDE` overrides how Claude Code is started: a path, or a JSON array such as `["node", "cli.js"]`.

## What has and has not been verified

`npm test` runs against a stand-in `claude` (`test/fake-claude.mjs`) that replays output captured from Claude Code 2.1.341.

Checked with the real Claude Code 2.1.341 on Linux, talking to a local fake API:

- the `stream-json` fields for a subscription usage limit, an empty credit balance, a bad key, a 429 and an overloaded server;
- that `CLAUDE_CONFIG_DIR` holds the sessions, and that a session cannot be resumed from another directory;
- a commis from start to archive, including `crew ask` through its Bash tool and `crew answer`;
- opening a chef with the extra command-line settings.

Checked with the real Claude Code 2.1.341 and a real claude.ai login on Linux, once:

- a brigade from start to report on a small task (add a discount option to a function, with tests): `opus` planned, `fable` approved the plan and wrote its held-back cases, `sonnet` did the work, and `fable` ran those cases and the tests before approving. It took three minutes. `crew talk` showed it as it happened.

Checked with the real Claude Code 2.1.346 and a real claude.ai login on Linux, once, with `claude -p`:

- that what a `UserPromptSubmit` hook passed with `--settings` prints reaches the model with the prompt;
- that the `result` line carries `total_cost_usd` and `usage`, and that in a resumed session `total_cost_usd` counts from the beginning of the session while `usage` is of the last turn;
- that the rule `Bash(node:*)` lets `node -e "..."` and `node --input-type=module -e "..."` run with the flags a station gets, while `python3 -c` is denied.

Not verified:

- the second review against the real Codex CLI. No real call was made; the tests use `test/fake-codex.mjs`, which accepts options in any order. The flags (`-s read-only`, `--json`, `--ignore-user-config`, `--ignore-rules`, `--disable hooks`) come from `codex exec --help` of version 0.161.0, read by someone else, and were not confirmed. Neither were the options before `resume`, `-c model_reasoning_effort`, `-` for stdin, the event names (`thread.started`, `turn.completed`, `turn.failed`), or whether the login needs more than `HOME` and `CODEX_HOME`. They are all in `src/codex.ts`;
- the news hook inside an interactive chef session;
- `improve`: `improve ship` has not run against GitHub. What it reads from `gh` (`pr checks`, `pr view` and the review threads) was compared with a real pull request; `gh pr create` and `gh pr merge` with its arguments, and the shape of the items in `permission_denials` (`tool_name` and `tool_input`), were not;
- a real 429 or overloaded answer being tried again, and whether the session of a turn that failed on its first request can be resumed. Both are covered only by the stand-in;
- a real stall, and whether stopping Claude also stops a command it was running;
- the test rules being enough for the real pass to run a project's tests;

- that a brigade gives better results than a single session. There is no benchmark here, only the one run above;
- a real run where the pass sends work back, and one where a station asks a question. Both are covered only by the stand-in;
- the plongeur subagent being called by the real cuisinier;
- anything else against Anthropic's API with a real account, including a real usage limit and two real logins side by side;
- `account login`, and the status line inside an interactive session;
- the open pull request check against a real pull request;
- on macOS, whether Claude Code keeps a separate Keychain login for each `CLAUDE_CONFIG_DIR`. Check with `maitre-cli account status` after signing in to both;
- macOS and Windows. The CI workflow runs the tests on both, and it has not run yet.

The terminal output was checked by eye in kitty and GNOME Terminal 3.52 on Ubuntu.

## License

MIT
