import { describe, expect, it } from 'vitest';
import { romanize } from './romanize';
import { matchNamed } from './tokens';

describe('romanize', () => {
  it('spells hanzi as pinyin and kana as Hepburn', () => {
    expect(romanize('张伟')).toBe('zhangwei');
    expect(romanize('さくら')).toBe('sakura');
    expect(romanize('キョウコ')).toBe('kyouko');
    expect(romanize('しょうた')).toBe('shouta');
    expect(romanize('マッチャ')).toBe('maccha');
    expect(romanize('フェリックス')).toBe('ferikkusu');
    expect(romanize('ユーコ')).toBe('yuko');
    expect(romanize('Anna 王')).toBe('annawang');
  });

  it('reads the characters whose place in Unicode order has moved', () => {
    expect(romanize('北京')).toBe('beijing');
    expect(romanize('了乐雷类')).toBe('leleleilei');
    expect(romanize('那拿木')).toBe('nanamu');
    expect(romanize('切且桥')).toBe('qieqieqiao');
    expect(romanize('老包本出揣冷能你')).toBe('laobaobenchuchuailengnengni');
  });

  it('leaves names with nothing to romanize alone', () => {
    expect(romanize('José')).toBe('');
  });
});

describe('matchNamed', () => {
  const people = [
    { name: '张伟', aliases: [] },
    { name: 'Carmen', aliases: ['さくら'] },
  ];
  it('finds Chinese and Japanese names by their romanization, spaces or not', () => {
    expect(matchNamed(people, 'zhang wei').map(({ match }) => match.name)).toEqual(['张伟']);
    expect(matchNamed(people, 'Zhangw').map(({ match }) => match.name)).toEqual(['张伟']);
    expect(matchNamed(people, 'sakura')).toEqual([{ match: people[1], alias: 'さくら' }]);
  });
});
