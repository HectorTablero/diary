import pinyin from 'tiny-pinyin';

/*
 * Chinese and Japanese names spelled in Latin letters, so a search for "zhang" finds 张伟 and
 * "sakura" finds さくら.
 *
 * Hanzi go through tiny-pinyin, which reads a character's pinyin off the browser's own Chinese
 * collation (the trick Android's contacts search uses) instead of shipping a dictionary. Where the
 * browser has no Chinese collation, Han characters just stay as they are.
 *
 * Kana is a plain Hepburn table. Kanji is read as pinyin, not Japanese — 田中 is "tianzhong", not
 * "tanaka": a kanji's reading in a name can't be known without a large dictionary (and often not
 * with one), so a Japanese name written in kanji needs its reading added as an alias.
 */

/*
 * tiny-pinyin finds a syllable by where a character sorts between the first characters of each one,
 * and a few of those have since moved in Unicode's order: 北 read as "bao", 了 as "lao", 那 as "mu".
 * Each is put right only where it is wrong — an older browser still has the old order.
 */
pinyin.patchDict(({ UNIHANS, PINYINS, EXCEPTIONS }) => {
  if (!pinyin.isSupported()) return;
  // Syllables of one or two rare characters, not worth a boundary that can break its neighbours.
  for (const syllable of ['CHUA', 'N']) {
    const at = PINYINS.indexOf(syllable);
    if (at === -1) continue;
    PINYINS.splice(at, 1);
    UNIHANS.splice(at, 1);
  }
  EXCEPTIONS['嗯'] = 'EN';
  // Syllable, its first character now, and a character that reads wrong if the old one is in place.
  const moved = [
    ['BEI', '卑', '北', 'BEI'],
    ['LE', '仂', '了', 'LE'],
    ['LEI', '雷', '雷', 'LEI'],
    ['QIE', '苆', '桥', 'QIAO'],
  ];
  for (const [syllable, first, sample, reading] of moved) {
    if (pinyin.convertToPinyin(sample) !== reading) UNIHANS[PINYINS.indexOf(syllable)] = first;
  }
});

const KANA =
  'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをん' +
  'がぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽぁぃぅぇぉゃゅょゔゎゐゑ';
const ROMAJI = (
  'a i u e o ka ki ku ke ko sa shi su se so ta chi tsu te to na ni nu ne no ha hi fu he ho ' +
  'ma mi mu me mo ya yu yo ra ri ru re ro wa o n ga gi gu ge go za ji zu ze zo da ji zu de do ' +
  'ba bi bu be bo pa pi pu pe po a i u e o ya yu yo vu wa i e'
).split(' ');
const ROMAJI_OF = new Map([...KANA].map((kana, i) => [kana, ROMAJI[i]]));

const HAN = /\p{Script=Han}/u;
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const KATAKANA_TO_HIRAGANA = 0x60;

function kanaToRomaji(text: string): string {
  let out = '';
  let doubled = false;
  for (const char of text) {
    const code = char.codePointAt(0)!;
    const kana =
      code >= 0x30a1 && code <= 0x30f6 ? String.fromCodePoint(code - KATAKANA_TO_HIRAGANA) : char;
    if (kana === 'っ') {
      doubled = true;
      continue;
    }
    // A long-vowel mark is dropped: "yuko" is how most people would type ユーコ.
    if (kana === 'ー') continue;
    let romaji = ROMAJI_OF.get(kana);
    if (romaji === undefined) {
      out += char;
      doubled = false;
      continue;
    }
    if ('ゃゅょ'.includes(kana) && out.endsWith('i')) {
      // きょ → kyo, しょ → sho, じゃ → ja.
      out = out.slice(0, -1);
      if (/(sh|ch|j)$/.test(out)) romaji = romaji.slice(1);
    } else if ('ぁぃぅぇぉ'.includes(kana)) {
      // ファ → fa, ティ → ti, チェ → che.
      out = out.replace(/[aeiou]$/, '');
    }
    if (doubled) romaji = romaji[0] + romaji;
    doubled = false;
    out += romaji;
  }
  return out;
}

const cache = new Map<string, string>();

/**
 * `text` in Latin letters, lowercased, without spaces — or '' if it has no Chinese or Japanese
 * in it, so callers can skip the comparison.
 */
export function romanize(text: string): string {
  if (!CJK.test(text)) return '';
  let latin = cache.get(text);
  if (latin === undefined) {
    const chinese = pinyin.isSupported();
    const spelled = [...text]
      .map((char) => (chinese && HAN.test(char) ? pinyin.convertToPinyin(char, '', true) : char))
      .join('');
    latin = kanaToRomaji(spelled).normalize('NFD').replace(/[̀-ͯ\s]/g, '').toLowerCase();
    // ponytail: never evicted — it only ever holds names, aliases, and the single characters the
    // notebook's search asks for, so it tops out in the thousands.
    cache.set(text, latin);
  }
  return latin;
}
