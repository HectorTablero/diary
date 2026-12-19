import type { PluginDocumentDto } from '@diary/shared';
import { describe, expect, it } from 'vitest';
import { indexDocuments, searchDocuments } from './search';

const doc = (id: string, title: string, body = '', updatedAt = '2026-01-01T00:00:00.000Z') =>
  ({ id, title, body, updatedAt }) as PluginDocumentDto;

const run = (query: string, ...docs: PluginDocumentDto[]) =>
  searchDocuments(indexDocuments(docs), query);
const ids = (query: string, ...docs: PluginDocumentDto[]) =>
  run(query, ...docs).map((result) => result.doc.id);
const marked = (segments: { text: string; matched: boolean }[]) =>
  segments.filter((segment) => segment.matched).map((segment) => segment.text);

describe('searchDocuments', () => {
  it('ranks a title match over the same match in a body, and an exact title over both', () => {
    expect(
      ids(
        'writing',
        doc('body', 'Ideas', 'On writing.'),
        doc('longer', 'Writing about cats'),
        doc('exact', 'Writing'),
      ),
    ).toEqual(['exact', 'longer', 'body']);
  });

  it('does not let a misspelt title outrank an exact body match', () => {
    expect(ids('casting', doc('typo', 'Coasting'), doc('exact', 'X', 'the casting'))).toEqual([
      'exact',
      'typo',
    ]);
  });

  it('forgives typos, swaps and accents, but not a different word', () => {
    const docs = [doc('a', 'Meeting notes'), doc('b', 'Canción')];
    expect(ids('meetign', ...docs)).toEqual(['a']);
    expect(ids('meting', ...docs)).toEqual(['a']);
    expect(ids('cancion', ...docs)).toEqual(['b']);
    expect(ids('mat', ...docs)).toEqual([]);
  });

  it('needs every word, wherever each one is, and prefers them together', () => {
    const docs = [
      doc('apart', 'Cold', 'and then a shower'),
      doc('missing', 'Cold'),
      doc('together', 'Cold shower'),
    ];
    expect(ids('cold shower', ...docs)).toEqual(['together', 'apart']);
  });

  it('finds hanzi as typed, by pinyin with or without spaces, and half typed', () => {
    const docs = [doc('a', '和张伟吃饭'), doc('b', '历史', '北京的历史')];
    for (const query of ['张伟', 'zhangwei', 'zhang wei', 'Zhāng Wěi', 'zhangw', 'zhagnwei']) {
      const results = run(query, ...docs);
      expect(results.map((result) => result.doc.id)).toEqual(['a']);
      expect(marked(results[0].title)).toEqual(['张伟']);
    }
    expect(marked(run('beijing', ...docs)[0].snippet)).toEqual(['北京']);
  });

  it('starts a reading at a character, not inside one', () => {
    expect(ids('hangwei', doc('a', '张伟'))).toEqual([]);
    expect(ids('xian', doc('a', '西安'))).toEqual(['a']);
    // Two names in a row are not one.
    expect(run('zhangwei', doc('a', '张，伟')).length).toBe(0);
  });

  it('accepts the right reading in the wrong characters, below the right ones', () => {
    expect(ids('张伟', doc('wrong', '章伟'), doc('right', '张伟'))).toEqual(['right', 'wrong']);
    expect(ids('张', doc('wrong', '章'))).toEqual([]);
  });

  it('prefers a name to its syllables scattered about', () => {
    expect(
      ids('zhang wei', doc('scattered', '一张纸', '因为'), doc('name', 'X', '见到张伟')),
    ).toEqual(['name', 'scattered']);
  });

  it('reads kana, digraphs included', () => {
    expect(ids('kyouko', doc('a', 'キョウコ'))).toEqual(['a']);
    expect(ids('さくら', doc('a', 'サクラ'))).toEqual(['a']);
  });

  it('mixes scripts in one query', () => {
    expect(ids('trip beijing', doc('a', '北京 trip'))).toEqual(['a']);
    expect(ids('trip北京', doc('a', '北京 trip'))).toEqual(['a']);
  });

  it('searches the words of a body, not its markup, and calls an untitled one by its first line', () => {
    const docs = [doc('a', '', '# Plan\nsee [docs](https://example.com)'), doc('b', 'X', '[[a]]')];
    expect(ids('example', ...docs)).toEqual([]);
    expect(ids('plan', ...docs)).toEqual(['a', 'b']);
  });

  it('cuts the snippet around the match', () => {
    const [{ snippet }] = run(
      'needle',
      doc('a', 'X', `${'hay '.repeat(200)}needle ${'hay '.repeat(200)}`),
    );
    expect(marked(snippet)).toEqual(['needle']);
    expect(snippet[0].text).toBe('…');
    expect(snippet.map((segment) => segment.text).join('').length).toBeLessThan(170);
  });

  it('lists the most recent with nothing typed, and nothing for bare punctuation', () => {
    const docs = [doc('old', 'A'), doc('new', 'B', '', '2026-02-01T00:00:00.000Z')];
    expect(ids('  ', ...docs)).toEqual(['new', 'old']);
    expect(ids('?!', ...docs)).toEqual([]);
  });
});
