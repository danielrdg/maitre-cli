# maitre terminal

A terminal for maitre-cli: shells and Claude sessions in tabs, with the crew beside them. It is an Electron app
built on xterm.js and node-pty, meant to run on Linux, macOS and Windows.

## What it does

- **Tabs of terminals.** Open, close and switch by keyboard or mouse. A tab takes the title its shell sets. Copy and
  paste, 10,000 lines of scrollback, search in it, clickable web links, font size, and terminals that follow the size
  of the window. Closing the last tab closes the window.
- **Chef tabs.** "new chef" asks for a folder and opens `maitre-cli claude --room <name>` there. The tab is marked
  `◆` and tied to that room. When `maitre-cli` is not on `PATH`, the tab says so.
- **The crew at the left.** Every chef and its commis. A closed chef with no open commis is left out. Each chef's
  commis are grouped, with a count: those that need you (a question, a failure, a supervisor that is gone), working,
  queued, and finished (reported or napping), which starts folded. A row has the state mark, name and cost, then what
  it is doing, its station and model; hover for what the width cuts. A commis that asks or failed stands out and is
  counted in the badge. Drag the edge to resize it, or collapse it. Clicking a chef goes to its tab.
- **A room view.** Clicking a commis opens a tab with one column: a short header (state, repository, branch, account,
  total cost; hover it for the cost of each station), then the question, error or report, then what its brigade says
  and does, live. Hand-overs between stations are separators, tool calls are lighter than speech. A report that is
  also the last thing said is shown once. Under the column, always in sight: the field for an answer or a follow-up,
  "Restart" and "Archive", which do what `crew relink` and `crew archive` do and show the refusal when there is one.
  A room with a question, a failure or a report opens at it; any other opens at the latest line. The view follows new
  lines while you are at the bottom.
- **Markdown.** Reports, questions, errors and speech are shown with headings, emphasis, lists, tables, code and
  links. A single line break is a line break. A very long paragraph, and nesting more than eight deep, are shown as
  plain text.
- **Notices.** When a commis asks, fails or reports while the window is not focused, a system notification, once for
  each event. Clicking it opens that room.

## One source of truth

The rules of the crew stay in the CLI (`../src`).

- **Reading is bundled.** The main process imports the CLI's modules for the tree, the talk, the paths, the colours
  and the state marks.
- **Actions run the program.** Answer, restart and archive run `maitre-cli crew answer|relink|archive`, with no shell.
  They are not called in process for two reasons: the supervisor they start must run under Node, and inside Electron
  `process.execPath` is Electron; and archiving runs git and `gh` synchronously, which would freeze the window.

The app therefore needs `maitre-cli` on its `PATH` (`npm link` in the repository root) for chef tabs and for those
actions. The installed `maitre-cli` and the checkout the app is built from should be the same version. On Windows,
where npm installs a `.cmd` file, the app runs the script it points at with the `node.exe` on `PATH`.

## Running it

Needs Node 22.12 or newer, which Electron 45 and its downloader `@electron/get` declare, and what
[node-pty](https://github.com/microsoft/node-pty) needs to compile: on Linux, `make`, `python3` and a C++ compiler.
`npm test`, which does not start Electron, has also passed on Node 20.19.

```sh
cd terminal
npm ci
node node_modules/electron/install.js   # downloads Electron's binary, see below
npm start        # builds and opens the window
npm test         # type-checks, bundles and runs the tests, no window
npm run smoke    # opens hidden, runs one shell, prints what it answered and quits
```

On every system, run `node node_modules/electron/install.js` once after `npm ci`. The electron 45 package has no
install script, so npm does not download its binary. `npm start` and `npm run smoke` check for it before they
launch, and stop with that instruction when it is missing. Nothing is downloaded for you.

On Linux, a checkout also cannot start Electron until Chromium's sandbox helper is set up, because an npm install
cannot make it owned by root. After the step above:

```sh
sudo chown root node_modules/electron/dist/chrome-sandbox
sudo chmod 4755 node_modules/electron/dist/chrome-sandbox
```

On macOS, start it from a shell. An app started from the Dock gets a short `PATH` that may not have `maitre-cli` on it.

## Shortcuts

One table in [`src/keymap.ts`](src/keymap.ts).

| Action | Linux and Windows | macOS |
|---|---|---|
| New tab | Ctrl+Shift+T | Cmd+T |
| Close tab | Ctrl+Shift+W | Cmd+W |
| Next, previous tab | Ctrl+Tab, Ctrl+Shift+Tab | Cmd+Shift+], Cmd+Shift+[ |
| Tab 1 to 9 | Alt+1 … Alt+9 | Cmd+1 … Cmd+9 |
| Copy, paste | Ctrl+Shift+C, Ctrl+Shift+V | Cmd+C, Cmd+V |
| Search the scrollback | Ctrl+Shift+F (Enter, Shift+Enter, Esc) | Cmd+F |
| Font larger, smaller, as configured | Ctrl+=, Ctrl+-, Ctrl+0 | Cmd+=, Cmd+-, Cmd+0 |
| New chef | Ctrl+Shift+N | Cmd+Shift+N |
| Show or hide the crew | Ctrl+Shift+B | Cmd+B |
| Send an answer | Ctrl+Enter | Cmd+Enter |

Ctrl with a letter alone is left to the shell. A middle click on a tab closes it.

## Settings

A `terminal` key in maitre-cli's `config.json` (see the root README for where it is). Every key is optional and an
invalid value is ignored with a warning. They are read when the app starts.

```json
{
  "terminal": {
    "fontFamily": "Fira Code, monospace",
    "fontSize": 14,
    "shell": "/usr/bin/fish",
    "shellArgs": ["-l"],
    "sidebarWidth": 280
  }
}
```

| Key | Default | Accepts |
|---|---|---|
| `fontFamily` | the system's monospace | up to 200 characters, without `; { } < >` |
| `fontSize` | 13 | 6 to 72 |
| `shell` | `$SHELL`; `zsh` on macOS and `bash` on Linux without it; PowerShell on Windows | a program |
| `shellArgs` | `-l` on macOS, `-NoLogo` for the default PowerShell, none otherwise | a list of strings |
| `sidebarWidth` | 260 | 120 to 800 pixels, at most half the window |

## Safety

The page runs with context isolation and Chromium's sandbox, without Node, and reaches the main process only through
[`src/preload.ts`](src/preload.ts). The main process checks every message. What the agents say is put in the page as
text, never as markup: Markdown is read into a tree ([`src/markdown.ts`](src/markdown.ts)) and built as elements
holding text. An image becomes a link and nothing is loaded. The Content-Security-Policy lets the page load only its
own files and connect nowhere. Only `http` and `https` links are links, and only those are opened.

## Not done

- Installers and packaging, auto-update, split panes, GPU rendering, image protocols, ligatures.
- `crew spawn`, `adopt`, `prune`, `doctor`, `archive --discard` and `relink --account` have no button.
- A chef has no room view: a closed one is reopened with "new chef" on its folder, and archived with the CLI. A chef
  started by typing `maitre-cli claude` in a tab is listed, but is not tied to that tab.
- One window. Tabs are not kept across restarts, and the sidebar's width is not saved.
- Closing a tab or the window ends what runs in it without asking.

## What has and has not been verified

`npm test` passes on Linux with Node 20.19. It covers the modules that hold the logic, the Markdown parser among
them, and loads the built main process with stand-ins for Electron and node-pty.

The first two versions of the app were opened on Linux (X11) and worked, with four defects: a room tab whose `×`
dropped to a second line, a room header that said the state twice (and `1 files`), room buttons cut off by the
bottom of the window, and a missing Electron binary after `npm ci`.

Cause of the tab: the tab and the room view both had the class `room`, so the view's `flex-direction: column`
applied to the tab. The view is now `room-view`, and `test/css.test.ts` fails if a rule meant for something else
reaches a tab. The cause of the cut-off buttons was not found in the CSS: the flex chain was already right. The
window is now cut to the work area minus 48 px for a title bar, a guess that has not been measured.

Not verified:

- these fixes have not been seen on a display. They were checked by reading the CSS and the DOM the code builds, and
  by tests that pin the rules, not by a window;
- macOS and Windows: the app has never been tried there, ConPTY and PowerShell included, though the CI builds and
  tests there;
- which of chef tabs, answer, restart, archive and notifications were used in that first run;
- the packaged app: there is none.
