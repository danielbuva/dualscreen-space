# DualScreen Shop

Power on the console and open **Shop** from the home menu. Use the touch screen or the directional pad to browse. **A** opens a title or activates the selected action. **B** goes back. The **Shop controls** disclosure exposes the catalog and file picker as named browser controls.

**Get (free)** opens the author’s release page in a new tab. Download the listed release, unpack it if needed, and return to the Shop to choose its `.nds` file. **Add your own file** uses the same local importer with any `.nds` game file you have permission to use. The top screen shows original Shop illustrations, a description, author credits, and licence terms.

- On **DualScreen Camera** and **Camera XL**, the title appears after **Shop** on the home menu. Select its icon and press **A** or tap **Start**. The cartridge slot stays independent.
- On **DualScreen** and **DualScreen Lite**, the file becomes a card on your shelf. Insert it through **Games** or the 3D shelf, then launch the card from the home menu.

## Official sources and file checks

The deployed page’s connection policy limits network reads to the app’s own origin and configured service connections. **Get** uses the official-page flow for every title. The Shop serves no game binaries and leaves browser downloads to the official sites.

The importer checks the cartridge header, checksum, and section bounds for every file. It also checks the byte count and SHA-256 for catalog releases with recorded fingerprints. Those values refer to the extracted `.nds` file where a release comes as an archive. When an author updates a release, review the licence and file fingerprint before updating the listing. Unlisted releases can be imported through **Add your own file**.

The official Pong author site points to GitLab. A review of the pinned project API download confirmed CORS and the listed SHA-256. Automatic retrieval would also require the deployed connection policy to allow that origin. The Wordle and Spelunky release asset downloads lacked CORS permission in the browser-origin check. Anguna is distributed with a required archive readme, and other titles have separate asset terms or setup requirements. [Pong project](https://pongds.aldatsa.eus/) · [Source and licence review](HOMEBREW.md)

Doom with Freedoom, WolveSlayer, and OpenLiero need companion data or launcher support beyond what the browser emulator provides. The Shop shows that setup requirement on each title page. An imported file can pass library validation and still need a compatible setup to run.

## Local storage and backups

The Camera menu installs one icon per game file in the library’s IndexedDB database. An installed title and an identical shelf card share the ROM and battery save. Device backups include game bytes, stored saves, and shelf cards. Camera menu icons are local metadata. After restoring a backup on a new device, select the same file through the Shop to restore its icon and reconnect its save. Device erase clears the downloads with the rest of the library.
