# Console menu

The HUD Menu button opens a compact console deck. On a wide screen the deck hangs below the button. On touch and narrow screens it opens above the toolbar. The four models and current shell palette form the top of the deck. Quick actions and destination keys sit underneath in a grid, with the private-session controls along the bottom.

## Destinations

| Entry | Purpose and interaction |
| --- | --- |
| Power on, Flat view / 3D view | Direct console actions. Power closes the deck after use. Changing view keeps the deck available and updates its keys. |
| Console models and colours | Four text-only model buttons sit side by side. The colour fan opens under the selected model, including the current custom finish when present. |
| Flat screen layout | A wide switchboard holds the four screen arrangements and the swap or show action. |
| Theme | A short lozenge holds the appearance selector and the OLED switch. |
| Graphics | A tuning bench holds the preset, Environments disclosure, rendering overrides, and camera zoom speed. Camera Focus, Lock camera, lid, and orientation retain their direct positions on the toolbar. |
| Keybinds | A wider binding matrix keeps console, keyboard, and controller columns aligned. Binding input owns its keys until it finishes or is canceled. |
| Accessories | A work tray groups the stylus, charms, straps, and stickers. Design shell opens the lid editor with its artwork canvas and placement controls. Saved consoles and Photograph console open their respective configuration and capture workspaces. |
| Games | A wide card shelf expands from the Games key. Inserted and stored cards have their own slots. The free homebrew catalog opens within the shelf alongside import and save actions. Keybinds opens the binding matrix. Device data opens a focused backup, restore, and erase workspace with its existing safeguards. |
| People | The live room-count key expands into a narrow roster with aligned safety actions and a disclosure for saved mutes and blocks. |
| Private session and Invite | The revealed code sits on the Private session line above the copy and reveal controls. The invite key opens a focused card for links and QR codes. Incoming invitations can open on their own before the menu is visited. |
| PictureChat controls | A focused sheet exposes chat input and composer actions when the app is active. |
| Scrapbook | A wide album opens from its key. The drawing display lays saved entries out as a gallery, with draft or selection actions before the gallery. |
| Console setup | A focused form available during startup keeps setup fields and their confirmation together. |
| Public rooms and Public chat data | When available, discovery opens a room-and-rules sheet that steps into lobby and compose views. Guest data and appeal stay in dedicated disclosures or a focused data sheet. |
| Feedback and About | Feedback opens a focused report form with a scrollable diagnostic preview. The product name opens About, which links to the source, the author’s GitHub profile, and the legal credits. |

## Motion and navigation

The selected key becomes the back edge of its workspace. The menu measures its visible frame and that key, lays out the destination at its natural height and suitable width, then inverts the geometry using transforms and a rounded mask. The old content fades early and the destination fades and scales in as the spring settles. Back returns the same key to its original slot. An interrupted move keeps the current painted bounds and velocity. Async content fits into the available workspace as it arrives and taller destinations scroll inside the shell. Native dialogs retain their modal behavior and the menu remains their point of return.

Tab follows normal focus order. Arrow keys move between controls by direction and proximity. Native inputs, radios, and binding capture handle their own keys. Escape unwinds the current disclosure or workspace before closing the deck. Focus returns to the originating key, or Menu when the deck closes through the keyboard. Reduced motion applies the new geometry immediately with a brief opacity blend.

The surfaces borrow from handheld firmware through molded edges, a cut-in hinge, crisp type, and restrained depth. Light, dark, and OLED derive their colours from the shell theme. The tray uses solid surfaces and the shared motion tokens without blur or ornamental effects.
