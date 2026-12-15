export interface Machine {
  name: string;
  token: string;
}

export interface Config {
  machines: Machine[];
  db: string;
  port: number;
  readDays: number;
  unreadDays: number;
  sessionDays: number;
  onlineMinutes: number;
}

/** A deployment setting the server can't start with. The message never contains a token. */
export class ConfigError extends Error {
  override name = "ConfigError";
}

type Env = Record<string, string | undefined>;

/** Reads the settings in `docs/design.md`, "Configuration". An empty variable counts as unset. */
export function loadConfig(env: Env): Config {
  const setting = (variable: string): string | undefined => env[variable] || undefined;
  const wholeNumber = (variable: string, fallback: number, min: number, max: number, rule: string): number => {
    const value = setting(variable);
    if (value === undefined) return fallback;
    const number = Number(value);
    if (!/^\d+$/.test(value) || number < min || number > max) {
      throw new ConfigError(`${variable} must be a whole number ${rule}`);
    }
    return number;
  };
  const positive = (variable: string, fallback: number): number =>
    wholeNumber(variable, fallback, 1, Number.MAX_SAFE_INTEGER, "above 0");

  return {
    machines: parseMachines(setting("TELEGRAPH_MACHINES") ?? ""),
    db: setting("TELEGRAPH_DB") ?? "/data/telegraph.db",
    port: wholeNumber("PORT", 8080, 0, 65535, "from 0 to 65535"),
    readDays: positive("TELEGRAPH_READ_DAYS", 7),
    unreadDays: positive("TELEGRAPH_UNREAD_DAYS", 30),
    sessionDays: positive("TELEGRAPH_SESSION_DAYS", 30),
    onlineMinutes: positive("TELEGRAPH_ONLINE_MINUTES", 10),
  };
}

function parseMachines(value: string): Machine[] {
  if (value === "") {
    throw new ConfigError("TELEGRAPH_MACHINES is required: name:token pairs, comma-separated");
  }
  const machines: Machine[] = [];
  value.split(",").forEach((entry, index) => {
    const colon = entry.indexOf(":");
    if (colon === -1) {
      throw new ConfigError(`TELEGRAPH_MACHINES entry ${index + 1} is not name:token`);
    }
    const name = entry.slice(0, colon);
    if (!/^[a-z0-9]{1,16}$/.test(name)) {
      throw new ConfigError(
        `TELEGRAPH_MACHINES entry ${index + 1}: the name must be 1 to 16 characters of a-z and 0-9`,
      );
    }
    const token = entry.slice(colon + 1);
    if (!/^\S{32,}$/.test(token)) {
      throw new ConfigError(
        `TELEGRAPH_MACHINES entry ${index + 1} (${name}): the token must be at least 32 characters, with no whitespace`,
      );
    }
    if (machines.some((machine) => machine.name === name)) {
      throw new ConfigError(`TELEGRAPH_MACHINES names ${name} twice`);
    }
    const sharing = machines.find((machine) => machine.token === token);
    if (sharing) {
      throw new ConfigError(`TELEGRAPH_MACHINES gives ${sharing.name} and ${name} the same token`);
    }
    machines.push({ name, token });
  });
  return machines;
}
