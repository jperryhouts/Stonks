"use strict";

/** Split a single CSV line respecting RFC 4180 double-quote escaping. */
function parseCsvLine(line) {
    const fields = [];
    let i = 0;
    while (i <= line.length) {
        if (i === line.length) { fields.push(""); break; }
        if (line[i] === '"') {
            let field = "";
            i++; // skip opening quote
            while (i < line.length) {
                if (line[i] === '"') {
                    if (i + 1 < line.length && line[i + 1] === '"') {
                        field += '"'; i += 2; // escaped quote
                    } else {
                        i++; break; // closing quote
                    }
                } else {
                    field += line[i++];
                }
            }
            if (i < line.length && line[i] === ",") i++;
            fields.push(field);
        } else {
            const end = line.indexOf(",", i);
            if (end === -1) { fields.push(line.slice(i)); break; }
            fields.push(line.slice(i, end));
            i = end + 1;
        }
    }
    return fields;
}

/** Parse a CSV string into an array of objects keyed by header names. */
function csvToJson(text) {
    const lines = text.replace(/\r/g, "").trimEnd().split("\n");
    if (lines.length === 0) return [];
    const headers = parseCsvLine(lines[0]);
    return lines.slice(1).map(line => {
        const values = parseCsvLine(line);
        const row = {};
        headers.forEach((h, i) => { row[h] = values[i] ?? ""; });
        return row;
    });
}

module.exports = { parseCsvLine, csvToJson };
