import { describe, expect, it } from "vitest";
import { migrateStore, useStore } from "../../../client/src/store/profile";

describe("console hardware migration", () => {
  it("defaults a new device to the original DualScreen", () => {
    expect(useStore.getInitialState().hardware).toMatchObject({ model: "phat", shell: "platinum-silver" });
  });

  it("uses the previous default when the saved profile predates a model choice", () => {
    const merge = useStore.persist.getOptions().merge!;
    expect(merge({ view: "flat" }, useStore.getInitialState()).hardware.model).toBe("lite");
  });

  it("defaults a profile without hardware to DS Lite", () => {
    const { hardware } = migrateStore({}, 2);
    expect(hardware).toMatchObject({
      model: "lite",
      shell: "polar-white",
      shellByModel: { lite: "polar-white" },
      buttons: "default",
      stylus: "default",
      charm: null,
      strap: null,
    });
  });

  it("preserves an existing Lite shell, accessories, profile and system settings", () => {
    const previous = {
      hardware: { model: "lite", shell: "ice-blue", stylus: "silver", charm: "star", strap: "blue" },
      profile: { nickname: "Ann", configured: true, color: 4 },
      settings: { brightness: 1, clockOffsetMs: 3600, alarm: { enabled: true, hour: 8, minute: 30 } },
      view: "flat",
    };
    expect(migrateStore(previous, 2)).toMatchObject({
      ...previous,
      hardware: { ...previous.hardware, shellByModel: { lite: "ice-blue" } },
    });
  });

  it("keeps a saved model and assigns a compatible shell while remembering the old Lite colour", () => {
    const { hardware } = migrateStore({ hardware: { model: "dsixl", shell: "jet-black" } }, 2);
    expect(hardware).toMatchObject({
      model: "dsixl",
      shell: "burgundy",
      shellByModel: { lite: "jet-black", dsixl: "burgundy" },
    });
  });

  it("keeps a valid model-specific colour and recovers invalid legacy identifiers", () => {
    expect(migrateStore({ hardware: { model: "phat", shell: "electric-blue" } }, 2).hardware)
      .toMatchObject({ model: "phat", shell: "electric-blue", shellByModel: { phat: "electric-blue" } });
    expect(migrateStore({ hardware: { model: "toString", shell: "__proto__" } }, 2).hardware)
      .toMatchObject({ model: "lite", shell: "polar-white" });
  });

  it("recalls each model's last colour when switching", () => {
    const original = useStore.getState().hardware;
    const { setHardware } = useStore.getState();
    try {
      setHardware({ model: "lite", shell: "coral-pink", charm: "star" });
      setHardware({ model: "dsi", shell: "light-blue" });
      setHardware({ model: "lite" });
      expect(useStore.getState().hardware).toMatchObject({ shell: "coral-pink", charm: "star" });
      setHardware({ model: "dsi" });
      expect(useStore.getState().hardware).toMatchObject({ shell: "light-blue", charm: "star" });
    } finally {
      useStore.setState({ hardware: original });
    }
  });
});
