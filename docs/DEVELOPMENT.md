# OrionView for developers

A Node.js app (Express and WebSocket) with plain HTML, CSS and JavaScript. There is no build step.

```
npm install
npm start      # runs the server in the terminal
npm test
```

- Control panel: http://localhost:3000/control.html
- Display window: http://localhost:3000/display
- OBS Browser Source: http://localhost:3000/overlay.html

The port can be changed with the `PORT` environment variable.

## How the parts work

- **Bible** — choose Swahili (Union Version) or English (King James Version) in the control panel, then pick a book, chapter and verse. The text is in a local SQLite database (`bibles.sqlite`).
- **Songs** — English (`songs/en`) and Swahili (`songs/sw`, Nyimbo za Kristo) lyrics libraries, searchable by title, number or the words inside the song. They are listed by number, as in the song books. A second Swahili book, Tenzi za Rohoni, goes in `songs/tzr` as `t1.txt`, `t2.txt` and so on, in the same format as `songs/sw`. The Nyimbo tab shows a Song book choice when that folder has songs.
- **PowerPoint** — add `.pptx`, `.ppt`, `.ppsx`, `.pps` or `.odp` files in the Slides tab. Slide transitions and click animations play on the screen. Adding a file uses LibreOffice, which the setup script installs by itself; showing a file that was already added does not need it.
- **Watermark** — the name OrionView, with "© 2026 Orion Digital Tz" below it, appears faintly behind the slides in the control panel, and in the bottom-right corner of the live monitor, display window and OBS output. In OBS it shows only while a verse or song is on screen.
- **Backgrounds** — choose one of the default images in `public/backgrounds`, upload your own images or videos (saved in `public/uploads`), or set a plain background colour. The text box colour can be changed too.
- **Display window** — `/display` is a full-screen page for a projector or second screen. Double-click it to enter or leave full screen.
- **About** — the button at the top right shows the version, the developer and company contacts, and how to donate.
- **OBS (optional)** — choose the screen button at the top of the control panel and turn on "Show in OBS", then copy the address shown there into an OBS Browser Source. It uses this computer's network address, so OBS can also be on another computer on the same network. It is off by default and the choice is saved in `settings.json`. OBS only displays; it cannot control the app.

## What the setup files do

`setup_windows.bat` and `setup_linux.sh` need no administrator password. Each one:

1. Uses Node.js 22 or newer if the computer has it. If not, it downloads a private copy into the `runtime` folder, which needs internet the first time only.
2. Checks the app's packages, and installs them if they are missing.
3. Starts the app in the background, adds an OrionView icon, and opens the control panel in your browser.
4. If the computer has no LibreOffice, downloads a private copy into the `libreoffice` folder for PowerPoint files (about 375 MB on Windows, 225 MB on Linux, one time only). The app can be used while this runs. If the download is interrupted, it continues the next time the app starts. On a Mac, install LibreOffice yourself.

To give the app to someone, zip the whole folder including `node_modules`. If you leave out `runtime` and `libreoffice`, the first run needs internet. If you include them, the app works offline on the same type of computer (for example, Windows to Windows). Empty `public/uploads` and `presentations` first if you do not want to share your own files.

To change the default images, add or remove files in `public/backgrounds`. Use only letters, numbers, dots, hyphens and underscores in the file names.

## The Windows installer

`OrionView-Setup.exe` puts the app, its packages and Node.js in `%LOCALAPPDATA%\Programs\OrionView`, so the first start needs no internet and the app can still update itself. It adds the same icons as the setup file. Installing over an older version keeps the user's files. Uninstalling asks before it deletes them.

It is made with [Inno Setup](https://jrsoftware.org/isinfo.php) from `installer/OrionView.iss`. GitHub builds it, installs it, starts it and removes it (`installer/test.ps1`) in every check. To build it yourself on Windows, run `installer/stage.sh stage` in Git Bash, then:

```
ISCC.exe /DAppVersion=1.2.3 /DStage=C:\path\to\stage installer\OrionView.iss
```

The installer is not signed, so Windows shows a warning the first time it is opened.

## Releasing a new version

1. Run `npm version 1.2.3 --no-git-tag-version` with the new version number.
2. Commit and push to `main`.

GitHub then runs the checks and, if they all pass, publishes the release by itself. Do not create the release by hand. The description, which users see in the app, can be edited on GitHub afterwards.

Updates come from the repository named in `package.json`, which must be public.

## Automatic checks

These run on every pull request, every week, and before every release (`.github/workflows/`):

- the tests (`npm test`) on Windows and Linux
- the setup files, by really starting and quitting the app with them
- the Windows installer, by really installing, using and removing it
- known security problems in the packages
- passwords and keys left in the code
- security mistakes in the code (CodeQL; this one does not hold back a release)

Dependabot opens a pull request when a package has a newer version. To report a security problem, see [SECURITY.md](../SECURITY.md).

## Access from other devices

The control panel and the API only work on the computer running the app, through `localhost`. Other devices on the network can open only the display pages (`/display` and `/overlay.html`) and the slides they show, using this computer's IP address.

## Project structure

```
setup_windows.bat       Setup and launcher for Windows
setup_linux.sh          Setup and launcher for Linux
run.js                  Checks packages, runs the server in the background, opens the browser
shortcut.js             Adds the OrionView icon
orionview.log           Messages of the app, created when it runs
runtime/                Private copy of Node.js, created only when needed
deps.js                Checks and installs the app's packages
updater.js             Finds, downloads and installs new versions
libreoffice.js          Finds LibreOffice, or installs a private copy
libreoffice/            Private copy of LibreOffice, created only when needed
server.js              Express + WebSocket server, API routes
presentations.js       Adds, converts and serves PowerPoint files
presentations/         One folder per presentation: the original file and its converted slides
public/
  control.html          Operator control panel
  control.css            Control panel styles, dark and light themes
  control.js             Control panel behaviour
  assets/                Logo and the Outfit and Bebas Neue fonts, bundled so the app works offline
  overlay.html           Display page, used by both /display and OBS
  backgrounds/           Default background images that come with the app
  uploads/               Images and videos added by the user
test/                   Automatic tests (npm test)
installer/              Builds OrionView-Setup.exe (not part of the download)
docs/                   This page, and the pictures on the GitHub page
songs/
  en/                    English song lyrics + meta.json (id -> title)
  sw/                    Nyimbo za Kristo lyrics (title read from first line of each file)
bibles.sqlite           Bible text, English and Swahili (tables: books, verses)
bible.sqlite            Original Bible file, no longer used by the app
books.json              English <-> Swahili book name mapping
```

## API overview

- `GET /api/address` — this computer's network address, or `null` without a network
- `GET /api/books` — list of Bible books (English/Swahili names)
- `GET /api/bible?book=&chapter=&verse=` — single verse (English + Swahili)
- `GET /api/bible/chapter?book=&chapter=` — full chapter
- `GET /api/songs?lang=en|sw|tzr` — song list for a language, with lyrics for searching
- `GET /api/songs/:id?lang=en|sw|tzr` — song lyrics
- `POST /api/upload-bg`, `GET /api/backgrounds`, `DELETE /api/backgrounds/:filename` — background image/video management
- `POST /api/presentations`, `GET /api/presentations`, `GET /api/presentations/:id`, `DELETE /api/presentations/:id` — PowerPoint files

Screens are updated over WebSocket. Clients connect with `?role=control`, `?role=display`, `?role=monitor` (the live monitor in the control panel) or `?role=obs`, and the server accepts commands only from `control`.
