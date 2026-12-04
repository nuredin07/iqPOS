export type CafeConnection = {
  businessCode: string;
};

const CONNECTION_KEY = "cafe-connection";

export function getConnection(): CafeConnection | null {
  try {
    const saved = localStorage.getItem(CONNECTION_KEY);

    if (!saved) {
      // Backwards compatibility with the previous connection format.
      const oldSaved = localStorage.getItem("cafe-connection");

      if (!oldSaved) return null;

      const parsed = JSON.parse(oldSaved);

      if (parsed.businessCode) {
        return {
          businessCode: parsed.businessCode.trim(),
        };
      }

      return null;
    }

    const parsed = JSON.parse(saved);

    if (!parsed.businessCode) return null;

    return {
      businessCode: String(parsed.businessCode).trim(),
    };
  } catch {
    return null;
  }
}

export function saveConnection(businessCode: string): void {
  localStorage.setItem(
    CONNECTION_KEY,
    JSON.stringify({
      businessCode: businessCode.trim(),
    })
  );
}

export function clearConnection(): void {
  localStorage.removeItem(CONNECTION_KEY);
}