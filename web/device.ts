export function readDevice(key: string): unknown {
  try { return JSON.parse(localStorage.getItem("braincode." + key) ?? "null"); }
  catch { return null; }
}

export function writeDevice(key: string, value: unknown) {
  try { localStorage.setItem("braincode." + key, JSON.stringify(value)); }
  catch { /* Device preferences are optional. The current view keeps working. */ }
}
