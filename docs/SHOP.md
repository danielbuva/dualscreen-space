# DualScreen Shop

Power on the console and open **Shop** from the home menu. Use the touch screen or the directional pad to browse. **A** opens a title or activates the selected action. **B** goes back. The **Shop controls** disclosure exposes the catalog and file picker as named browser controls.

On compatible consoles, **Get (free)** downloads Healz directly from the developer’s GitHub repository. The Shop shows the byte count and percentage as it downloads. Select **Cancel download** or press **B** to stop. If the download fails, use **Official page**, then return to the Shop to choose the file.

For the other titles, **Get (free)** opens the author’s release page in a new tab. Download the listed release, unpack it if needed, and return to the Shop to choose its game file. The **Advance** section lists titles that use `.gba` files. **Add your own file** accepts `.nds` and `.gba` game files you have permission to use. The top screen shows original Shop illustrations, a description, author credits, and licence terms.

- On **DualScreen Camera** and **Camera XL**, compatible titles appear after **Shop** on the home menu. Select the icon and press **A** or tap **Start**. Advance cartridges need a DualScreen or DualScreen Lite.
- On **DualScreen** and **DualScreen Lite**, the file becomes a card on your shelf. Insert it through **Games** or the 3D shelf, then launch the card from the home menu.

## Official sources and file checks

The Shop fetches direct releases only after you select **Get (free)**, using the developer’s host from the title details. The deployed page’s connection policy derives the allowed download origins from the catalog. Healz uses `https://raw.githubusercontent.com`. DualScreen Space serves no game files. The library verifies the exact byte count and SHA-256 before saving a direct download locally. Game names and checksums are kept out of analytics.

The importer checks the cartridge header and its checksum. For dual-screen files it also checks the section bounds. When you pick a catalog file with a recorded import fingerprint, it checks the byte count and SHA-256 of the cartridge file after extraction. Manual Advance imports use cartridge header validation. Unlisted releases can be imported through **Add your own file**.

The Wordle and Spelunky release downloads require the official-page flow because their hosts omit cross-origin permission. Spelunky’s repository copy differs from the catalogued release. Anguna is distributed with a required archive readme, and other titles have separate asset terms or setup requirements. [Source and licence review](HOMEBREW.md)

Doom with Freedoom, WolveSlayer, and OpenLiero need companion data or launcher support beyond what the browser emulator provides. The Shop shows that setup requirement on each title page. An imported file can pass library validation and still need a compatible setup to run.

## Local storage and backups

The Camera menu installs one icon per game file in the library’s IndexedDB database. An installed title and an identical shelf card share the ROM and battery save. To play offline, reopen the app after its first online visit and launch the game while connected so the matching emulator is cached. Device backups include game bytes, stored saves, and shelf cards. Camera menu icons are local metadata. After restoring a backup on a new device, select the same file through the Shop to restore its icon and reconnect its save. Device erase clears the downloads with the rest of the library.
