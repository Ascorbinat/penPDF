# PenPDF

Write on PDFs with a pen, a touchscreen or a mouse. Your ink is saved **into the PDF itself**, so it shows up in every PDF viewer, and you can still edit it when you reopen the file in PenPDF.

![PenPDF with annotations on a lecture-notes PDF](docs/screenshots/main.png)

- Pens: ballpoint, pressure-sensitive fountain pen, pencil, highlighter, eraser (whole stroke or just the part you touch)
- 19 shapes (arrow, rectangle, ellipse, star, check mark, curly bracket, …) with optional fill and dashes
- Text boxes with **bold**, *italic* and <ins>underline</ins>
- Several PDFs at once in tabs
- Bookmarks (the PDF's table of contents) in a dropdown above the page list
- New blank documents (blank / lined / squared, any number of pages) that you save when you are ready
- Page list on the left: add pages (blank / lined / squared, portrait / landscape, any size), duplicate and delete pages, all undoable
- Select, move, resize, recolour, duplicate annotations
- Palm rejection, pinch to zoom, two-finger scroll
- Annotations are real PDF annotations, so there is no separate project file and nothing gets locked in a proprietary format

PenPDF is an independent open-source project in the spirit of Drawboard PDF. It is not affiliated with Drawboard.

## About this project (please read)

**PenPDF was written entirely by an AI** (Claude, by Anthropic), steered by prompts from the maintainer. It works well on the maintainer's Windows machine, but it has had far less real-world testing than established software. Expect rough edges, back up important PDFs before annotating them (save a copy with *Save as…* if in doubt), and please open an issue when something breaks. It is maintained on a best-effort basis.

## Download

Get the latest build from the [Releases page](../../releases).

| Platform | Status | File |
|---|---|---|
| Windows 10/11 | Tested by hand on a real Windows machine | `PenPDF-…-win-x64.exe` (installer) or `…-win-x64.zip` (portable, unzip and run `PenPDF.exe`) |
| Linux | Automated tests run on Linux; not tried with a real pen | `PenPDF-…-linux-x64.AppImage` (`chmod +x`, then run) or `.tar.gz` |
| macOS | **Experimental, never run on a Mac** | `PenPDF-…-mac-….dmg` / `.zip` |

The builds are **not code-signed**:

- **Windows:** SmartScreen warns about an unknown publisher. Click "More info", then "Run anyway".
- **macOS:** Gatekeeper blocks unsigned apps. Right-click the app and choose Open. If macOS says the app is "damaged", run `xattr -cr /Applications/PenPDF.app` once. Keyboard shortcuts work with Cmd in place of Ctrl, but the menu text still says Ctrl.
- **Linux:** if the AppImage does not start (some distributions restrict the Chromium sandbox), try `./PenPDF-….AppImage --no-sandbox`.

## Run from source

You need [Node.js](https://nodejs.org) 20 or newer.

```
npm install
npm start          (on Windows you can also double-click start.bat)
```

`npm install` also copies pdf.js and perfect-freehand into `vendor/`.

## Build the installers yourself

```
npm install
npm run dist:win      # Windows installer + zip      (double-click build-windows.bat on Windows)
npm run dist:mac      # macOS dmg + zip              (must be run on a Mac)
npm run dist:linux    # Linux AppImage + tar.gz
```

The result lands in `dist/`. Pushing a tag such as `v1.2.0` (matching `version` in `package.json`) makes GitHub Actions build all three and attach them to a draft release, see `.github/workflows/build.yml`.

## Tools

| Tool | Key | What it does |
|---|---|---|
| Move | H | Drag to scroll, pinch to zoom |
| Select | V | Click or drag a box to select. Move, resize (8 handles), recolour, duplicate, delete |
| Pen | P | Ballpoint, steady line width |
| Fountain pen | F | Pressure-sensitive, thick and thin strokes |
| Pencil | N | Soft, grainy line |
| Highlighter | M | Translucent marker that multiplies over the text (text stays readable) |
| Eraser | E | Erases a whole stroke or just the part you touch (switch in the options row) |
| Shapes | S | 19 shapes: line, arrow, double arrow, rectangle, rounded rectangle, ellipse, triangle, right triangle, diamond, parallelogram, pentagon, hexagon, star, heart, speech bubble, curly bracket, check mark, cross mark and plus. Optional fill and dashed outline. Pick the shape from the drop-down in the options row |
| Text | T | Tap to place a text box; tap it again with Select to edit. **B / I / U** buttons (or Ctrl+B / Ctrl+I / Ctrl+U) make the whole text box bold, italic and/or underlined |

Each tool remembers its own colour, width and opacity. The options row under the toolbar shows a live preview of the current pen.

The options row can be tucked away to get more room for the page: click the small arrow at its right end, or click the tool that is already active, and a thin tab remains at the top of the page area. Click the active tool again (or the tab) to bring the row back. Picking a different tool keeps the row as it is, and PenPDF remembers whether it was hidden.

![Shape picker](docs/screenshots/shapes.png)

## Several PDFs at once (tabs)

Every PDF you open (Open button, Ctrl+O, drag & drop, double-click in the file manager) gets its own tab at the top of the window. Each tab keeps its own page position, zoom, selection and undo history. Closing a tab with unsaved changes asks whether to save. Opening a file that is already open just switches to its tab.

| | |
|---|---|
| Ctrl+W, middle-click on a tab, or the × | Close the tab |
| Ctrl+Tab / Ctrl+Shift+Tab | Next / previous tab |

## It remembers where you were

- **Closing and re-opening the app** brings back the PDFs that were open, in the same tab order, with the same tab active, each one scrolled to **exactly** the spot you left it at (page, position on the page, horizontal scroll, zoom, and the "fit width / fit page" mode).
- **Closing a PDF and opening it again later**, in this or a later session, by any route (Open, drag & drop, double-click), puts you back where you stopped. PenPDF keeps this for the last 300 documents.
- **Moved or renamed files are followed.** Each document is recognised by its file ID (which a rename or move on the same drive keeps), or failing that by file name + size. When a file from the last session is no longer at its path, PenPDF looks in its old folder and the folders around it, and in Desktop, Documents and Downloads.
- **Files that cannot be found or opened are forgotten without any message.** Documents on a drive that is not connected right now (USB stick, network share) are kept until it is back.
- The notes live in a small `memory.json` in PenPDF's data folder (on Windows `%APPDATA%\penpdf`). Delete that file to start from scratch. New documents that were never saved are not remembered, since they have no file.

## Pages (left-hand page list)

The three buttons above the thumbnails work on the page you are viewing. Right-click a thumbnail (or long-press it on a touchscreen) for the same actions on any page.

- **Add page…** – before or after the current page. Orientation: portrait or landscape. Paper: blank, lined or squared (5 mm). Size: same as the previous page, same as the next page, A3, A4, A5, US Letter, US Legal or a custom size in millimetres.
- **Duplicate page** – copies the page together with everything you drew on it.
- **Delete page** – removes the page from the document.

Page changes can be undone with Ctrl+Z until you save. They are written into the PDF when you save, like your ink.

![Add page dialog](docs/screenshots/add-page.png)

## Bookmarks

If the PDF has bookmarks, the **Bookmarks** button between the page buttons and the thumbnails lists them as a tree. Click an entry to jump to its page (and to the spot on the page, when the bookmark names one). Arrows open and close the sub-entries, and the entry for the part you are reading is highlighted. Web-link bookmarks open in your browser. The button is greyed out for PDFs without bookmarks. Bookmarks are read-only: PenPDF shows them but cannot create or edit them.

![Bookmarks dropdown](docs/screenshots/bookmarks.png)

## New documents

**More (⋯) → New document…** (Ctrl+N, also a button on the start screen) asks for the paper (blank, lined, squared), portrait or landscape, the size (A3, A4, A5, Letter, or custom in mm) and the number of pages, and opens the result in a new tab. It is not a file yet: the tab is marked as unsaved, and the first **Save** asks where to put it. If you close the tab or the app while it is still unsaved you are asked whether to save it; **Don't save** throws it away and nothing is written to disk.

![New document dialog](docs/screenshots/new-document.png)

## Touch, pen and mouse

- **Pen:** draws with pressure. The pen's eraser end erases. Holding the barrel button temporarily switches to the eraser.
- **Finger:** until PenPDF sees a pen, your finger draws, and two fingers scroll and zoom. Once a pen is detected, the finger only scrolls and zooms and the pen draws. The **Finger** button (top right) switches this at any time.
- **Palm rejection:** touches are ignored while a pen is near the screen, and so are palm-sized contacts.
- **Pinch** to zoom, **drag with two fingers** to scroll (with momentum), **Ctrl + mouse wheel** to zoom.
- **Text tool on a tablet:** tap the page to place the box. The Windows touch keyboard should open on its own. If it does not, open it from the taskbar. A hardware keyboard works too.

## Keyboard shortcuts

| | |
|---|---|
| Ctrl+N | New document |
| Ctrl+O / Ctrl+S / Ctrl+Shift+S | Open (in a new tab) / save / save a copy |
| Ctrl+Z / Ctrl+Y (Ctrl+Shift+Z) | Undo / redo |
| Ctrl+A, Ctrl+D, Delete | Select all, duplicate, delete the selection |
| Ctrl + / Ctrl − / Ctrl+0 | Zoom in / out / fit width |
| [ and ] | Thinner / thicker pen |
| F4 | Show or hide the page thumbnails |
| F11 | Full screen |
| Page Up/Down, Home, End, arrows | Navigate |

On macOS use Cmd in place of Ctrl. You can also drag a PDF onto the window to open it, or set PenPDF as the app for `.pdf` files.

## Saving

- **Save** (Ctrl+S) writes your annotations into the PDF you opened.
- **Save as… / Save a copy** (Ctrl+Shift+S) writes them into a new file and leaves the original alone.
- **Export flattened PDF…** (More menu) burns the annotations into the page content so they can no longer be edited. Use it for a final version.

Annotations are saved as standard PDF `/Stamp` annotations with their own appearance stream, so they show up in Edge, Acrobat, Chrome, Preview and so on. PenPDF also stores a small private copy of the original strokes inside each annotation (the `/PenPDFData` key), so you can reopen the file later and keep editing, moving or erasing your ink. Saving the same file again does not duplicate anything, and the original page content is never modified. Other programs show your ink, but they will not let you edit it as ink.

## Known limitations

- Only tested by hand on Windows. The automated tests use simulated pen, touch and mouse input.
- Password-protected PDFs cannot be opened (you get an error message).
- No text search or selection, no printing, no filling in PDF forms.
- Bold, italic and underline apply to a whole text box, not to single words inside it.
- Bookmarks are read-only, and bookmarks that point to a page you deleted stay dead even if you undo the deletion.
- Duplicating or deleting a page does not keep link and form-field annotations of the original page on the copy (drawn markup from other programs is kept).
- Text boxes are written with Helvetica. Characters outside the Western European set (for example Greek) are drawn as an image, so they look right but are not selectable text in other viewers.
- Moved files are only found when they stay on the same drive (file ID) or when they are in one of the folders PenPDF searches (name + size); a file moved to another drive and renamed is forgotten.
- The builds are unsigned (see Download) and the Windows exe from a local build has the default Electron icon unless you build on Windows with `-c.win.signAndEditExecutable=true`.

## Project layout

```
main.js        Electron main process: window, menus, file dialogs, saving
memory.js      Remembers open documents and positions, follows moved / renamed files
preload.js     Safe bridge between the window and the main process
pdfio.js       Reads and writes PDF annotations and page changes (pdf-lib)
src/           The interface: viewer, ink engine, input handling, toolbar
scripts/       Build helper (copies pdf.js and perfect-freehand into vendor/)
test/          Headless smoke-test scenarios, see test/README.md
docs/          Screenshots used in this README
```

## Contributing

Bug reports and pull requests are welcome. Since the whole code base was written with an AI assistant, a good bug report (what you did, what you expected, the PDF if you can share it) is the most useful contribution. Replies may take a while.

## Licence

[MIT](LICENSE). PenPDF builds on Electron, pdf.js, pdf-lib and perfect-freehand, see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
