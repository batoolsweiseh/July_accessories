export type ProductPiece = {
  name: string;
  price: number;
  hasColors?: boolean; // خيارات ألوان (ذهبي / فضي)
};

/**
 * Extracts a balanced JSON array from a `[tagName:[...]]` marker inside `description`.
 */
function extractTaggedJsonArray(description: string, tagName: string): any[] | null {
  const prefix = `[${tagName}:`;
  const startIdx = description.indexOf(prefix);
  if (startIdx === -1) return null;

  const afterPrefix = description.slice(startIdx + prefix.length);
  if (!afterPrefix.startsWith("[")) {
    const legacyMatch = afterPrefix.match(/^([\s\S]*?)\]/);
    if (!legacyMatch) return null;
    try {
      const parsed = JSON.parse(legacyMatch[1]);
      return Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < afterPrefix.length; i++) {
    const ch = afterPrefix[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\" && inString) {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (!inString) {
      if (ch === "[") depth++;
      else if (ch === "]") {
        depth--;
        if (depth === 0) {
          const jsonStr = afterPrefix.slice(0, i + 1);
          try {
            const parsed = JSON.parse(jsonStr);
            return Array.isArray(parsed) ? parsed : null;
          } catch {
            return null;
          }
        }
      }
    }
  }

  return null;
}

/**
 * Strips all occurrences of `[tagName:[...]]` from a description string.
 */
function stripTaggedJsonBlock(text: string, tagName: string): string {
  const prefix = `[${tagName}:`;
  let result = text;

  while (true) {
    const startIdx = result.indexOf(prefix);
    if (startIdx === -1) break;

    const rest = result.slice(startIdx + prefix.length);
    let endOffset = -1;

    if (rest.startsWith("[")) {
      let depth = 0;
      let inString = false;
      let escaped = false;
      for (let i = 0; i < rest.length; i++) {
        const ch = rest[i];
        if (escaped) {
          escaped = false;
          continue;
        }
        if (ch === "\\" && inString) {
          escaped = true;
          continue;
        }
        if (ch === '"') {
          inString = !inString;
          continue;
        }
        if (!inString) {
          if (ch === "[") depth++;
          else if (ch === "]") {
            depth--;
            if (depth === 0) {
              // Expect closing `]` of `[tagName:...]` right after the array
              endOffset = rest[i + 1] === "]" ? i + 2 : i + 1;
              break;
            }
          }
        }
      }
    }

    if (endOffset === -1) {
      const closingIdx = rest.indexOf("]");
      if (closingIdx === -1) break;
      endOffset = closingIdx + 1;
    }

    const before = result.slice(0, startIdx).trimEnd();
    const after = result.slice(startIdx + prefix.length + endOffset).trimStart();
    result = before && after ? `${before} ${after}` : before || after;
  }

  return result;
}

export function parseProductPieces(description?: string | null): ProductPiece[] {
  if (!description) return [];
  const parsed = extractTaggedJsonArray(description, "pieces");
  if (!parsed) return [];

  return parsed
    .filter((p) => p && typeof p.name === "string" && !isNaN(Number(p.price)))
    .map((p) => ({
      name: p.name.trim(),
      price: Number(p.price),
      hasColors: !!p.hasColors || p.colors === "all" || p.colors === "gold" || p.colors === "silver",
    }));
}

export function parseProductImages(description?: string | null): string[] {
  if (!description) return [];
  const parsed = extractTaggedJsonArray(description, "images");
  if (!parsed) return [];

  return parsed
    .filter((u): u is string => typeof u === "string" && u.trim().length > 0)
    .map((u) => u.trim());
}

export function buildProductImagesList(
  primaryImageUrl?: string | null,
  description?: string | null
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  const pushUnique = (u?: string | null) => {
    const trimmed = u?.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    result.push(trimmed);
  };

  pushUnique(primaryImageUrl);
  for (const extra of parseProductImages(description)) {
    pushUnique(extra);
  }

  return result;
}

export function cleanDescriptionTags(description?: string | null): string {
  if (!description) return "";
  let cleaned = description.replace(/\s*\[tag:(new|trending|colors)\]/g, "");
  cleaned = stripTaggedJsonBlock(cleaned, "pieces");
  cleaned = stripTaggedJsonBlock(cleaned, "images");
  return cleaned.trim();
}
