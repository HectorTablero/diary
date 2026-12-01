import type { PluginRecordDto } from '@diary/shared';
import { describe, expect, it } from 'vitest';
import { prepareLayout, seedPosition, seedPositions, tick, type SimNode } from './layout';
import {
  connectionWeights,
  GROUP_COLORS,
  groupData,
  linkData,
  ME_ID,
  nextGroupColor,
  parseGraph,
} from './model';

const A = 'a'.repeat(24);
const B = 'b'.repeat(24);
const C = 'c'.repeat(24);

const row = (
  id: string,
  data: Record<string, unknown>,
  updatedAt = '2026-01-01',
): PluginRecordDto => ({
  id,
  pluginId: 'social-graph',
  scope: 'record',
  dateKey: '',
  data,
  createdAt: updatedAt,
  updatedAt,
});

describe('parseGraph', () => {
  it('stores a pair the same way round whichever order it was given', () => {
    expect(linkData(B, A, 3, '')).toEqual(linkData(A, B, 3, ''));
  });

  it('keeps the newest of two links for one pair and reports the other for deletion', () => {
    const { links, duplicateLinkIds } = parseGraph([
      row('old', linkData(A, B, 2, 'old'), '2026-01-01'),
      row('new', linkData(B, A, 5, 'new'), '2026-02-01'),
    ]);
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ id: 'new', strength: 5, note: 'new' });
    expect(duplicateLinkIds).toEqual(['old']);
  });

  it('drops rows it cannot trust', () => {
    const { links, groups } = parseGraph([
      row('1', { kind: 'link', a: A, b: A, strength: 3 }), // self-link
      row('2', { kind: 'link', a: A, b: B, strength: 9 }), // off the scale
      row('3', { kind: 'link', a: 'nope', b: B, strength: 3 }),
      row('4', { kind: 'group', name: '  ', color: '#000000', members: [] }),
      row('5', { kind: 'group', name: 'Ok', color: 'red', members: [A, A, 'x'] }),
    ]);
    expect(links).toEqual([]);
    expect(groups).toEqual([{ id: '5', name: 'Ok', color: GROUP_COLORS[0], members: [A] }]);
  });

  it('gives a new group the first colour nobody has', () => {
    const { groups } = parseGraph([row('g', groupData('One', GROUP_COLORS[0], [A]))]);
    expect(nextGroupColor(groups)).toBe(GROUP_COLORS[1]);
  });
});

describe('layout', () => {
  it('settles linked people closer together than unlinked ones', () => {
    const nodes: SimNode[] = [A, B, C].map((id, i) => ({ id, ...seedPosition(i), vx: 0, vy: 0 }));
    const layout = prepareLayout([A, B, C], [{ a: A, b: B, strength: 5 }], []);
    let alpha = 1;
    for (let i = 0; i < 400; i++) {
      tick(nodes, layout, alpha);
      alpha *= 0.985;
    }
    const [a, b, c] = nodes;
    const dist = (p: SimNode, q: SimNode) => Math.hypot(p.x - q.x, p.y - q.y);
    expect(dist(a, b)).toBeLessThan(dist(a, c));
    expect(dist(a, b)).toBeLessThan(dist(b, c));
    for (const node of nodes) expect(Number.isFinite(node.x) && Number.isFinite(node.y)).toBe(true);
  });

  it('rings separate clusters around you, clear of the middle', () => {
    // Two triangles who all know you, a bridge between them, and someone nobody knows.
    const [x1, x2, x3, y1, y2, y3, loner] = ['x1', 'x2', 'x3', 'y1', 'y2', 'y3', 'z'];
    const ids = [ME_ID, x1, x2, x3, y1, y2, y3, loner];
    const triangle = (p: string, q: string, r: string) => [
      { a: p, b: q, strength: 4 },
      { a: q, b: r, strength: 4 },
      { a: p, b: r, strength: 4 },
    ];
    const links = [
      ...triangle(x1, x2, x3),
      ...triangle(y1, y2, y3),
      { a: x1, b: y1, strength: 1 },
      ...[x1, x2, x3, y1, y2, y3].map((id) => ({ a: ME_ID, b: id, strength: 3 })),
    ];
    const layout = prepareLayout(ids, links, [[ME_ID, x1, x2, x3]], ME_ID);
    const cluster = (id: string) => layout.cluster.get(id);
    expect(cluster(x2)).toBe(cluster(x1));
    expect(cluster(y2)).toBe(cluster(y1));
    expect(cluster(x1)).not.toBe(cluster(y1));

    const seeds = seedPositions(ids, layout);
    const nodes: SimNode[] = ids.map((id) => ({ id, ...seeds.get(id)!, vx: 0, vy: 0 }));
    let alpha = 1;
    for (let i = 0; i < 500; i++) {
      tick(nodes, layout, alpha);
      alpha *= 0.985;
    }
    const at = new Map(nodes.map((node) => [node.id, node]));
    const dist = (p: string, q: string) =>
      Math.hypot(at.get(p)!.x - at.get(q)!.x, at.get(p)!.y - at.get(q)!.y);
    expect(at.get(ME_ID)).toMatchObject({ x: 0, y: 0 });
    for (const id of ids.slice(1)) expect(dist(ME_ID, id)).toBeGreaterThan(200);
    const within = Math.max(dist(x1, x2), dist(x2, x3), dist(y1, y2), dist(y2, y3));
    const across = Math.min(...[x1, x2, x3].flatMap((x) => [y1, y2, y3].map((y) => dist(x, y))));
    expect(within).toBeLessThan(across);
  });

  it('keeps two halves of one cluster as separate parts of it', () => {
    // Two close-knit fives joined by a few ties: too small to be clusters of their own beside
    // thirty other fives, but plainly two halves when the cluster is looked at alone.
    const clique = (prefix: string) => {
      const ids = Array.from({ length: 5 }, (_, i) => `${prefix}${i}`);
      const links = ids.flatMap((a, i) => ids.slice(i + 1).map((b) => ({ a, b, strength: 4 })));
      return { ids, links };
    };
    const all = ['a', 'b', ...Array.from({ length: 30 }, (_, k) => `o${k}-`)].map(clique);
    const bridges = [0, 1, 2].map((i) => ({ a: `a${i}`, b: `b${i}`, strength: 3 }));
    const layout = prepareLayout(
      all.flatMap(({ ids }) => ids),
      [...all.flatMap(({ links }) => links), ...bridges],
      [],
    );
    expect(layout.cluster.get('a0')).toBe(layout.cluster.get('b0'));
    expect(layout.part.get('a0')).toBe(layout.part.get('a4'));
    expect(layout.part.get('a0')).not.toBe(layout.part.get('b0'));
  });
});

describe('connectionWeights', () => {
  it('weights each link by penalty × strength/5, and leaves "you" out', () => {
    const { links } = parseGraph([
      row('1', linkData(A, B, 5, '')),
      row('2', linkData(C, A, 2, '')),
      row('3', linkData(A, ME_ID, 4, '')),
      row('4', linkData(B, C, 3, '')),
    ]);
    expect(connectionWeights(links, A)).toEqual(
      new Map([
        [B, 0.5],
        [C, 0.2],
      ]),
    );
  });
});
