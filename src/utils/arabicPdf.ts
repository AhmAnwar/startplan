/**
 * Lightweight Arabic glyph-shaping & BiDi line order utility for jsPDF.
 * Ensures Arabic words connect properly when rendered with an embedded Arabic TTF font.
 */

const ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;

// [isolated, final, initial, medial] Unicode Arabic Presentation Forms-B
const FORMS: Record<string, [string, string, string, string]> = {
  '\u0621': ['\uFE80', '\uFE80', '\uFE80', '\uFE80'], // ء
  '\u0622': ['\uFE81', '\uFE82', '\uFE81', '\uFE82'], // آ
  '\u0623': ['\uFE83', '\uFE84', '\uFE83', '\uFE84'], // أ
  '\u0624': ['\uFE85', '\uFE86', '\uFE85', '\uFE86'], // ؤ
  '\u0625': ['\uFE87', '\uFE88', '\uFE87', '\uFE88'], // إ
  '\u0626': ['\uFE89', '\uFE8A', '\uFE8B', '\uFE8C'], // ئ
  '\u0627': ['\uFE8D', '\uFE8E', '\uFE8D', '\uFE8E'], // ا
  '\u0628': ['\uFE8F', '\uFE90', '\uFE91', '\uFE92'], // ب
  '\u0629': ['\uFE93', '\uFE94', '\uFE93', '\uFE94'], // ة
  '\u062A': ['\uFE95', '\uFE96', '\uFE97', '\uFE98'], // ت
  '\u062B': ['\uFE99', '\uFE9A', '\uFE9B', '\uFE9C'], // ث
  '\u062C': ['\uFE9D', '\uFE9E', '\uFE9F', '\uFEA0'], // ج
  '\u062D': ['\uFEA1', '\uFEA2', '\uFEA3', '\uFEA4'], // ح
  '\u062E': ['\uFEA5', '\uFEA6', '\uFEA7', '\uFEA8'], // خ
  '\u062F': ['\uFEA9', '\uFEAA', '\uFEA9', '\uFEAA'], // د
  '\u0630': ['\uFEAB', '\uFEAC', '\uFEAB', '\uFEAC'], // ذ
  '\u0631': ['\uFEAD', '\uFEAE', '\uFEAD', '\uFEAE'], // ر
  '\u0632': ['\uFEAF', '\uFEB0', '\uFEAF', '\uFEB0'], // ز
  '\u0633': ['\uFEB1', '\uFEB2', '\uFEB3', '\uFEB4'], // س
  '\u0634': ['\uFEB5', '\uFEB6', '\uFEB7', '\uFEB8'], // ش
  '\u0635': ['\uFEB9', '\uFEBA', '\uFEBB', '\uFEBC'], // ص
  '\u0636': ['\uFEBD', '\uFEBE', '\uFEBF', '\uFEC0'], // ض
  '\u0637': ['\uFEC1', '\uFEC2', '\uFEC3', '\uFEC4'], // ط
  '\u0638': ['\uFEC5', '\uFEC6', '\uFEC7', '\uFEC8'], // ظ
  '\u0639': ['\uFEC9', '\uFECA', '\uFECB', '\uFECC'], // ع
  '\u063A': ['\uFECD', '\uFECE', '\uFECF', '\uFED0'], // غ
  '\u0641': ['\uFED1', '\uFED2', '\uFED3', '\uFED4'], // ف
  '\u0642': ['\uFED5', '\uFED6', '\uFED7', '\uFED8'], // ق
  '\u0643': ['\uFED9', '\uFEDA', '\uFEDB', '\uFEDC'], // ك
  '\u0644': ['\uFEDD', '\uFEDE', '\uFEDF', '\uFEE0'], // ل
  '\u0645': ['\uFEE1', '\uFEE2', '\uFEE3', '\uFEE4'], // م
  '\u0646': ['\uFEE5', '\uFEE6', '\uFEE7', '\uFEE8'], // ن
  '\u0647': ['\uFEE9', '\uFEEA', '\uFEEB', '\uFEEC'], // ه
  '\u0648': ['\uFEED', '\uFEEE', '\uFEED', '\uFEEE'], // و
  '\u0649': ['\uFEEF', '\uFEF0', '\uFEEF', '\uFEF0'], // ى
  '\u064A': ['\uFEF1', '\uFEF2', '\uFEF3', '\uFEF4'], // ي
};

const NON_JOINING_NEXT = new Set([
  '\u0621', '\u0622', '\u0623', '\u0624', '\u0625', '\u0627',
  '\u0629', '\u062F', '\u0630', '\u0631', '\u0632', '\u0648', '\u0649',
]);

export function hasArabic(text: string): boolean {
  return ARABIC_RE.test(text);
}

/**
 * Shapes Arabic characters into contextual Presentation Forms and reverses RTL segments
 * so jsPDF renders connected right-to-left Arabic properly.
 */
export function shapeArabicForPdf(input: string): string {
  if (!hasArabic(input)) return input;

  // Tokenize into Arabic words vs LTR chunks
  const chars = [...input];
  const shaped: string[] = [];

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]!;
    const form = FORMS[ch];
    if (!form) {
      shaped.push(ch);
      continue;
    }

    const prev = i > 0 ? chars[i - 1]! : '';
    const next = i < chars.length - 1 ? chars[i + 1]! : '';
    const joinPrev = Boolean(FORMS[prev]) && !NON_JOINING_NEXT.has(prev);
    const joinNext = Boolean(FORMS[next]) && !NON_JOINING_NEXT.has(ch);

    if (joinPrev && joinNext) shaped.push(form[3]);
    else if (joinPrev) shaped.push(form[1]);
    else if (joinNext) shaped.push(form[2]);
    else shaped.push(form[0]);
  }

  // Reverse word/segment order for RTL rendering keeping Latin/number runs intact
  const joined = shaped.join('');
  const parts = joined.split(/(\s+)/);
  const reversed = parts.reverse().map((part) => {
    if (ARABIC_RE.test(part) || /[\uFE70-\uFEFF]/.test(part)) {
      return [...part].reverse().join('');
    }
    return part;
  });
  return reversed.join('');
}
