import React, { useMemo, useState } from 'react';
import type { BomExplosionNode } from '../../shared/types.js';
import { nf } from '../utils/format.js';

interface Props {
  nodes: BomExplosionNode[];
  selected: string | null;
  onSelect: (node: BomExplosionNode) => void;
  search: string;
  materialsOnly: boolean;
  defaultCollapsed?: boolean;
}

interface TreeNode {
  node: BomExplosionNode;
  children: TreeNode[];
}

function buildTree(nodes: BomExplosionNode[]): TreeNode[] {
  const byParent = new Map<string | null, BomExplosionNode[]>();
  for (const n of nodes) {
    const key = n.parentCode ?? null;
    const arr = byParent.get(key) ?? [];
    arr.push(n);
    byParent.set(key, arr);
  }
  const make = (n: BomExplosionNode): TreeNode => ({
    node: n,
    children: (byParent.get(n.code) ?? []).map(make),
  });
  return (byParent.get(null) ?? []).map(make);
}

export function BomTree({ nodes, selected, onSelect, search, materialsOnly, defaultCollapsed = false }: Props) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() =>
    defaultCollapsed ? new Set(nodes.filter((n) => n.level >= 2).map((n) => n.id)) : new Set(),
  );
  const tree = useMemo(() => buildTree(nodes), [nodes]);

  const matches = useMemo(() => {
    const s = search.trim().toLowerCase();
    if (!s) return null;
    const set = new Set<string>();
    for (const n of nodes) {
      if (`${n.code} ${n.name}`.toLowerCase().includes(s)) {
        set.add(n.id);
        for (const p of n.path) {
          const anc = nodes.find((x) => x.code === p && x.level < n.level);
          if (anc) set.add(anc.id);
        }
      }
    }
    return set;
  }, [nodes, search]);

  const pathIds = useMemo(() => {
    const sel = nodes.find((n) => n.id === selected);
    if (!sel) return new Set<string>();
    return new Set(sel.path.map((code, i) => nodes.find((n) => n.code === code && n.level === i)?.id).filter(Boolean) as string[]);
  }, [nodes, selected]);

  const visible = (tn: TreeNode): boolean => {
    if (matches && !matches.has(tn.node.id)) return false;
    if (materialsOnly) {
      const k = tn.node.kind;
      const isMat = k === 'raw' || k === 'component';
      if (!isMat && tn.children.every((c) => !visible(c))) return false;
    }
    return true;
  };

  const renderNode = (tn: TreeNode, depth: number): React.ReactNode => {
    if (!visible(tn)) return null;
    const n = tn.node;
    const isCollapsed = collapsed.has(n.id);
    const hasChildren = tn.children.length > 0;
    const isSel = selected === n.id;
    const inPath = pathIds.has(n.id);
    return (
      <div key={n.id}>
        <div
          className={`bom-node ${isSel ? 'sel' : ''} ${inPath && !isSel ? 'path' : ''}`}
          style={{ paddingLeft: 8 + depth * 18 }}
          onClick={() => onSelect(n)}
          role="treeitem"
          aria-selected={isSel}
        >
          <span
            className="tw"
            onClick={(e) => {
              e.stopPropagation();
              setCollapsed((s) => {
                const next = new Set(s);
                if (next.has(n.id)) next.delete(n.id);
                else next.add(n.id);
                return next;
              });
            }}
          >
            {hasChildren ? (isCollapsed ? '▸' : '▾') : '·'}
          </span>
          <span className="lvl">У{n.level}</span>
          <span className="code">{n.code}</span>
          <span className="name">{n.name}</span>
          {n.phantom && <span className="badge phantom">фантом</span>}
          <span className="qty">
            {nf(n.qty)} {n.uom}
          </span>
        </div>
        {!isCollapsed && tn.children.map((c) => renderNode(c, depth + 1))}
      </div>
    );
  };

  return (
    <div className="bom-tree" role="tree">
      {tree.map((tn) => renderNode(tn, 0))}
      {tree.length === 0 && <div className="empty">Нет узлов спецификации</div>}
    </div>
  );
}
