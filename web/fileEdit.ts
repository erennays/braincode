/**
 * A text area only keeps "\n". `restore` puts the line endings of the file back.
 * A file that mixes them cannot be edited here without changing lines nobody touched.
 */
export function fileEdit(before: string) {
  const text = before.replace(/\r\n?/g, "\n");
  const crlf = before.includes("\r\n");
  return { text, possible: before === (crlf ? text.replace(/\n/g, "\r\n") : text), restore: (next: string) => crlf ? next.replace(/\n/g, "\r\n") : next };
}
