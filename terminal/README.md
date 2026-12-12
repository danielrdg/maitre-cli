# maitre terminal

A terminal for maitre-cli: shells and Claude sessions in tabs, with the crew beside them. It is an Electron app
built on xterm.js and node-pty, meant to run on Linux, macOS and Windows.

## What it does

- **Tabs of terminals.** Open, close and switch by keyboard or mouse. A tab takes the title its shell sets. Copy and
  paste, scrollback, search in it, clickable web links, font size, and terminals that follow the size of the window.
  Colour themes, font, padding, cursor, opacity and a background image are configured; see Settings. Closing the last tab closes the window.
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

A `terminal` key in maitre-cli's `config.json` (see the root README for where it is). Every key is optional. A value of
the wrong type is ignored, with a warning in the window and on stderr. A number out of range is moved to the nearest
limit, also with a warning. Changes to the file apply to the running window (see [Live reload](#live-reload)).

This reproduces a kitty set up with `font_family Meslo LG M`, `font_size 9`, `window_padding_width 6 10`,
`cursor_shape block`, `cursor_blink_interval 0`, `copy_on_select clipboard`, `background_opacity 0.75` and the
Catppuccin Mocha colours:

```json
{
  "terminal": {
    "theme": "catppuccin-mocha",
    "fontFamily": "Meslo LG M, monospace",
    "fontSize": 12,
    "padding": [6, 10],
    "cursorStyle": "block",
    "cursorBlink": false,
    "copyOnSelect": true,
    "opacity": 0.75
  }
}
```

| Key | Default | Accepts |
|---|---|---|
| `theme` | `catppuccin-mocha` | a built-in name, the name of `<config dir>/themes/<name>.conf`, or an absolute path or `~/…` to a kitty theme file; up to 200 characters |
| `colors` | none | single colours over the theme, with kitty's keys (`background`, `foreground`, `cursor`, `cursor_text_color`, `selection_background`, `selection_foreground`, `color0` … `color15`); each `#rgb` or `#rrggbb` |
| `fontFamily` | the system's monospace | up to 200 characters of letters, digits, spaces and `_ - . , ' "`, with quotes in pairs; a list with fallbacks is fine |
| `fontSize` | 13 | 6 to 72, in **pixels** (kitty's is in points: 9 pt is 12 px) |
| `lineHeight` | 1 | 1 to 3, a multiple of the font's height |
| `padding` | 6 | 0 to 100 pixels: one number, or `[vertical, horizontal]` |
| `cursorStyle` | `block` | `block`, `bar` or `underline` |
| `cursorBlink` | `true` | `true` or `false` |
| `copyOnSelect` | `false` | `true` copies a selection to the clipboard as it is made; an empty selection never does |
| `scrollback` | 10000 | 0 to 100000 lines |
| `opacity` | 1 | 0.1 to 1: the background is see-through, the text is not (see [Opacity](#opacity)) |
| `backgroundImage` | none | an absolute path or `~/…` to a png, jpg or webp of up to 20 MB |
| `backgroundImageOpacity` | 0.25 | 0 to 1: how strongly the image shows through the theme's background |
| `backgroundImageFit` | `cover` | `cover`, `contain`, `tile` or `center` |
| `shell` | `$SHELL`; `zsh` on macOS and `bash` on Linux without it; PowerShell on Windows | a program |
| `shellArgs` | `-l` on macOS, `-NoLogo` for the default PowerShell, none otherwise | a list of strings |
| `sidebarWidth` | 260 | 120 to 800 pixels, at most half the window |

Ctrl+plus, Ctrl+minus and Ctrl+0 (Cmd on macOS) change the font size of the running window; Ctrl+0 goes back to the
configured `fontSize`. Editing `fontSize` in the file sets a new configured size.

## Themes

Built in: `catppuccin-mocha` (the default), `catppuccin-latte`, `monokai`, `one-dark`, `dracula`, `gruvbox-dark`,
`nord`, `solarized-dark`, `solarized-light` and `tokyo-night`. A theme has a background, foreground, cursor, cursor
text, selection background and foreground, and the sixteen ANSI colours.

Any kitty theme works. A theme file is kitty's own `.conf` format: `background #1e1e2e`, `color0 #45475a`,
`selection_background …`; comments and unknown keys are ignored, the last line for a key wins, and `include other.conf`
is followed (relative to the file, eight levels deep at most; `globinclude` and `envinclude` are not). Only `#rgb` and
`#rrggbb` are colours: a file is untrusted text, and a name such as `red` is skipped with a warning. `terminal.theme`
is looked up as: a built-in name (case and spaces do not matter), an absolute path or `~/…`, then a plain name
(`letters, digits, _ . -`) as `<config dir>/themes/<name>.conf`. Anything else, a missing file, or a file with no
colour at all falls back to Catppuccin Mocha and says so once in the window. Colours the file lacks come from Mocha,
and `terminal.colors` is applied last.

The whole window follows the theme. The chrome is derived from it: the background, a panel a little towards the text
colour, the text, a dimmed text, and an accent. Text and dimmed text are moved towards black or white until they
reach a contrast of 4.5 against the background and the panel, so that Solarized Light is readable everywhere. The
CLI's state colours (gold, green, red, blue and the rest) keep their meaning and are only moved as far as it takes
to reach a contrast of 3.

## Live reload

The main process watches `config.json` and the theme file in use. A change applies to the running window: colours,
font, padding, cursor, opacity of the page, image, sidebar width. A file that is momentarily invalid, or gone, changes
nothing; the window keeps what it had. A change to a value that is wrong shows its warning once.

The one thing that needs a restart is crossing the line of `opacity: 1`. Electron makes a window transparent only when
it is created, so the window is made transparent when `opacity` is below 1 at start and a normal window at 1. With
the window made opaque, lowering `opacity` later says "restart the terminal to make the window see-through"; with it
made transparent, setting `opacity` to 1 makes the page opaque, and the window stays transparent until the restart.
Every other change applies live.

## Opacity

`opacity` is kitty's `background_opacity`: the background of the terminal is see-through and its text is not. The
sidebar and the tab strip are halfway between the shell's opacity and fully opaque, so that they stay readable.

- **Linux** needs a compositor for a see-through window. Electron has no way to tell, so a window made transparent
  is just made. Without a compositor it still works and is shown opaque, composed over black, which a dark theme
  hides and a light one does not: with no compositor, set `opacity` to 1.
- **macOS** needs nothing.
- **Windows**: Electron makes a window transparent only when it has no frame, and this one has one. The window stays
  opaque, with a notice in the window.

## Background image

`backgroundImage` is read by the main process and sent to the page as a `data:` URL, so the Content-Security-Policy
does not change: `img-src 'self' data:`, no `file:`, nothing remote. Only that one file is ever read. It is taken to
be an image by its first bytes (png, jpeg, webp), not its name, and a file over 20 MB is refused. A missing or
unreadable file is ignored with a notice. The image sits behind the shells' text, over the theme's background colour,
at `backgroundImageOpacity`; the text is drawn over it and stays readable. No image is part of the repository.

## Import from kitty

Prints the `terminal` settings that match a `kitty.conf` (default `~/.config/kitty/kitty.conf`, or in
`$KITTY_CONFIG_DIRECTORY`), without writing anything:

```sh
npm run import-kitty --prefix terminal                    # prints
npm run import-kitty --prefix terminal -- ~/k/kitty.conf  # another file
npm run import-kitty --prefix terminal -- --write         # writes
```

It converts `font_family`, `font_size`, `window_padding_width`, `cursor_shape`, `cursor_blink_interval`,
`copy_on_select`, `background_opacity` and `scrollback_lines`, and the colours, as a theme named `kitty`. With
`--write` it saves `<config dir>/themes/kitty.conf` and merges the settings into the `terminal` key of
`config.json`, keeping every other key; a `config.json` that is not JSON is refused. Units: kitty's font size is in
points and ours in pixels, so 9 pt becomes 12 px (×4/3, one decimal); the padding is copied as it is. A three or four
value padding that differs between its sides keeps the top and right values, with a note. `background_image` is not
imported. A colour that is not `#rgb` or `#rrggbb` is skipped with a note.

## Default terminal on Linux

`npm run install-desktop --prefix terminal` (Linux only, no sudo, nothing outside your home folder) builds the app and
writes:

- `~/.local/bin/maitre-terminal`, a launcher that starts the built app from any directory;
- `~/.local/share/applications/maitre-terminal.desktop`, with `Categories=System;TerminalEmulator;` and
  `StartupWMClass=maitre-terminal`, and no icon.

It refuses when Electron's binary or `dist/main.cjs` is missing, and it never overwrites or removes a file it did not
write (they carry a marker line). `npm run uninstall-desktop --prefix terminal` removes the two files. Both scripts
say they do not apply on macOS and Windows.

The launcher starts in the current directory, and takes what other programs use to open a terminal:

```sh
maitre-terminal                                  # a window in the current directory
maitre-terminal --working-directory ~/code/shop  # in that directory
maitre-terminal -e htop                          # the first tab runs htop and closes when it ends
maitre-terminal -- sh -c 'make; read x'          # the same, with -- instead of -e
maitre-terminal -T "build" -e make               # a title for that tab
```

Everything after `-e` or `--` is the command, with its own arguments; `-e "a command in one string"` is not split.
Starting it twice gives two windows. The launcher gives the arguments to the app in environment variables
(`MAITRE_TERMINAL_ARGC`, `MAITRE_TERMINAL_ARG_<i>`) because Electron reads its own command line; they are not passed
on to the shells.

It does not change which terminal is the default. To do that, run what fits you (the install prints them with your
path):

```sh
gsettings set org.gnome.desktop.default-applications.terminal exec '~/.local/bin/maitre-terminal'   # GNOME; use the full path
gsettings set org.gnome.desktop.default-applications.terminal exec-arg '-e'
sudo update-alternatives --install /usr/bin/x-terminal-emulator x-terminal-emulator ~/.local/bin/maitre-terminal 50   # Debian, Ubuntu; full path
sudo update-alternatives --set x-terminal-emulator ~/.local/bin/maitre-terminal
echo maitre-terminal.desktop >> ~/.config/xdg-terminals.list   # xdg-terminal-exec
```

Chromium's sandbox must work, as for `npm start` above (the `chrome-sandbox` step). No flag that turns it off is
used anywhere.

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
them, and loads the built main process with stand-ins for Electron and node-pty. For the look and the desktop
install it covers: the colour checks and the contrast of the derived chrome on all ten themes, the kitty parser and
theme fallback, the settings and their clamping, the image check, the file watcher, the launch arguments, the text
of the launcher (which is also run, with a stand-in for Electron) and of the desktop entry, install and uninstall in
a temporary home, and the import of the kitty values above.

None of the customisation has been seen on a display: this was written in a session with no window, no network and
no way to install anything. The tests check values and text, not how they look.

The first two versions of the app were opened on Linux (X11) and worked, with three defects: a room tab whose `×`
dropped to a second line, a room header that said the state twice (and `1 files`), and a missing Electron binary
after `npm ci`.

Cause of the tab: the tab and the room view both had the class `room`, so the view's `flex-direction: column`
applied to the tab. The view is now `room-view`, and `test/css.test.ts` fails if a rule meant for something else
reaches a tab.
The room's buttons looked cut off in one screenshot and were whole in a full-screen one, so nothing was changed for
that beyond `test/css.test.ts` holding the bottom bar at its own height.

Not verified:

- these fixes have not been seen on a display. They were checked by reading the CSS and the DOM the code builds, and
  by tests that pin the rules, not by a window;
- macOS and Windows: the app has never been tried there, ConPTY and PowerShell included, though the CI builds and
  tests there;
- which of chef tabs, answer, restart, archive and notifications were used in that first run;
- a see-through window on any system, and its fallback on Linux without a compositor (it is made, and is expected to
  show opaque over black); that xterm's clear background (`#rrggbb00` with `allowTransparency`) lets the page and
  the image show through; the image behind the text;
- Windows: the notice and the opaque window are tested with a faked platform, not on Windows;
- the desktop entry: that `StartupWMClass=maitre-terminal` matches the class Electron gives the window on X11 and
  Wayland (`productName` and `desktopName` are set in `package.json` for it), that a desktop's "open terminal here"
  and the `-e` and `--working-directory` forms work with it, and the printed `gsettings`, `update-alternatives` and
  `xdg-terminals.list` commands, none of which were run;
- the palettes: they were written from memory, not copied from the projects. The ones I am less sure of are One Dark
  (the bright colours, and the cursor), Nord (the selection), Monokai (there is no official terminal palette; this is
  the base16 one), Solarized Light and Dark (the selection and the bright colours), Tokyo Night (all of it) and
  Catppuccin Mocha's selection, which is the user's kitty `#585b70` and not the published one. Compare them with the
  projects' files before relying on them;
- the packaged app: there is none.
