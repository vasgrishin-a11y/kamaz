import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { NetworkNode, TransportLane } from '../../shared/types.js';
import { nf } from '../utils/format.js';

interface Props {
  nodes: NetworkNode[];
  edges: TransportLane[];
  mode: 'org' | 'tech' | 'order';
  selectedOrder?: string | null;
}

interface LayoutNode extends NetworkNode {
  x: number;
  y: number;
  r: number;
}

const TYPE_ORDER: Record<string, number> = { plant: 0, shop: 1, warehouse: 2, supplier: 3, customer: 4 };

function layout(nodes: NetworkNode[], mode: 'org' | 'tech' | 'order'): LayoutNode[] {
  if (mode === 'order') {
    return nodes.map((n, i) => ({ ...n, x: 140 + i * 170, y: 150, r: 26 + Math.min(20, n.materialCount) / 4 }));
  }
  if (mode === 'tech') {
    return nodes.map((n, i) => ({
      ...n,
      x: 130 + (i % 4) * 190,
      y: 80 + Math.floor(i / 4) * 96,
      r: 24 + Math.min(16, n.materialCount) / 4,
    }));
  }
  const cols = new Map<number, number>();
  return nodes.map((n) => {
    const c = TYPE_ORDER[n.type] ?? 1;
    const i = cols.get(c) ?? 0;
    cols.set(c, i + 1);
    return {
      ...n,
      x: 120 + c * 210,
      y: 80 + i * 62,
      r: 24 + Math.min(18, n.orderCount) / 3,
    };
  });
}

const TYPE_COLORS: Record<string, string> = {
  plant: '#4769FF',
  shop: '#A5246C',
  warehouse: '#FF8C00',
  supplier: '#0D9F6E',
  customer: '#00576A',
  product: '#1451FF',
  operation: '#4528C3',
};

export function NetworkGraph({ nodes, edges, mode, selectedOrder }: Props) {
  const [view, setView] = useState({ k: 1, x: 0, y: 0 });
  const [selNode, setSelNode] = useState<string | null>(null);
  const [selEdge, setSelEdge] = useState<string | null>(null);
  const [expandGroup, setExpandGroup] = useState<string | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const grouped = nodes.length > 42;
  const groups = useMemo(() => {
    if (!grouped) return new Map<string, LayoutNode[]>();
    const m = new Map<string, LayoutNode[]>();
    for (const n of nodes) {
      const key = `${n.type}`;
      const arr = m.get(key) ?? [];
      arr.push({ ...n, x: 0, y: 0, r: 30 });
      m.set(key, arr);
    }
    return m;
  }, [grouped, nodes]);

  const shown: LayoutNode[] = useMemo(() => {
    if (!grouped) return layout(nodes, mode);
    const out: LayoutNode[] = [];
    let i = 0;
    for (const [key, arr] of groups) {
      const expanded = expandGroup === key;
      if (expanded) {
        for (const n of arr) {
          out.push({ ...n, x: 130 + (i % 5) * 180, y: 90 + Math.floor(i / 5) * 92, r: 24 });
          i++;
        }
      } else {
        out.push({
          code: `${key}`,
          name: `${key} (${arr.length})`,
          type: arr[0].type,
          orderCount: arr.reduce((a, b) => a + b.orderCount, 0),
          materialCount: arr.reduce((a, b) => a + b.materialCount, 0),
          dataConfirmed: arr.every((a) => a.dataConfirmed),
          source: arr[0].source,
          x: 130 + (i % 5) * 180,
          y: 90 + Math.floor(i / 5) * 92,
          r: 30,
        });
        i++;
      }
    }
    return out;
  }, [grouped, groups, expandGroup, mode, nodes]);

  const byCode = useMemo(() => new Map(shown.map((n) => [n.code, n])), [shown]);

  const visibleEdges = useMemo(
    () =>
      edges.filter((e) => {
        if (grouped && expandGroup == null) {
          const a = nodes.find((n) => n.code === e.fromCode)?.type;
          const b = nodes.find((n) => n.code === e.toCode)?.type;
          return a != null && b != null && a !== b;
        }
        return byCode.has(e.fromCode) && byCode.has(e.toCode);
      }),
    [edges, byCode, grouped, expandGroup, nodes],
  );

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = svg.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      setView((v) => {
        const k = Math.min(3.2, Math.max(0.35, v.k * (e.deltaY < 0 ? 1.12 : 0.89)));
        const s = k / v.k;
        return { k, x: cx - (cx - v.x) * s, y: cy - (cy - v.y) * s };
      });
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, []);

  const drag = useRef<{ x: number; y: number } | null>(null);
  const onDown = (e: React.MouseEvent) => {
    drag.current = { x: e.clientX - view.x, y: e.clientY - view.y };
    const up = () => {
      drag.current = null;
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    const move = (ev: MouseEvent) => {
      if (!drag.current) return;
      setView((v) => ({ ...v, x: ev.clientX - drag.current!.x, y: ev.clientY - drag.current!.y }));
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  const connected = useMemo(() => {
    if (!selNode) return new Set<string>();
    const s = new Set<string>();
    for (const e of edges) {
      if (e.fromCode === selNode || e.toCode === selNode) {
        s.add(e.fromCode);
        s.add(e.toCode);
      }
    }
    return s;
  }, [selNode, edges]);

  const reset = () => {
    setView({ k: 1, x: 0, y: 0 });
    setSelNode(null);
    setSelEdge(null);
    setExpandGroup(null);
  };

  const selectedEdgeObj = edges.find((e) => e.id === selEdge) ?? null;
  const selectedNodeObj = shown.find((n) => n.code === selNode) ?? null;

  return (
    <div className="graph-box" style={{ height: 460 }}>
      <div className="graph-tools">
        <button className="btn sm icon" onClick={() => setView((v) => ({ ...v, k: Math.min(3.2, v.k * 1.2) }))} title="Приблизить">
          +
        </button>
        <button className="btn sm icon" onClick={() => setView((v) => ({ ...v, k: Math.max(0.35, v.k / 1.2) }))} title="Отдалить">
          −
        </button>
        <button className="btn sm" onClick={reset} title="Сбросить вид">
          Сброс
        </button>
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 900 460`}
        preserveAspectRatio="xMidYMid meet"
        onMouseDown={onDown}
        style={{ cursor: 'grab', touchAction: 'none' }}
      >
        <defs>
          <marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--accent)" />
          </marker>
          <marker id="arr-warn" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--err)" />
          </marker>
        </defs>
        <g transform={`translate(${view.x / view.k} ${view.y / view.k}) scale(${view.k})`}>
          {visibleEdges.map((e) => {
            const a = byCode.get(e.fromCode);
            const b = byCode.get(e.toCode);
            if (!a || !b) return null;
            const mx = (a.x + b.x) / 2;
            const my = (a.y + b.y) / 2 - Math.abs(b.x - a.x) * 0.12 - 14;
            const warn = e.durationMin == null;
            const dim = selNode != null && e.fromCode !== selNode && e.toCode !== selNode;
            const isSel = selEdge === e.id;
            return (
              <path
                key={e.id}
                d={`M ${a.x} ${a.y} Q ${mx} ${my} ${b.x} ${b.y}`}
                fill="none"
                stroke={warn ? 'var(--err)' : isSel ? 'var(--accent)' : e.confirmed ? 'var(--accent)' : 'var(--accent-2)'}
                strokeWidth={isSel ? 3 : 1.6}
                strokeDasharray={e.confirmed ? undefined : '6 5'}
                opacity={dim ? 0.16 : 0.85}
                markerEnd={warn ? 'url(#arr-warn)' : 'url(#arr)'}
                style={{ cursor: 'pointer' }}
                onClick={(ev) => {
                  ev.stopPropagation();
                  setSelEdge(e.id);
                  setSelNode(null);
                }}
              >
                <title>
                  {e.fromCode} → {e.toCode}
                  {e.materialCode ? ` · ${e.materialCode}` : ''} · {e.confirmed ? 'подтверждённая связь' : 'предполагаемая связь'}
                  {e.durationMin != null ? ` · ${nf(e.durationMin)} мин` : ' · норматив не загружен'}
                </title>
              </path>
            );
          })}

          {shown.map((n) => {
            const isSel = selNode === n.code;
            const dim = selNode != null && !connected.has(n.code) && !isSel;
            const color = TYPE_COLORS[n.type] ?? 'var(--accent)';
            return (
              <g
                key={n.code}
                transform={`translate(${n.x} ${n.y})`}
                opacity={dim ? 0.25 : 1}
                style={{ cursor: 'pointer' }}
                onClick={(e) => {
                  e.stopPropagation();
                  setSelNode(isSel ? null : n.code);
                  setSelEdge(null);
                  if (grouped && expandGroup == null) setExpandGroup(n.code);
                }}
              >
                <circle
                  r={n.r}
                  fill={color}
                  fillOpacity={isSel ? 0.28 : 0.14}
                  stroke={color}
                  strokeWidth={isSel ? 3 : 1.6}
                />
                <circle r={n.r * 0.55} fill={color} fillOpacity={0.85} />
                <text textAnchor="middle" y={-n.r - 8} className="node-label">
                  {n.code}
                </text>
                <text textAnchor="middle" y={n.r + 14} className="node-sub">
                  {n.orderCount} заказов · {n.materialCount} мат.
                </text>
                {!n.dataConfirmed && (
                  <text textAnchor="middle" y={n.r + 27} className="node-sub" fill="var(--err)">
                    ! данные не подтверждены
                  </text>
                )}
              </g>
            );
          })}
        </g>
      </svg>

      {(selectedNodeObj || selectedEdgeObj) && (
        <div
          style={{
            position: 'absolute',
            left: 10,
            bottom: 10,
            maxWidth: 420,
            background: 'var(--surface)',
            border: '1px solid var(--line-2)',
            borderRadius: 10,
            padding: 10,
            boxShadow: 'var(--sh-pop)',
          }}
        >
          {selectedNodeObj && (
            <div className="small">
              <strong>{selectedNodeObj.code}</strong> — {selectedNodeObj.name}
              <div className="muted">
                Тип: {selectedNodeObj.type} · заказов: {nf(selectedNodeObj.orderCount)} · материалов:{' '}
                {nf(selectedNodeObj.materialCount)} · данные: {selectedNodeObj.dataConfirmed ? 'подтверждены' : 'не подтверждены'}
              </div>
            </div>
          )}
          {selectedEdgeObj && (
            <div className="small">
              <strong>
                {selectedEdgeObj.fromCode} → {selectedEdgeObj.toCode}
              </strong>
              <div className="muted">
                Материал: {selectedEdgeObj.materialCode ?? '—'} · объём: {selectedEdgeObj.quantity != null ? nf(selectedEdgeObj.quantity) : '—'}{' '}
                {selectedEdgeObj.uom ?? ''}
                <br />
                Длительность: {selectedEdgeObj.durationMin != null ? `${nf(selectedEdgeObj.durationMin)} мин` : 'норматив не загружен'}
                {' · '}
                тип: {selectedEdgeObj.confirmed ? 'подтверждённая связь' : 'предполагаемая связь'}
              </div>
            </div>
          )}
        </div>
      )}

      {selectedOrder && <div className="chip info" style={{ position: 'absolute', top: 10, left: 10 }}>заказ {selectedOrder}</div>}
    </div>
  );
}
