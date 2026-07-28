export type ManifestRow = {
  audioId: string;
  audioFile: string;
  referenceText: string;
};

type RawRow = Record<string, unknown>;

function normalizeRow(row: RawRow, index: number): ManifestRow {
  const audioId = String(row.audio_id ?? row.id ?? "").trim();
  const audioFile = String(
    row.audio_file ?? row.audio ?? row.filename ?? "",
  ).trim();
  const referenceText = String(
    row.reference_text ?? row.text ?? row.transcript ?? "",
  ).trim();

  if (!audioId || !audioFile || !referenceText) {
    throw new Error(
      `第 ${index + 1} 条缺少 audio_id、audio_file 或 reference_text。`,
    );
  }

  return { audioId, audioFile, referenceText };
}

function parseCsvRows(source: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    const next = source[index + 1];

    if (character === '"' && quoted && next === '"') {
      field += '"';
      index += 1;
    } else if (character === '"') {
      quoted = !quoted;
    } else if (character === "," && !quoted) {
      row.push(field);
      field = "";
    } else if ((character === "\n" || character === "\r") && !quoted) {
      if (character === "\r" && next === "\n") index += 1;
      row.push(field);
      if (row.some((value) => value.trim())) rows.push(row);
      row = [];
      field = "";
    } else {
      field += character;
    }
  }

  row.push(field);
  if (row.some((value) => value.trim())) rows.push(row);
  return rows;
}

function parseCsv(source: string): RawRow[] {
  const rows = parseCsvRows(source.replace(/^\uFEFF/, ""));
  if (rows.length < 2) return [];

  const headers = rows[0].map((header) => header.trim());
  return rows.slice(1).map((values) =>
    Object.fromEntries(
      headers.map((header, index) => [header, values[index] ?? ""]),
    ),
  );
}

export function parseManifest(filename: string, source: string): ManifestRow[] {
  const extension = filename.toLowerCase().split(".").pop();
  let rawRows: RawRow[];

  if (extension === "json") {
    const parsed: unknown = JSON.parse(source);
    const candidate =
      typeof parsed === "object" &&
      parsed !== null &&
      "tasks" in parsed &&
      Array.isArray(parsed.tasks)
        ? parsed.tasks
        : parsed;
    if (!Array.isArray(candidate)) {
      throw new Error("JSON 清单必须是数组，或包含 tasks 数组。");
    }
    rawRows = candidate as RawRow[];
  } else if (extension === "jsonl") {
    rawRows = source
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => JSON.parse(line) as RawRow);
  } else if (extension === "csv") {
    rawRows = parseCsv(source);
  } else {
    throw new Error("仅支持 .csv、.json 或 .jsonl 清单。");
  }

  if (rawRows.length === 0) throw new Error("清单中没有任务。");
  return rawRows.map(normalizeRow);
}

export function baseName(path: string) {
  return path.split(/[\\/]/).pop() ?? path;
}
