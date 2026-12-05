import { afterEach, describe, expect, it, vi } from "vitest";
import { DSiMenuApp } from "../../../client/src/os/apps/DSiMenuApp";
import { createSystemMenu, MenuApp } from "../../../client/src/os/apps/MenuApp";
import { useStore } from "../../../client/src/store/profile";

vi.mock("../../../client/src/os/System", () => ({
  system: { hasApp: () => false, register: vi.fn(), subscribe: vi.fn() },
}));

const originalHardware = useStore.getState().hardware;
afterEach(() => useStore.setState({ hardware: originalHardware }));

describe("system menu routing", () => {
  it.each(["dsi", "dsixl"] as const)("uses the DSi carousel for %s", (model) => {
    useStore.getState().setHardware({ model });
    expect(createSystemMenu()).toBeInstanceOf(DSiMenuApp);
  });

  it.each(["phat", "lite"] as const)("uses the DS menu for %s", (model) => {
    useStore.getState().setHardware({ model });
    expect(createSystemMenu()).toBeInstanceOf(MenuApp);
  });

  it("picks up a model swap on the next menu launch", () => {
    const existingMenu = createSystemMenu();
    useStore.getState().setHardware({ model: "dsi" });
    expect(existingMenu).toBeInstanceOf(MenuApp);
    expect(createSystemMenu()).toBeInstanceOf(DSiMenuApp);
  });
});
