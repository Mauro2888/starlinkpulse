import { afterEach, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { createElement } from "react";
import { DEFAULT_SETTINGS, MockBackend } from "@/lib/mock";
import { normalizeError } from "@/lib/errors";
import { MOCK_MODE_LABELS } from "@/lib/settings";
import type { Settings } from "@/types/models";
import { DataUsageCard } from "@/components/history/data-usage-card";

const SETTINGS_KEY = "starlinkpulse.mock.settings";

describe("simulation setting", () => {
  afterEach(() => localStorage.clear());

  it("defaults to real-dish-only and exposes only explicit off/on choices", () => {
    expect(DEFAULT_SETTINGS.mockMode).toBe("off");
    expect(MOCK_MODE_LABELS).toEqual({
      off: "Real dish only (default)",
      on: "Simulate dish data (opt in)",
    });
  });

  it("migrates legacy auto to off while preserving other browser settings", async () => {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ mockMode: "auto", readOnly: false, livePollIntervalS: 7 }),
    );

    const settings = await new MockBackend().invoke("get_settings") as Settings;

    expect(settings.mockMode).toBe("off");
    expect(settings.readOnly).toBe(false);
    expect(settings.livePollIntervalS).toBe(7);
    expect(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}")).toMatchObject({
      mockMode: "off",
      readOnly: false,
      livePollIntervalS: 7,
    });
  });

  it("reports and returns no dish data when simulation is off", async () => {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ mockMode: "off", mockProfile: "standard", readOnly: false }),
    );
    const backend = new MockBackend();

    await expect(backend.invoke("get_live_snapshot")).rejects.toMatchObject({ kind: "offline" });
    await expect(backend.invoke("get_history", { rangeMinutes: 60 })).resolves.toEqual([]);
    await expect(backend.invoke("get_events", { rangeMinutes: 60 })).resolves.toEqual([]);
    await expect(backend.invoke("get_location_stats")).resolves.toEqual([]);
    await expect(backend.invoke("get_energy", { days: 14 })).resolves.toEqual([]);

    const connection = await backend.invoke("get_connection_status") as {
      state: string;
      lastSuccessMs: number | null;
    };
    expect(connection).toMatchObject({ state: "offline", lastSuccessMs: null });

    const capabilities = await backend.invoke("get_capabilities") as {
      isMock: boolean;
      canReboot: boolean;
      hasRouter: boolean;
    };
    expect(capabilities).toMatchObject({ isMock: false, canReboot: false, hasRouter: false });

    await expect(backend.invoke("get_wifi_devices")).resolves.toMatchObject({
      available: false,
      devices: [],
    });
  });

  it("shows data usage as unavailable rather than fabricating zero usage when simulation is off", async () => {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ mockMode: "off", mockProfile: "standard" }),
    );
    const backend = new MockBackend();
    const error = await backend.invoke("get_data_usage", { days: 31 }).then(
      () => null,
      normalizeError,
    );

    if (!error) throw new Error("Expected data usage to be unavailable while simulation is off.");
    expect(error).toMatchObject({ kind: "offline" });
    render(createElement(DataUsageCard, { data: null, error }));

    expect(screen.getByText(/couldn't load data usage/i)).toBeInTheDocument();
    expect(screen.getByText(/dish is not reachable/i)).toBeInTheDocument();
    expect(screen.queryByText(/0 B|1970/i)).not.toBeInTheDocument();
  });

  it("restores simulator behavior explicitly when switched on", async () => {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ mockMode: "off", mockProfile: "standard", readOnly: false }),
    );
    const backend = new MockBackend();
    const settings = await backend.invoke("get_settings") as Settings;
    settings.mockMode = "on";

    const saved = await backend.invoke("update_settings", { settings }) as Settings;
    expect(saved.mockMode).toBe("on");
    expect(await backend.invoke("get_connection_status")).toMatchObject({ state: "mock" });
    expect(await backend.invoke("get_capabilities")).toMatchObject({ isMock: true });
    expect(await backend.invoke("get_live_snapshot")).toBeTruthy();
    expect(await backend.invoke("get_history", { rangeMinutes: 60 })).not.toEqual([]);
  });

  it("emits capability and connection events when switching modes", async () => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ mockMode: "on", mockProfile: "standard" }));
    const backend = new MockBackend();
    const settings = await backend.invoke("get_settings") as Settings;
    const capabilityStates: boolean[] = [];
    const connectionStates: string[] = [];
    await backend.listen("capabilities", (payload) => {
      capabilityStates.push((payload as { isMock: boolean }).isMock);
    });
    await backend.listen("connection-status", (payload) => {
      connectionStates.push((payload as { state: string }).state);
    });

    settings.mockMode = "off";
    await backend.invoke("update_settings", { settings });

    expect(capabilityStates).toEqual([false]);
    expect(connectionStates).toEqual(["offline"]);
  });
});
