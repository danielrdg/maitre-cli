# maitre terminal

A terminal for maitre-cli: shells and Claude sessions in tabs, with the crew beside them. It is an Electron app
built on xterm.js and node-pty, and is meant to run on Linux, macOS and Windows.

This is a first skeleton: one window, one shell.

```sh
cd terminal
npm install
npm start        # builds and opens the window
npm test         # the unit tests, no window
npm run smoke    # opens hidden, runs one shell, prints what it answered and quits
```

On Linux, a checkout cannot start Electron until Chromium's sandbox helper is set up, because an npm install
cannot make it owned by root:

```sh
sudo chown root node_modules/electron/dist/chrome-sandbox
sudo chmod 4755 node_modules/electron/dist/chrome-sandbox
```

## What has and has not been verified

- `npm test` passes on Linux.
- The window has not been opened anywhere yet: on the machine it was written on, the sandbox helper was not set up.
