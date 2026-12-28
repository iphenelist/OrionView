![OrionView. Neno na Nyimbo, kwenye skrini. Bible verses, songs and PowerPoint for church, by Orion Digital Tz.](docs/images/banner.jpg)

# OrionView

**Neno na Nyimbo, kwenye skrini.** OrionView shows Bible verses, songs and PowerPoint in church, on a projector or in OBS. It is free, it runs on your own computer, and after setup it works without internet.

### [Download OrionView](https://github.com/iphenelist/OrionView/releases/latest/download/OrionView.zip)

For Windows 10 or newer, and Linux. [Kwa Kiswahili](#kwa-kiswahili)

![The control panel. Yohana 3 is open and verse 16 is live. The schedule is on the left, and the live screen is on the right.](docs/images/control-panel.jpg)

## What it does

- **Bible in Swahili and English.** Type `yoh 3 16` or `john 3 16` and the verse opens. Swahili Union Version and King James Version.
- **222 Nyimbo and 300 Hymns.** Find a song by its number, its title or any words in it.
- **PowerPoint with its animations.** Add your slides and move through them from the same screen.
- **A schedule.** Prepare the whole service before it starts.
- **Your own backgrounds.** Use the pictures that come with it, or add your own pictures and videos.
- **A live monitor.** Always see what the church sees. Nothing reaches the screen until you go live.
- **OBS for live streams.** Copy one address into OBS and the same words appear in your stream.

![Searching the Nyimbo for the word msalaba. The song Msalabani Pa Mwokozi is open, with its first verse live.](docs/images/songs.jpg)

## Start using it

1. [Download OrionView](https://github.com/iphenelist/OrionView/releases/latest/download/OrionView.zip) and extract the zip file. On Windows, right-click it and choose **Extract All**.
2. Open the `OrionView` folder and run the setup file:
   - **Windows:** double-click `setup_windows`
   - **Linux:** run `./setup_linux.sh` in a terminal
3. The control panel opens in your browser.

The first time needs internet, and no administrator password. PowerPoint support downloads by itself while you use the app (about 375 MB on Windows, 225 MB on Linux).

After the first time, open OrionView with its icon: on the desktop and in the Start menu on Windows, in the applications menu on Linux. There is no terminal to keep open. On a Mac, use `setup_linux.sh` every time.

- **To stop the app**, choose the Quit button at the top right of the control panel. Closing the browser does not stop it.
- **If the app folder is moved**, run the setup file again to repair the icon.
- **If something goes wrong**, the app's messages are in `orionview.log` in the app folder.

## During the service

1. Press `/` and type a verse, such as `yoh 3 16` or `john 3 16`, then press Enter. For songs, open the Nyimbo or Hymns tab and search by title, number or any words from the song. A song found by its words opens at the matching verse or chorus.
2. The chapter or song opens in the middle. Nothing reaches the screen yet.
3. Press Enter, or choose **Go live**, to show the selected slide.

For PowerPoint, open the Slides tab. Next and previous play one animation at a time, then change slide.

While a chapter, song or presentation is live, moving to another slide in it moves the screen too. Opening a different one leaves the screen alone until you go live again. **Clear screen** removes the words or slide and keeps the background. The monitor on the right shows what the audience sees, with a red frame while text is on screen.

Use **Add to schedule** to prepare the service in advance. The schedule is saved in the browser on this computer.

| Key | Action |
| --- | --- |
| Ctrl+K | Find anything: a verse, song, words in a song, slides or a command |
| `/` | Find a verse or song in the open tab |
| Enter | Go live with the selected slide |
| Down, Right, Space, Page Down | Next slide or animation |
| Up, Left, Page Up | Previous slide or animation |
| Esc | Clear the screen, keep the background |

### PowerPoint limits

- Embedded videos and sounds do not play.
- Slides set to advance by timer wait for the operator instead.
- A few newer PowerPoint effects, such as Morph, may look simpler or be skipped. Go through a presentation once before the service.
- The computer connected to the projector needs the fonts used in the file, or similar ones are used.

## Updates

When a newer version is released, an **Update available** button appears at the top of the control panel. **Update now** downloads it, restarts the app and reloads the screens. To look for one yourself, open **About** at the top right and choose "Check for updates".

- Backgrounds, presentations, settings and the schedule are kept. App files that were edited by hand are replaced; the old ones are in `previous-version`.
- The update is refused while something is on the screen.
- If the new version does not start, the previous one comes back by itself.
- Updates need the app to be started with the setup file. In a Git folder, use `git pull` instead.

## Kwa Kiswahili

OrionView inaonyesha mistari ya Biblia, nyimbo na PowerPoint kanisani, kwenye projekta au OBS. Ni ya bure, na baada ya kuiweka inafanya kazi bila intaneti.

1. [Pakua OrionView](https://github.com/iphenelist/OrionView/releases/latest/download/OrionView.zip), kisha fungua faili la zip. Kwenye Windows, bofya kulia na uchague **Extract All**.
2. Fungua folda ya `OrionView`, kisha bofya mara mbili `setup_windows`. Mara ya kwanza unahitaji intaneti.
3. Andika mstari, kwa mfano `yoh 3 16`, na ubonyeze Enter. Bonyeza Enter tena ili uonekane kwenye skrini.
4. Kwa projekta, bofya **Connect a screen**, kisha **Open projector window**.

Ukihitaji msaada, tuandikie WhatsApp: [+255 786 540 517](https://wa.me/255786540517).

## Help and support

- **Questions:** WhatsApp [+255 786 540 517](https://wa.me/255786540517) or [oriondigitaltanzania@gmail.com](mailto:oriondigitaltanzania@gmail.com)
- **Follow us:** [Instagram](https://www.instagram.com/oriondigital_tz/) and [TikTok](https://www.tiktok.com/@oriondigitaltanzania)
- **Donate:** if OrionView helps your church, you can support it by mobile money to **+255 703 540 517**
- **Security problems:** see [SECURITY.md](SECURITY.md)
- **Developers:** see [OrionView for developers](docs/DEVELOPMENT.md)

© 2026 [Orion Digital Tz](https://github.com/iphenelist). The code is open source. The OrionView name and logo belong to Orion Digital Tz.
