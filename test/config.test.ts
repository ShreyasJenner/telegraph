import { describe, expect, test } from "vitest";
import { ConfigError, loadConfig } from "../src/config.js";

const laptopToken = "l".repeat(32);
const desktopToken = "d".repeat(40);
const machines = `laptop1:${laptopToken},desktop:${desktopToken}`;

describe("loadConfig", () => {
  test("reads machines and applies defaults for the other settings", () => {
    expect(loadConfig({ TELEGRAPH_MACHINES: machines })).toEqual({
      machines: [
        { name: "laptop1", token: laptopToken },
        { name: "desktop", token: desktopToken },
      ],
      db: "/data/telegraph.db",
      port: 8080,
      readDays: 7,
      unreadDays: 30,
      sessionDays: 30,
      onlineMinutes: 10,
    });
  });

  test.each([
    ["missing", {}],
    ["empty", { TELEGRAPH_MACHINES: "" }],
  ])("refuses TELEGRAPH_MACHINES when it is %s", (_case, env) => {
    expect(() => loadConfig(env)).toThrow(new ConfigError("TELEGRAPH_MACHINES is required: name:token pairs, comma-separated"));
  });

  test.each([
    ["has no colon", `laptop1${laptopToken}`, 1],
    ["is empty", `laptop1:${laptopToken},`, 2],
  ])("refuses a machine entry that %s", (_case, value, entry) => {
    expect(() => loadConfig({ TELEGRAPH_MACHINES: value })).toThrow(
      new ConfigError(`TELEGRAPH_MACHINES entry ${entry} is not name:token`),
    );
  });

  test.each([
    ["is empty", ""],
    ["has a capital", "Laptop1"],
    ["has a hyphen", "lap-top"],
    ["is longer than 16 characters", "a".repeat(17)],
  ])("refuses a machine name that %s", (_case, name) => {
    expect(() => loadConfig({ TELEGRAPH_MACHINES: `desktop:${desktopToken},${name}:${laptopToken}` })).toThrow(
      new ConfigError("TELEGRAPH_MACHINES entry 2: the name must be 1 to 16 characters of a-z and 0-9"),
    );
  });

  test("accepts a 16-character machine name", () => {
    const name = "a".repeat(16);
    expect(loadConfig({ TELEGRAPH_MACHINES: `${name}:${laptopToken}` }).machines).toEqual([{ name, token: laptopToken }]);
  });

  test.each([
    ["is shorter than 32 characters", "s".repeat(31)],
    ["has a space", `${"s".repeat(16)} ${"s".repeat(16)}`],
  ])("refuses a token that %s", (_case, token) => {
    expect(() => loadConfig({ TELEGRAPH_MACHINES: `desktop:${desktopToken},laptop1:${token}` })).toThrow(
      new ConfigError("TELEGRAPH_MACHINES entry 2 (laptop1): the token must be at least 32 characters, with no whitespace"),
    );
  });

  test("refuses a duplicate machine name", () => {
    expect(() => loadConfig({ TELEGRAPH_MACHINES: `laptop1:${laptopToken},laptop1:${desktopToken}` })).toThrow(
      new ConfigError("TELEGRAPH_MACHINES names laptop1 twice"),
    );
  });

  test("refuses two machines sharing a token", () => {
    expect(() => loadConfig({ TELEGRAPH_MACHINES: `laptop1:${laptopToken},desktop:${laptopToken}` })).toThrow(
      new ConfigError("TELEGRAPH_MACHINES gives laptop1 and desktop the same token"),
    );
  });

  test("reads every setting that is set", () => {
    expect(
      loadConfig({
        TELEGRAPH_MACHINES: machines,
        TELEGRAPH_DB: "/tmp/t.db",
        PORT: "0",
        TELEGRAPH_READ_DAYS: "1",
        TELEGRAPH_UNREAD_DAYS: "2",
        TELEGRAPH_SESSION_DAYS: "3",
        TELEGRAPH_ONLINE_MINUTES: "4",
      }),
    ).toMatchObject({ db: "/tmp/t.db", port: 0, readDays: 1, unreadDays: 2, sessionDays: 3, onlineMinutes: 4 });
  });

  test("treats an empty setting as unset", () => {
    expect(
      loadConfig({ TELEGRAPH_MACHINES: machines, TELEGRAPH_DB: "", PORT: "", TELEGRAPH_READ_DAYS: "" }),
    ).toMatchObject({ db: "/data/telegraph.db", port: 8080, readDays: 7 });
  });

  test.each([
    ["PORT", "http"],
    ["PORT", "-1"],
    ["PORT", "65536"],
    ["PORT", "80.5"],
  ])("refuses %s=%s", (variable, value) => {
    expect(() => loadConfig({ TELEGRAPH_MACHINES: machines, [variable]: value })).toThrow(
      new ConfigError("PORT must be a whole number from 0 to 65535"),
    );
  });

  test.each([
    ["TELEGRAPH_READ_DAYS", "seven"],
    ["TELEGRAPH_UNREAD_DAYS", "0"],
    ["TELEGRAPH_SESSION_DAYS", "-30"],
    ["TELEGRAPH_ONLINE_MINUTES", "1.5"],
  ])("refuses %s=%s", (variable, value) => {
    expect(() => loadConfig({ TELEGRAPH_MACHINES: machines, [variable]: value })).toThrow(
      new ConfigError(`${variable} must be a whole number above 0`),
    );
  });
});
