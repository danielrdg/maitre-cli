# maitre terminal

A terminal for maitre-cli: shells and Claude sessions in tabs, with the crew beside them. It is an Electron app
built on xterm.js and node-pty, meant to run on Linux, macOS and Windows.

## What it does

- **Tabs of terminals.** Open, close and switch by keyboard or mouse. A tab takes the title its shell sets. Copy and
  paste, 10,000 lines of scrollback, search in it, clickable web links, font size, and terminals that follow the size
  of the window. Closing the last tab closes the window.
- **Chef tabs.** "new chef" asks for a folder and opens `maitre-cli claude --room <name>` there. The tab is marked
  `◆` and tied to that room. When `maitre-cli` is not on `PATH`, the tab says so.
- **The crew at the left.** Every open chef and its commis: state mark, name, what it is doing, the station it is at,
  its model and what it has cost. A commis that asks or failed stands out and is counted in the badge. Drag the edge to
  resize it, or collapse it. Clicking a chef goes to its tab.
- **A room view.** Clicking a commis opens a tab with its state, repository, branch, account and cost per station, and
  what its brigade says and does, live. A question has a field to answer it, a failure a button to restart it, a
  report is shown with a field for a follow-up. "Restart" and "Archive" do what `crew relink` and `crew archive` do,
  and show the refusal when there is one.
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

Needs Node 22.12 or newer (Electron's installer asks for it) and what [node-pty](https://github.com/microsoft/node-pty)
needs to compile: on Linux, `make`, `python3` and a C++ compiler.

```sh
cd terminal
npm install
npm start        # builds and opens the window
npm test         # type-checks, bundles and runs the tests, no window
npm run smoke    # opens hidden, runs one shell, prints what it answered and quits
```

On Linux, a checkout cannot start Electron until Chromium's sandbox helper is set up, because an npm install
cannot make it owned by root. Electron is downloaded on its first run, so fetch it first:

```sh
npx install-electron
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
text, never as markup. The Content-Security-Policy lets the page load only its own files and connect nowhere. Only
`http` and `https` links are opened.

## Not done

- Installers and packaging, auto-update, split panes, GPU rendering, image protocols, ligatures.
- `crew spawn`, `adopt`, `prune`, `doctor`, `archive --discard` and `relink --account` have no button.
- A chef has no room view: a closed one is reopened with "new chef" on its folder, and archived with the CLI. A chef
  started by typing `maitre-cli claude` in a tab is listed, but is not tied to that tab.
- One window. Tabs are not kept across restarts, and the sidebar's width is not saved.
- Closing a tab or the window ends what runs in it without asking.

## What has and has not been verified

`npm test` passes on Linux with Node 20.19. It covers the modules that hold the logic, and loads the built main
process with stand-ins for Electron and node-pty.

Not verified:

- the app on a real display, on any of the three systems: no window has been opened. So nothing in the page
  (`page.ts`, `ui-term.ts`, `ui-crew.ts`) has run, only been type-checked and bundled;
- a real shell through node-pty, ConPTY and PowerShell included, and a real chef tab;
- answer, restart and archive against a real `maitre-cli` from the app;
- system notifications and clicking them;
- the packaged app: there is none;
- macOS and Windows. The CI job builds and tests there, and it has not run yet.
