# Test scenarios

These are headless smoke tests that drive the real app with synthetic pen, touch and mouse events and check the results
(annotations created, PDF written, page operations, tabs, undo/redo). They are developer tools rather than a polished
test suite: most of them print what they find and take screenshots, so read the output instead of waiting for a pass/fail.

```
npm install
cp test/sample.pdf /tmp/work.pdf && cp test/sample.pdf /tmp/second.pdf
xvfb-run -a npx electron --no-sandbox test/driver.js /tmp/work.pdf scn:basic
```

`scn:<name>` picks a file from `scenarios/`. On Windows or macOS leave out `xvfb-run` and adjust the `/tmp` paths in the scenarios that use them.
Screenshots go to `$SHOTS` (default `/tmp/shots`).

`scn:screenshots` regenerates the images in `docs/screenshots/` from `test/demo.pdf`:

```
cp test/demo.pdf /tmp/demo.pdf
SHOTS=docs/screenshots xvfb-run -a npx electron --no-sandbox test/driver.js /tmp/demo.pdf scn:screenshots
```

## Session and position memory

`scn:memory` runs in phases that share one data folder and change files in between (delete, rename, move, copy); the script
`PENPDF_USERDATA=… TEST_PHASE=a|b|c scn:memory` is described at the top of `scenarios/memory.js`. `node test/memory.test.js` tests the store on its own.
Every driver run gets a fresh data folder unless `PENPDF_USERDATA` is set.
