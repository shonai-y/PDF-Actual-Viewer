/**
 * MyMemory Translation API（無料・キー不要・通信必須）
 * https://mymemory.translated.net/doc/spec.php
 * 無料匿名利用では「クエリは最大約500文字」制限になることがあり、長文は分割が必須。
 * 長文・高頻度利用は別サービス（DeepL 等）への切替を推奨。
 */

export type TranslateLangCode = "ja" | "en" | "vi" | "ko";

/** MyMemory が返す QUERY LENGTH LIMIT（500）未満に収める（URL長・全角との余裕） */
const MAX_CHARS = 450;

export function translateLangLabel(code: TranslateLangCode): string {
  switch (code) {
    case "ja":
      return "日本語";
    case "en":
      return "英語";
    case "vi":
      return "ベトナム語";
    case "ko":
      return "韓国語";
    default:
      return code;
  }
}

export async function translateWithMyMemory(
  text: string,
  source: TranslateLangCode,
  target: TranslateLangCode
): Promise<string> {
  const trimmed = text.trim();
  if (!trimmed) {
    return "";
  }
  if (source === target) {
    return text;
  }
  if (trimmed.length > MAX_CHARS) {
    throw new Error(`一度に翻訳できるのは約${MAX_CHARS}文字までです。文章を分割してください。`);
  }

  const url =
    "https://api.mymemory.translated.net/get?" +
    new URLSearchParams({
      q: trimmed,
      langpair: `${source}|${target}`,
    }).toString();

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`翻訳APIエラー: HTTP ${response.status}`);
  }

  const data = (await response.json()) as {
    responseStatus?: number;
    responseDetails?: string;
    responseData?: { translatedText?: string };
  };

  const status = data.responseStatus;
  if (typeof status === "number" && status !== 200) {
    const detail = data.responseDetails || "翻訳に失敗しました";
    throw new Error(detail);
  }

  const out = data.responseData?.translatedText;
  if (!out || typeof out !== "string") {
    throw new Error("翻訳結果が空でした");
  }
  return out;
}

/** PDF 全文など長文を API 上限で分割して順に翻訳 */
export function chunkTextForApi(text: string, maxChars: number = MAX_CHARS): string[] {
  const t = text.replace(/\r\n/g, "\n").trim();
  if (!t) return [];
  if (t.length <= maxChars) return [t];

  const blocks = t.split(/\n{2,}/);
  const chunks: string[] = [];
  let cur = "";

  const pushCur = () => {
    if (cur.trim()) chunks.push(cur.trim());
    cur = "";
  };

  for (const block of blocks) {
    const b = block.trim();
    if (!b) continue;
    if (b.length > maxChars) {
      pushCur();
      for (let i = 0; i < b.length; i += maxChars) {
        chunks.push(b.slice(i, i + maxChars));
      }
      continue;
    }
    const next = cur ? `${cur}\n\n${b}` : b;
    if (next.length <= maxChars) {
      cur = next;
    } else {
      pushCur();
      cur = b;
    }
  }
  pushCur();
  return chunks;
}

export async function translateLongText(
  text: string,
  source: TranslateLangCode,
  target: TranslateLangCode
): Promise<string> {
  if (source === target) return text;
  const parts = chunkTextForApi(text);
  if (parts.length === 0) return "";
  const out: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const piece = await translateWithMyMemory(parts[i], source, target);
    out.push(piece);
  }
  return out.join("\n\n");
}

/**
 * PDFテキストスパン配列など、並び順を保ったまま各要素だけ翻訳する。
 * 要素数は変わらない（空白のみはスキップして元を維持）。
 */
export async function translateTextItemsPreservingLayout(
  items: readonly string[],
  source: TranslateLangCode,
  target: TranslateLangCode,
  options?: { concurrency?: number; gapMs?: number }
): Promise<string[]> {
  if (source === target) return [...items];
  const concurrency = Math.min(12, Math.max(1, options?.concurrency ?? 5));
  const gapMs = options?.gapMs ?? 160;
  const out: string[] = items.slice();

  type Job = { i: number; text: string };
  const jobs: Job[] = [];
  for (let i = 0; i < items.length; i++) {
    const raw = items[i] ?? "";
    if (raw.trim().length === 0) continue;
    jobs.push({ i, text: raw });
  }

  async function runJob(job: Job) {
    try {
      out[job.i] = await translateLongText(job.text, source, target);
    } catch {
      out[job.i] = job.text;
    }
  }

  for (let b = 0; b < jobs.length; b += concurrency) {
    const batch = jobs.slice(b, b + concurrency);
    await Promise.all(batch.map(runJob));
    if (gapMs > 0 && b + concurrency < jobs.length) {
      await new Promise((r) => setTimeout(r, gapMs));
    }
  }

  return out;
}
