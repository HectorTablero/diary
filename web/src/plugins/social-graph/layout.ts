/**
 * A force-directed layout that draws clusters as clusters.
 *
 * Plain springs-and-charges turned a real diary into one hairball: "you" know nearly everyone, so
 * your links alone dragged every circle of friends into the middle and on top of each other. So:
 *
 * - Clusters are found first (`prepareLayout`): communities by link strength, with each group
 *   counting as ties between its members — and with "you" left out, since you are in all of them.
 * - People in different clusters repel harder than people in the same one, which opens the gaps;
 *   a link between two clusters pulls gently, so related clusters end up neighbours, not merged.
 * - "You" stay in the middle with a clearing around you, and the clusters ring it. Your own links
 *   don't pull — except for people who know only you, who orbit just inside the clearing.
 * - People with no ties at all share one loose blob of their own, out with the other clusters.
 *
 * ponytail: O(n²) repulsion — fine for a diary's few hundred people; swap in a Barnes–Hut quadtree
 * (or d3-force) if someone ever lays out thousands.
 */

export interface SimNode {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Held in place — the node being dragged. */
  pinned?: boolean;
}

export interface SimLink {
  a: string;
  b: string;
  /** 1–5. Stronger links are shorter and stiffer. */
  strength: number;
}

const REPULSION = 7000;
/** How much harder people in different clusters push apart: what opens the gaps between them. */
const CLUSTER_REPULSION = 3;
const GRAVITY = 0.016;
const CLUSTER_PULL = 0.04;
/** Each group pulls its members towards their middle, on top of the cluster they're in. */
const GROUP_PULL = 0.03;
/** A link between two clusters pulls this much as hard, from twice as far, as one inside one. */
const BRIDGE_PULL = 0.25;
/** The space kept around "you", in graph units, before the clusters start. */
const CLEARING = 260;
const CLEARING_PUSH = 0.05;
/** A group counts as a link this strong between each member and the group, when finding clusters. */
const GROUP_WEIGHT = 2;
/** Clusters this big or bigger are searched again for parts — two families, say, joined by a couple. */
const PART_MIN = 8;
const PART_PULL = 0.03;
/** Parts of one cluster push apart this share of what separate clusters do, so they stay neighbours. */
const PART_REPULSION = 0.6;
const VELOCITY_DECAY = 0.55;

/** Cluster ids below zero are the special ones; communities are numbered from zero. */
const CENTRE = -3;
/** Linked to "you" and nobody else. */
const ONLY_YOU = -2;
/** Linked to nobody and in no group. */
const ALONE = -1;

/**
 * The knobs a person can turn, each a multiplier on the force it names (0 turns it off, where that
 * makes sense — see LAYOUT_OPTION_RANGES).
 */
export interface LayoutOptions {
  /** How hard everyone pushes everyone else away. */
  spacing: number;
  /** How hard a link pulls together the two people it joins. */
  links: number;
  /** How hard a group pulls its members together, and how much it counts towards clusters. */
  groups: number;
  /** How much harder people in different clusters push apart. */
  separation: number;
  /** How much space is kept around "you". */
  clearing: number;
}

/** Tuned by eye on a real diary of a few hundred people: tight groups, gentle links, wide gaps. */
export const DEFAULT_LAYOUT_OPTIONS: LayoutOptions = {
  spacing: 1,
  links: 0.5,
  groups: 1.5,
  separation: 2,
  clearing: 1,
};

/** Spacing and links stop short of 0: with nothing pushing or nothing pulling, there's no picture. */
export const LAYOUT_OPTION_RANGES: Record<keyof LayoutOptions, { min: number; max: number }> = {
  spacing: { min: 0.3, max: 3 },
  links: { min: 0.2, max: 3 },
  groups: { min: 0, max: 4 },
  separation: { min: 0, max: 3 },
  clearing: { min: 0, max: 3 },
};

/** Parse-don't-trust, for options read back from synced settings: anything odd falls back. */
export function parseLayoutOptions(value: unknown): LayoutOptions {
  const raw = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const options = { ...DEFAULT_LAYOUT_OPTIONS };
  for (const key of Object.keys(options) as (keyof LayoutOptions)[]) {
    const n = raw[key];
    const { min, max } = LAYOUT_OPTION_RANGES[key];
    if (typeof n === 'number' && Number.isFinite(n)) options[key] = Math.min(Math.max(n, min), max);
  }
  return options;
}

export interface Layout {
  /** The person everyone rings — "you" — if drawn. */
  centre?: string;
  cluster: ReadonlyMap<string, number>;
  /** Which part of their cluster someone is in, for clusters that split into parts. Unique ids. */
  part: ReadonlyMap<string, number>;
  links: readonly (SimLink & { bridge: boolean })[];
  /** Members of each group of two or more drawn people, "you" left out. */
  groups: readonly (readonly string[])[];
  options: LayoutOptions;
}

export const restLength = (strength: number) => 220 - strength * 26;

/** Where a node with no better idea starts: a sunflower spiral, so first frames aren't a pile. */
export function seedPosition(index: number): { x: number; y: number } {
  const radius = 30 * Math.sqrt(index + 0.5);
  const angle = index * Math.PI * (3 - Math.sqrt(5));
  return { x: radius * Math.cos(angle), y: radius * Math.sin(angle) };
}

/**
 * Louvain community detection: each node joins whichever neighbouring community most raises
 * modularity, then communities collapse into nodes and it repeats until nothing moves. Returns the
 * community of each node `0..n-1`. Deterministic for a given edge order.
 */
export function communities(n: number, edges: readonly [number, number, number][]): number[] {
  let membership = Array.from({ length: n }, (_, i) => i);
  let size = n;
  let current = edges;
  for (;;) {
    const adjacent = Array.from({ length: size }, () => new Map<number, number>());
    const degree = new Float64Array(size);
    let total = 0;
    for (const [i, j, w] of current) {
      if (i !== j) {
        adjacent[i].set(j, (adjacent[i].get(j) ?? 0) + w);
        adjacent[j].set(i, (adjacent[j].get(i) ?? 0) + w);
      }
      degree[i] += w;
      degree[j] += w;
      total += 2 * w;
    }
    if (total === 0) return membership;
    const community = Array.from({ length: size }, (_, i) => i);
    const sum = Float64Array.from(degree);
    let movedAny = false;
    for (let moved = true, pass = 0; moved && pass < 50; pass++) {
      moved = false;
      for (let i = 0; i < size; i++) {
        const own = community[i];
        const towards = new Map<number, number>();
        for (const [j, w] of adjacent[i]) {
          towards.set(community[j], (towards.get(community[j]) ?? 0) + w);
        }
        sum[own] -= degree[i];
        let best = own;
        let bestGain = (towards.get(own) ?? 0) - (sum[own] * degree[i]) / total;
        for (const [c, w] of towards) {
          const gain = w - (sum[c] * degree[i]) / total;
          if (gain > bestGain + 1e-12) {
            best = c;
            bestGain = gain;
          }
        }
        sum[best] += degree[i];
        if (best !== own) {
          community[i] = best;
          moved = movedAny = true;
        }
      }
    }
    if (!movedAny) return membership;
    const renumber = new Map<number, number>();
    for (const c of community) if (!renumber.has(c)) renumber.set(c, renumber.size);
    membership = membership.map((c) => renumber.get(community[c])!);
    const merged = new Map<string, [number, number, number]>();
    for (const [i, j, w] of current) {
      const [a, b] = [renumber.get(community[i])!, renumber.get(community[j])!].sort(
        (x, y) => x - y,
      );
      const edge = merged.get(`${a},${b}`);
      if (edge) edge[2] += w;
      else merged.set(`${a},${b}`, [a, b, w]);
    }
    current = [...merged.values()];
    size = renumber.size;
  }
}

/** Works out who belongs to which cluster. Rerun when people, links or groups change. */
export function prepareLayout(
  ids: readonly string[],
  links: readonly SimLink[],
  groups: readonly (readonly string[])[],
  centre?: string,
  options: LayoutOptions = DEFAULT_LAYOUT_OPTIONS,
): Layout {
  const index = new Map(ids.map((id, i) => [id, i]));
  const edges: [number, number, number][] = [];
  const tied = new Set<string>();
  const linked = new Set<string>();
  for (const { a, b, strength } of links) {
    const i = index.get(a);
    const j = index.get(b);
    if (i === undefined || j === undefined) continue;
    linked.add(a).add(b);
    if (a === centre || b === centre) continue;
    edges.push([i, j, strength]);
    tied.add(a).add(b);
  }
  // Each group joins the search as one extra node its members all link to: n edges, not n².
  const drawnGroups: string[][] = [];
  let hub = ids.length;
  for (const group of groups) {
    const members = group.flatMap((id) => (id === centre ? [] : (index.get(id) ?? [])));
    if (members.length < 2) continue;
    drawnGroups.push(members.map((i) => ids[i]));
    if (!options.groups) continue;
    for (const i of members) {
      edges.push([hub, i, GROUP_WEIGHT * options.groups]);
      tied.add(ids[i]);
    }
    hub++;
  }
  const community = communities(hub, edges);
  const cluster = new Map<string, number>();
  ids.forEach((id, i) =>
    cluster.set(
      id,
      id === centre ? CENTRE : tied.has(id) ? community[i] : linked.has(id) ? ONLY_YOU : ALONE,
    ),
  );

  // Parts: the same search again, inside each big cluster, over only its own people and groups.
  const part = new Map<string, number>();
  const inCommunity = new Map<number, number[]>();
  community.forEach((c, i) => {
    if (i >= ids.length || tied.has(ids[i])) inCommunity.set(c, [...(inCommunity.get(c) ?? []), i]);
  });
  let parts = 0;
  for (const nodes of inCommunity.values()) {
    if (nodes.filter((i) => i < ids.length).length < PART_MIN) continue;
    const local = new Map(nodes.map((i, k) => [i, k]));
    const inner = edges.flatMap(([i, j, w]): [number, number, number][] =>
      local.has(i) && local.has(j) ? [[local.get(i)!, local.get(j)!, w]] : [],
    );
    const split = communities(nodes.length, inner);
    const size = new Map<number, number>();
    for (const k of split) size.set(k, (size.get(k) ?? 0) + 1);
    if (size.size < 2) continue;
    nodes.forEach((i, k) => {
      if (i < ids.length && size.get(split[k])! > 1) part.set(ids[i], parts + split[k]);
    });
    parts += nodes.length;
  }

  return {
    centre: centre !== undefined && index.has(centre) ? centre : undefined,
    cluster,
    part,
    links: links
      .filter((link) => index.has(link.a) && index.has(link.b))
      .map((link) => ({ ...link, bridge: cluster.get(link.a) !== cluster.get(link.b) })),
    groups: drawnGroups,
    options,
  };
}

/**
 * Where everyone starts on a first layout: "you" in the middle, those who know only you around
 * you, and each cluster in its own slice of a ring — biggest first, then always the cluster most
 * linked to the one before, so related clusters start (and, since clusters can't pass through each
 * other, stay) side by side.
 */
export function seedPositions(
  ids: readonly string[],
  layout: Layout,
): Map<string, { x: number; y: number }> {
  const members = new Map<number, string[]>();
  for (const id of ids) {
    const c = layout.cluster.get(id) ?? ALONE;
    members.set(c, [...(members.get(c) ?? []), id]);
  }
  const between = new Map<string, number>();
  for (const link of layout.links) {
    if (!link.bridge) continue;
    const key = [layout.cluster.get(link.a), layout.cluster.get(link.b)].sort().join();
    between.set(key, (between.get(key) ?? 0) + link.strength);
  }
  const left = [...members]
    .filter(([c]) => c >= ALONE)
    .sort(([c, x], [d, y]) => Number(c === ALONE) - Number(d === ALONE) || y.length - x.length);
  const ring = left.splice(0, 1);
  while (left.length) {
    const last = ring[ring.length - 1][0];
    let best = 0;
    left.forEach(([c], i) => {
      const tie = (k: number) => between.get([last, k].sort().join()) ?? 0;
      if (tie(c) > tie(left[best][0])) best = i;
    });
    ring.push(...left.splice(best, 1));
  }

  const at = new Map<string, { x: number; y: number }>();
  const widths = ring.map(([, list]) => 60 * Math.sqrt(list.length) + 40);
  const total = widths.reduce((sum, w) => sum + w, 0);
  const clearing = CLEARING * layout.options.clearing;
  const radius = Math.max(
    (layout.centre ? clearing : 0) + Math.max(0, ...widths) / 2,
    total / (2 * Math.PI),
  );
  let along = 0;
  ring.forEach(([, list], k) => {
    const angle = ((along + widths[k] / 2) / total) * 2 * Math.PI;
    along += widths[k];
    // Each part of the cluster starts in its own corner of the cluster's spot.
    const byPart = new Map<number, string[]>();
    for (const id of list) {
      const p = layout.part.get(id) ?? -1;
      byPart.set(p, [...(byPart.get(p) ?? []), id]);
    }
    [...byPart.values()].forEach((inPart, n, all) => {
      const off = all.length > 1 ? 20 * Math.sqrt(list.length) : 0;
      const turn = (n / all.length) * 2 * Math.PI;
      inPart.forEach((id, j) => {
        const s = seedPosition(j);
        at.set(id, {
          x: radius * Math.cos(angle) + off * Math.cos(turn) + s.x,
          y: radius * Math.sin(angle) + off * Math.sin(turn) + s.y,
        });
      });
    });
  });
  const orbit = members.get(ONLY_YOU) ?? [];
  orbit.forEach((id, j) => {
    const angle = (j / orbit.length) * 2 * Math.PI;
    const r = Math.max(clearing * 0.6, restLength(3));
    at.set(id, { x: r * Math.cos(angle), y: r * Math.sin(angle) });
  });
  for (const id of members.get(CENTRE) ?? []) at.set(id, { x: 0, y: 0 });
  return at;
}

/** The average position of the nodes sharing each key; nodes with no key are left out. */
function middles(nodes: readonly SimNode[], keys: readonly (number | undefined)[]) {
  const sums = new Map<number, { x: number; y: number; n: number }>();
  nodes.forEach((node, i) => {
    const key = keys[i];
    if (key === undefined) return;
    const sum = sums.get(key) ?? { x: 0, y: 0, n: 0 };
    sum.x += node.x;
    sum.y += node.y;
    sum.n++;
    sums.set(key, sum);
  });
  for (const sum of sums.values()) {
    sum.x /= sum.n;
    sum.y /= sum.n;
  }
  return sums;
}

/** One step of the simulation at temperature `alpha` (1 hot → 0 settled). Mutates `nodes`. */
export function tick(nodes: SimNode[], layout: Layout, alpha: number): void {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const clusterOf = nodes.map((node) => layout.cluster.get(node.id) ?? ALONE);
  const partOf = nodes.map((node) => layout.part.get(node.id));
  const centre = layout.centre ? byId.get(layout.centre) : undefined;
  const { spacing, links: linkPull, groups: groupPull, separation } = layout.options;
  const clearing = CLEARING * layout.options.clearing;
  const crossCluster = 1 + (CLUSTER_REPULSION - 1) * separation;
  const crossPart = 1 + (crossCluster - 1) * PART_REPULSION;

  for (let i = 0; i < nodes.length; i++) {
    const p = nodes[i];
    for (let j = i + 1; j < nodes.length; j++) {
      const q = nodes[j];
      let dx = q.x - p.x;
      let dy = q.y - p.y;
      // Two nodes on the same spot would never separate; nudge them apart deterministically.
      if (dx === 0 && dy === 0) dx = (j - i) * 0.1;
      const d2 = Math.max(dx * dx + dy * dy, 64);
      const apart =
        p === centre || q === centre
          ? 1
          : clusterOf[i] !== clusterOf[j]
            ? crossCluster
            : partOf[i] !== undefined && partOf[j] !== undefined && partOf[i] !== partOf[j]
              ? crossPart
              : 1;
      const force = (REPULSION * spacing * apart * alpha) / d2;
      const d = Math.sqrt(d2);
      dx = (dx / d) * force;
      dy = (dy / d) * force;
      p.vx -= dx;
      p.vy -= dy;
      q.vx += dx;
      q.vy += dy;
    }
  }

  for (const link of layout.links) {
    const p = byId.get(link.a);
    const q = byId.get(link.b);
    if (!p || !q) continue;
    let k = (0.02 + link.strength * 0.014) * linkPull * alpha;
    let rest = restLength(link.strength);
    if (p === centre || q === centre) {
      // Your links only hold those who have no one else; the rest would drag every cluster in.
      if (layout.cluster.get(p === centre ? q.id : p.id) !== ONLY_YOU) continue;
      rest = Math.max(clearing * 0.6, restLength(link.strength));
    } else if (link.bridge) {
      k *= BRIDGE_PULL;
      rest *= 2;
    }
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    const pull = ((d - rest) / d) * k;
    p.vx += dx * pull;
    p.vy += dy * pull;
    q.vx -= dx * pull;
    q.vy -= dy * pull;
  }

  const ox = centre?.x ?? 0;
  const oy = centre?.y ?? 0;
  const clusterMiddles = middles(
    nodes,
    clusterOf.map((c) => (c >= ALONE ? c : undefined)),
  );
  const partMiddles = middles(nodes, partOf);
  nodes.forEach((node, i) => {
    const own = partOf[i] === undefined ? undefined : partMiddles.get(partOf[i]);
    if (own) {
      node.vx += (own.x - node.x) * PART_PULL * alpha;
      node.vy += (own.y - node.y) * PART_PULL * alpha;
    }
    const mid = clusterMiddles.get(clusterOf[i]);
    if (!mid) return;
    if (mid.n > 1) {
      node.vx += (mid.x - node.x) * CLUSTER_PULL * alpha;
      node.vy += (mid.y - node.y) * CLUSTER_PULL * alpha;
    }
    // A cluster whose middle sits inside the clearing is pushed out as a whole, not node by node.
    if (!centre) return;
    const dx = mid.x - ox;
    const dy = mid.y - oy;
    const d = Math.hypot(dx, dy) || 1;
    const want = clearing + 30 * Math.sqrt(mid.n);
    if (d >= want) return;
    node.vx += (dx / d) * (want - d) * CLEARING_PUSH * alpha;
    node.vy += (dy / d) * (want - d) * CLEARING_PUSH * alpha;
  });

  if (groupPull) {
    for (const members of layout.groups) {
      const inGroup = members.flatMap((id) => byId.get(id) ?? []);
      if (inGroup.length < 2) continue;
      const mx = inGroup.reduce((sum, node) => sum + node.x, 0) / inGroup.length;
      const my = inGroup.reduce((sum, node) => sum + node.y, 0) / inGroup.length;
      for (const node of inGroup) {
        node.vx += (mx - node.x) * GROUP_PULL * groupPull * alpha;
        node.vy += (my - node.y) * GROUP_PULL * groupPull * alpha;
      }
    }
  }

  nodes.forEach((node, i) => {
    if (node.pinned || node === centre) {
      node.vx = node.vy = 0;
      return;
    }
    node.vx += (ox - node.x) * GRAVITY * alpha;
    node.vy += (oy - node.y) * GRAVITY * alpha;
    if (centre && clusterOf[i] !== ONLY_YOU) {
      const dx = node.x - ox;
      const dy = node.y - oy;
      const d = Math.hypot(dx, dy) || 1;
      if (d < clearing) {
        node.vx += (dx / d) * (clearing - d) * 0.1 * alpha;
        node.vy += (dy / d) * (clearing - d) * 0.1 * alpha;
      }
    }
    node.vx *= VELOCITY_DECAY;
    node.vy *= VELOCITY_DECAY;
    node.x += node.vx;
    node.y += node.vy;
  });
}
