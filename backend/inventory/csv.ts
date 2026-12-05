/**
 * Minimal RFC 4180 CSV reader: quoted fields, doubled quotes, line breaks
 * inside quotes, CRLF or LF endings and a leading byte order mark. The
 * delimiter (comma, semicolon or tab) is detected from the first line, since
 * Excel in some regions saves "CSV" with semicolons.
 */
export function parseCsv(input: string): string[][] {
  const textValue = input.replace(/^﻿/, "");
  const delimiter = detectDelimiter(textValue);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  for (let index = 0; index < textValue.length; index++) {
    const char = textValue[index];
    if (quoted) {
      if (char === '"') {
        if (textValue[index + 1] === '"') {
          field += '"';
          index++;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
    } else if (char === '"' && field === "") {
      quoted = true;
    } else if (char === delimiter) {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && textValue[index + 1] === "\n") index++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }

  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function detectDelimiter(textValue: string): string {
  let firstLine = "";
  let quoted = false;
  for (const char of textValue) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === "\n" || char === "\r")) break;
    if (!quoted) firstLine += char;
  }
  const counts = [",", ";", "\t"].map((delimiter) => [delimiter, firstLine.split(delimiter).length - 1] as const);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ",";
}
