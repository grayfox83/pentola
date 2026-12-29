/**
 * Готовит строку к русской озвучке.
 * В части пьес кириллица смешана с латинскими двойниками (p вместо р, H вместо Н):
 * espeak тогда читает буквы по-английски, и речь звучит как заикание и картавость.
 */

const LATIN_LOOKALIKE_TO_CYRILLIC: Record<string, string> = {
  A: "А",
  a: "а",
  B: "В",
  C: "С",
  c: "с",
  E: "Е",
  e: "е",
  H: "Н",
  K: "К",
  k: "к",
  M: "М",
  m: "м",
  O: "О",
  o: "о",
  P: "Р",
  p: "р",
  T: "Т",
  X: "Х",
  x: "х",
  Y: "У",
  y: "у",
};

const LOOKALIKE_LATIN = /[AaBCceEHkKMmoOpPTxXyY]/;
const NON_LOOKALIKE_LATIN = /[DFdfGghIjJLlnNQqRrsSuUvVWwZz]/;
const CYRILLIC = /[\u0400-\u04FF]/;
const HTML_TAG = /<\/?[A-Za-z][A-Za-z0-9]*\s*\/?>/g;
const ROLE_PREFIX = /^(?:[А-ЯЁA-Z]\.|[А-ЯЁ][а-яё]+)\s*:\s*/;
const DIRECTION_HINT =
  /стук|вход|выход|появл|уход|ушёл|ушел|пауза|бьет|бьёт|переодев|пряч|целует|плачет|замах|пытается|ид[её]т|садит|вста[её]т|молчан|тишин|звон|труба|чих|кланя|сме[её]|аплод|перегляд|обнажает|опускается|занавес|ширм|кружк|поклон|жест|мимик|реверанс/i;

function foldWordLookalikes(word: string): string {
  if (NON_LOOKALIKE_LATIN.test(word)) return word;
  if (!LOOKALIKE_LATIN.test(word)) return word;
  if (
    !CYRILLIC.test(word) &&
    !Array.from(word).every((ch) => ch in LATIN_LOOKALIKE_TO_CYRILLIC)
  ) {
    return word;
  }
  return Array.from(word)
    .map((ch) => LATIN_LOOKALIKE_TO_CYRILLIC[ch] ?? ch)
    .join("");
}

/**
 * Отдельная частица «ль» espeak читает как названия букв «эль мягкий знак».
 * Склеивание с предыдущим словом ломает ударение, поэтому для речи берём «ли».
 */
const SOFT_L_PARTICLE = /(^|[^А-Яа-яЁё])([Лл]ь)(?![А-Яа-яЁё])/g;

function speakSoftLParticle(text: string): string {
  return text.replace(SOFT_L_PARTICLE, (_match, prefix: string, particle: string) => {
    const spoken = particle[0] === "Л" ? "Ли" : "ли";
    return `${prefix}${spoken}`;
  });
}

/** Латинские двойники → кириллица, HTML-теги убираются. */
export function normalizeSpeechRu(text: string): string {
  const withoutTags = text.replace(HTML_TAG, "");
  const folded = withoutTags.replace(/[A-Za-z\u0400-\u04FF]+/g, foldWordLookalikes);
  return speakSoftLParticle(folded);
}

function innerParenthetical(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("(") || !trimmed.endsWith(")")) return null;
  return trimmed.slice(1, -1).trim();
}

function looksLikeStageDirection(inner: string): boolean {
  if (DIRECTION_HINT.test(inner)) return true;
  const words = inner.split(/\s+/).filter(Boolean);
  if (
    words.length <= 2 &&
    !/[.!?…]/.test(inner) &&
    !/^(а|я|мы|ты|вы|он|она)\b/i.test(inner)
  ) {
    return true;
  }
  return false;
}

/**
 * Реплика для бота: без имени роли, без ремарки в скобках,
 * с восстановленной кириллицей.
 */
export function prepareSpokenFragment(raw: string): string {
  let text = raw.trim();
  if (!text) return "";
  text = text.replace(HTML_TAG, "").trim();
  text = text.replace(ROLE_PREFIX, "").trim();

  const whole = innerParenthetical(text);
  if (whole !== null) {
    if (looksLikeStageDirection(whole)) return "";
    text = whole;
  } else {
    const leading = text.match(/^\(([^)]+)\)\s*(.*)$/);
    if (leading && looksLikeStageDirection(leading[1] ?? "")) {
      text = (leading[2] ?? "").trim();
    }
  }

  return normalizeSpeechRu(text).trim();
}
