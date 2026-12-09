# DualScreen Space

Open a virtual 3D handheld, play your own games, and draw with friends in private PictureChat rooms. The production address is [dualscreen.space](https://dualscreen.space/).

[![A cursor hand picks a handheld up off a desk, flicks it open and turns it, the console changing model and colour with each turn; it powers on, draws a tic-tac-toe win in PictureChat, takes a game card, plays to GAME OVER and closes the lid back on the desk](docs/media/showreel/dualscreen-space-film-preview.webp)](docs/media/showreel/dualscreen-space-film-1080p.mp4)

*The 18.7-second product film. Click for the 1080p video. The game shown is [Anguna](http://www.tolberts.net/anguna) by Nathan Tolbert, with art by Chris Hildenbrand, used with permission.*

> **DualScreen Space is independently developed and unaffiliated with Nintendo.** The project uses original models, glyphs and sound effects.

## What it is

- **Four virtual handhelds.** DualScreen, DualScreen Lite, DualScreen Camera and DualScreen Camera XL with a hinge you drag open, buttons that travel, a D-pad that rocks, power and volume sliders, indicator LEDs that pulse in sleep, a stylus, and charms that swing on their cords.
- **The system software you remember.** Warning screen, first-boot setup, the DualScreen Lite menu with its analog clock and calendar, settings for nickname, message, favourite colour, birthday, date/time, alarm and brightness; closing the lid puts the console to sleep.
- **PictureChat.** Rooms A–D, 16 people each, the ruled message box with your name tag, thin/thick pen and eraser, five keyboard pages with drag-and-drop characters, scrolling history, COPY to remix anyone's drawing, join/leave banners, and the rainbow pen on Camera models. See the [parity matrix](docs/PARITY.md).
- **A local scrapbook.** Open Scrapbook to keep a draft or the selected chat message and save or share it as a PNG.
- **Real multiplayer.** Invite friends to a room by link, QR code or typed room code. Messages are ink bitmaps, so a drawing is byte-identical on every device.
- **Shell design.** Choose Accessories → Design shell to pick a custom colour and arrange the original stickers on the lid. Drag or use the keyboard, then adjust their rotation, size and layer order.
- **Console photography.** Open Accessories → Photograph console to compose with a free camera, choose lighting and save a PNG. The photo shows your console and accessories with blank screens. Compatible browsers can also share the file.
- **Saved consoles.** Open Accessories → Saved consoles to keep named model, shell and accessory combinations. Export a configuration as JSON and import it on another device. Factory selections retain the v1 format. Custom colours or sticker transforms use v2.
- **Your own game cards.** Import a compatible game file you have the right to use, insert its card and launch it from the system menu. The library and saves stay in your browser. A previously loaded core can play offline.

## Run it locally

Use Node 22, the version used in CI.

```bash
npm ci
npm run dev
```

Open <http://localhost:8787>. The URL gains an invite code. Open the same link in a second browser to try private chat. To use a second device on your network, run `npm run dev -- --ip 0.0.0.0` and use your machine's LAN address.

Build the production package and serve it locally with Wrangler.

```bash
npm run build && npm start   # http://localhost:8787
```

### Controls

| Console | Keyboard | Gamepad |
| --- | --- | --- |
| Touch screen | mouse / touch / pen on the bottom screen | — |
| D-pad | arrow keys | D-pad / left stick |
| A / B / X / Y | X / Z / S / A | right face buttons (handheld layout) |
| L / R | Q / W | shoulders |
| Start / Select | Enter / Right Shift | Start / Select |

With a standard controller connected, press the mapped A button on **Power on**. During play, click the spare button named on connection (normally the right stick) or hold the right stick up for a moment. Up/down moves focus through the page or the open dialog. Left/right adjusts a focused setting. Your mapped A selects and B goes back. Release held buttons before returning to play. Games → Controls shows your mappings.

Text entry and browser-protected actions such as file pickers, clipboard access and system sharing can require a keyboard, pointer or touch. Connect the controller once while online to make its page controls available on an offline reload.

While composing in PictureChat the physical keyboard types into the message box (Enter sends; leave with the Exit button on the touch screen). **Inspect** lets you orbit and zoom; touching the screen never moves the camera. **Flat view** shows both screens large and flat — for small phones, accessibility, or devices without WebGL.

Browser storage belongs to the origin that created it. To move from a local or preview address to the public site, export Device Data from the original address and restore that file at the new one.

## Tests

```bash
npm test           # Protocol, console, storage and emulator unit tests
npm run test:worker # Workers and Durable Objects integration
npm run test:e2e   # Playwright, Chromium + WebKit, against the production build
```

The end-to-end suite drives real browsers: two users exchanging a drawing drawn with real pointer events (and comparing rendered pixels), simultaneous sends from three browsers, a full room turning away a 17th real browser, going offline and resuming the seat with missed messages replayed, room switching, malicious frames from a browser, and muting from the people panel.

## How it works

```
shared/   protocol types + validation, ink-bitmap codec, constants
worker/   Workers static assets and hibernating private rooms
server/   optional local integration fixtures
client/
  hardware/   procedural 3D consoles, accessories, camera rig (Three.js via React Three Fiber)
  screens/    two 256×192 canvases + hand-authored bitmap font
  os/         virtual console: power, sleep, input routing, boot/menu/settings apps
  apps/picturechat/   rooms, composer, keyboard, history, networking client
  input/      pointer→screen mapping, keyboard, gamepad
```

- [Architecture](docs/ARCHITECTURE.md) — data flow, message format, Workers and the room protocol
- [Networking](docs/NETWORKING.md) — ordering, de-duplication, resume, limits, safety, public-session plan
- [Performance](docs/PERFORMANCE.md) — measured load size, frame time, pen-to-ink and message latency
- [Case study](docs/CASE_STUDY.md) — the most interesting engineering problems
- [Parity matrix](docs/PARITY.md) · [Release status](docs/STATUS.md) · [Device checks](docs/DEVICE_CHECKLIST.md)

## Privacy and safety

- You can play without an account. Your profile and console customisation live in your browser's local storage.
- Sessions are private. Anyone with the link or room code can try to join.
- The room relay keeps a bounded replay buffer until the room expires so a dropped connection can catch up. Drawings you explicitly save to Scrapbook stay in this browser and are never uploaded by the scrapbook.
- HTTPS protects chat traffic in transit. The room relay reads messages to deliver them.
- People in a room can mute, block or report a guest. Structured abuse reports omit raw IP addresses.

## Known limitations

- Software WebGL can be slow. Low reduces 3D rendering work, and Flat view offers larger screens without WebGL.
- Some PictureChat shortcuts and model-specific sounds are approximations. See the [parity matrix](docs/PARITY.md).
- Physical-device testing and production deployment remain open. See the [release status](docs/STATUS.md).

## Credits

Built as an independent engineering project. All 3D geometry, pixel glyphs, UI sprites, charms, stickers and sound effects are original and generated in code. Hardware dimensions and behaviour were taken from public instruction manuals and specifications; sources are cited in [the parity matrix](docs/PARITY.md).

## Licence

DualScreen Space is free software under the [GNU General Public License, version 3 or later](LICENSE). Get the application source from the [DualScreen Space repository](https://github.com/danielbuva/dualscreen-space). See [licences and attribution](docs/LICENSES.md) and the [melonDS corresponding source offer](client/public/cores/melonds/SOURCE.md).
