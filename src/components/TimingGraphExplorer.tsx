import React, { useEffect, useRef, useState, useMemo } from "react";
import * as d3 from "d3";
import { cn } from "../lib/utils";
import { TimingPath, TimingCluster, TimingPathElement } from "../types";
import {
  Share2,
  CheckCircle2,
  Maximize2,
  ZoomIn,
  ZoomOut,
  Move,
  Info,
  Check,
  X,
  ChevronRight,
  ChevronDown
} from "lucide-react";

interface TimingGraphExplorerProps {
  paths: TimingPath[];
  clusters?: TimingCluster[];
  filter: string;
  onSelectPath: (pathId: string) => void;
  selectedHotspotIds?: string[];
  onSelectHotspot: (hotspotId: string) => void;
  selectedPathId?: string | null;
}

const NODE_WIDTH = 240;
const NODE_HEIGHT = 100;
const NODE_SPACING_X = 320;

export const TimingGraphExplorer: React.FC<TimingGraphExplorerProps> = ({
  paths,
  filter,
  onSelectPath,
  selectedHotspotIds,
  onSelectHotspot,
  selectedPathId,
}) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const zoomRef = useRef<d3.ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  const [transform, setTransform] = useState<d3.ZoomTransform>(d3.zoomIdentity);
  const [showCompleteness, setShowCompleteness] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);

  const [hoveredElement, setHoveredElement] = useState<{
    element: TimingPathElement;
    pathObj: TimingPath;
    screenX: number;
    screenY: number;
  } | null>(null);

  const [viewport, setViewport] = useState({ w: 800, h: 600 });
  const [scrollTop, setScrollTop] = useState(0);

  useEffect(() => {
    if (!containerRef.current) return;
    const obs = new ResizeObserver((entries) => {
      if (entries[0]) {
        setViewport({
          w: entries[0].contentRect.width,
          h: entries[0].contentRect.height,
        });
      }
    });
    obs.observe(containerRef.current);
    return () => obs.disconnect();
  }, []);

  // Filter paths
  const filteredPaths = useMemo(() => {
    if (!filter) return paths;
    const lower = filter.toLowerCase();
    return paths.filter(
      (p) =>
        (p.endpoint && p.endpoint.toLowerCase().includes(lower)) ||
        (p.startpoint && p.startpoint.toLowerCase().includes(lower)) ||
        (p.id && p.id.toLowerCase().includes(lower)) ||
        (p.group && p.group.toLowerCase().includes(lower)),
    );
  }, [paths, filter]);

  const activePath = useMemo(() => {
    if (selectedPathId) {
      return filteredPaths.find(p => p.id === selectedPathId) || filteredPaths[0];
    }
    return filteredPaths[0];
  }, [filteredPaths, selectedPathId]);

  // Setup D3 Zoom
  useEffect(() => {
    if (!svgRef.current) return;
    const svg = d3.select(svgRef.current);
    const zoom = d3
      .zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.1, 4])
      .on("zoom", (e) => {
        setTransform(e.transform);
        setHoveredElement(null);
      });
    zoomRef.current = zoom;
    svg.call(zoom);
    return () => {
      // Stop zoom timers that would otherwise run on the detached SVG.
      svg.interrupt();
      svg.on(".zoom", null);
    };
  }, []);

  // Center path on load or change
  useEffect(() => {
    if (activePath && zoomRef.current && svgRef.current) {
      const elementsCount = (activePath.pathElements && activePath.pathElements.length > 0) 
        ? activePath.pathElements.length 
        : 2;
      
      const totalWidth = elementsCount * NODE_SPACING_X;
      const scale = Math.min(1, (viewport.w - 100) / totalWidth);
      
      const y = viewport.h / 2;
      const x = 50;

      d3.select(svgRef.current)
        .transition()
        .duration(750)
        .call(
          zoomRef.current.transform,
          d3.zoomIdentity
            .translate(x, y - (NODE_HEIGHT * scale) / 2)
            .scale(scale),
        );
    }
  }, [activePath?.id, viewport.w, viewport.h]);

  const elements = useMemo(() => {
    if (!activePath) return [];
    let elems = activePath.pathElements;
    if (!elems || elems.length === 0) {
      elems = [];
      if (activePath.startpoint) elems.push({ pin: activePath.startpoint, type: "Launch Endpoint", incr: 0, path: 0 });
      if (activePath.endpoint) elems.push({ pin: activePath.endpoint, type: "Capture Endpoint", incr: 0, path: 0 });
    }
    return elems;
  }, [activePath]);

  const hasIntermediate = activePath?.pathElements && activePath.pathElements.length > 2;

  const completeness = useMemo(() => {
    if (!activePath) return null;
    let hasTrans = false;
    let hasFanout = false;
    if (activePath.pathElements) {
      hasTrans = activePath.pathElements.some(e => e.transition !== undefined);
      hasFanout = activePath.pathElements.some(e => e.fanout !== undefined);
    }
    return [
      { label: "Launch Endpoint", present: !!activePath.startpoint },
      { label: "Capture Endpoint", present: !!activePath.endpoint },
      { label: "Slack", present: activePath.slack !== undefined },
      { label: "Arrival Time", present: activePath.arrivalTime !== undefined || (activePath.pathElements && activePath.pathElements.length > 0) },
      { label: "Intermediate Logic Cells", present: !!hasIntermediate },
      { label: "Transition", present: hasTrans || activePath.transition !== undefined },
      { label: "Fanout", present: hasFanout || activePath.fanout !== undefined },
    ];
  }, [activePath, hasIntermediate]);

  const centerGraph = () => {
    if (zoomRef.current && svgRef.current) {
      const elementsCount = elements.length;
      const totalWidth = elementsCount * NODE_SPACING_X;
      const scale = Math.min(1, (viewport.w - 100) / totalWidth);
      d3.select(svgRef.current)
        .transition()
        .duration(500)
        .call(zoomRef.current.transform, d3.zoomIdentity.translate(50, viewport.h / 2 - (NODE_HEIGHT * scale) / 2).scale(scale));
    }
  };

  if (paths.length === 0) {
    return (
      <div className="flex flex-col h-full rounded-3xl bg-slate-900/40 border border-cyan-500/10 cyber-border relative overflow-hidden items-center justify-center">
        <CheckCircle2 className="w-10 h-10 text-emerald-500/50 mb-4" />
        <div className="text-slate-400 font-mono text-sm uppercase tracking-widest">
          No Timing Paths
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full rounded-3xl bg-slate-900/40 border border-cyan-500/10 cyber-border relative overflow-hidden">
      
      {/* Sidebar Path List */}
      <div className={cn("flex flex-col border-r border-slate-800/50 bg-slate-950/50 transition-all", isSidebarOpen ? "w-72" : "w-12")}>
        <div 
          className="flex items-center justify-between p-4 cursor-pointer hover:bg-slate-900/50 border-b border-slate-800/50 shrink-0"
          onClick={() => setIsSidebarOpen(!isSidebarOpen)}
        >
          {isSidebarOpen ? (
            <h3 className="text-xs font-bold text-slate-100 uppercase tracking-widest">Timing Paths ({filteredPaths.length})</h3>
          ) : (
             <h3 className="text-xs font-bold text-slate-100 uppercase tracking-widest rotate-90 -ml-2 mt-4 whitespace-nowrap">Paths</h3>
          )}
          <ChevronRight className={cn("w-4 h-4 text-slate-400 transition-transform", isSidebarOpen ? "rotate-180" : "")} />
        </div>
        
        {isSidebarOpen && (
          <div 
            className="flex-1 overflow-y-auto overflow-x-hidden p-2 custom-scrollbar relative"
            onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
          >
            <div style={{ height: `${filteredPaths.length * 68}px`, position: "relative" }}>
              {filteredPaths.slice(
                Math.max(0, Math.floor(scrollTop / 68) - 2),
                Math.min(filteredPaths.length, Math.floor(scrollTop / 68) + Math.ceil(viewport.h / 68) + 2)
              ).map((p, index) => {
                const actualIndex = Math.max(0, Math.floor(scrollTop / 68) - 2) + index;
                const isSelected = activePath?.id === p.id;
                const slackNum = typeof p.slack === 'string' ? parseFloat(p.slack) : p.slack;
                const isCrit = slackNum !== undefined && slackNum < 0;
                return (
                  <div 
                    key={`${p.id}-${actualIndex}`}
                    onClick={() => {
                      onSelectPath(p.id!);
                      if (p.violatingHotspots && p.violatingHotspots.length > 0) {
                        onSelectHotspot(p.violatingHotspots[0]);
                      }
                    }}
                    className={cn(
                      "absolute w-full p-3 rounded-lg cursor-pointer border transition-colors",
                      isSelected ? 
                        (isCrit ? "bg-red-950/30 border-red-500/50" : "bg-cyan-950/30 border-cyan-500/50") : 
                        "bg-slate-900/50 border-transparent hover:bg-slate-800/50"
                    )}
                    style={{ top: `${actualIndex * 68}px`, height: "60px", width: "calc(100% - 16px)" }}
                  >
                    <div className="flex justify-between items-center mb-1">
                      <span className="text-xs font-mono font-bold text-slate-200 truncate pr-2">{p.id || `Path ${actualIndex+1}`}</span>
                      <span className={cn("text-[10px] font-mono", isCrit ? "text-red-400" : "text-emerald-400")}>
                        {slackNum !== undefined ? `${slackNum}ns` : 'N/A'}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-500 font-mono truncate" title={p.endpoint}>
                      {p.endpoint}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Main Graph Area */}
      <div className="flex-1 flex flex-col relative min-w-0" ref={containerRef}>
        <div className="absolute top-4 left-4 right-4 flex justify-between items-start z-10 pointer-events-none">
          <div className="pointer-events-auto">
            {!hasIntermediate && (
              <div className="bg-yellow-950/80 border border-yellow-500/30 text-yellow-200/80 px-4 py-2 rounded shadow-lg text-xs font-mono mb-2 backdrop-blur-sm">
                Intermediate timing points are not present in the uploaded report.
              </div>
            )}
            {activePath && (
              <div className="bg-slate-950/80 border border-slate-800 px-4 py-2 rounded shadow-lg text-xs font-mono backdrop-blur-sm inline-block">
                <span className="text-slate-500 mr-2">Displaying:</span>
                <span className="text-cyan-400 font-bold">{activePath.id}</span>
              </div>
            )}
          </div>
          
          <div className="relative pointer-events-auto">
            <button 
              onClick={() => setShowCompleteness(!showCompleteness)}
              className="flex items-center gap-2 bg-slate-950/80 border border-slate-700 hover:border-slate-500 px-3 py-1.5 rounded shadow-lg text-xs font-mono text-slate-300 transition-colors backdrop-blur-sm"
            >
              <Info className="w-3 h-3" />
              Parser Completeness
              <ChevronDown className="w-3 h-3" />
            </button>
            {showCompleteness && completeness && (
              <div className="absolute top-full right-0 mt-2 w-64 bg-slate-950 border border-slate-700 shadow-xl rounded-lg p-3 z-50">
                <div className="text-[10px] uppercase tracking-widest text-slate-500 mb-2 font-bold">Timing Data Completeness</div>
                <div className="space-y-1.5">
                  {completeness.map((c, i) => (
                    <div key={i} className="flex items-center gap-2 text-xs font-mono">
                      {c.present ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      ) : (
                        <X className="w-3.5 h-3.5 text-red-500 shrink-0" />
                      )}
                      <span className={c.present ? "text-slate-300" : "text-slate-600"}>{c.label}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        <svg
          ref={svgRef}
          className="absolute inset-0 w-full h-full cursor-grab active:cursor-grabbing"
          style={{ touchAction: "none" }}
        >
          <defs>
            <marker id="arrowhead" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="#0ea5e9" />
            </marker>
            <marker id="arrowhead-critical" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="#ef4444" />
            </marker>
          </defs>

          <g transform={`translate(${transform.x}, ${transform.y}) scale(${transform.k})`}>
            {activePath && (
              <g>
                {/* Edges */}
                {elements.map((el, i) => {
                  if (i === elements.length - 1) return null;
                  const x1 = i * NODE_SPACING_X + NODE_WIDTH;
                  const y1 = 0 + NODE_HEIGHT / 2;
                  const x2 = (i + 1) * NODE_SPACING_X - 2;
                  const y2 = 0 + NODE_HEIGHT / 2;
                  
                  const slackNum = typeof activePath.slack === 'string' ? parseFloat(activePath.slack) : activePath.slack;
                  const isCrit = slackNum !== undefined && slackNum < 0;
                  const strokeColor = isCrit ? "#ef4444" : "#0ea5e9";
                  const markerId = isCrit ? "url(#arrowhead-critical)" : "url(#arrowhead)";

                  return (
                    <g key={`edge-${i}`}>
                      <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={strokeColor} strokeWidth={2} markerEnd={markerId} />
                    </g>
                  );
                })}

                {/* Nodes */}
                {elements.map((el, i) => {
                  const x = i * NODE_SPACING_X;
                  const y = 0;
                  const slackNum = typeof activePath.slack === 'string' ? parseFloat(activePath.slack) : activePath.slack;
                  const isCrit = slackNum !== undefined && slackNum < 0;

                  return (
                    <foreignObject key={`node-${i}`} x={x} y={y} width={NODE_WIDTH} height={NODE_HEIGHT}>
                      <div
                        className={cn(
                          "w-full h-full rounded border-2 flex flex-col bg-slate-900 overflow-hidden transition-all cursor-pointer",
                          isCrit ? "border-red-500/50 hover:border-red-400" : "border-cyan-500/50 hover:border-cyan-400"
                        )}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectHotspot(el.pin);
                        }}
                        onMouseEnter={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect();
                          setHoveredElement({ element: el, pathObj: activePath, screenX: rect.left, screenY: rect.bottom });
                        }}
                        onMouseLeave={() => setHoveredElement(null)}
                      >
                        <div className={cn(
                          "px-2 py-1 text-[10px] font-mono font-bold truncate border-b border-slate-800 flex justify-between",
                          isCrit ? "bg-red-950/40 text-red-300" : "bg-slate-800 text-slate-300"
                        )}>
                          <span className="truncate">{el.type || 'Pin'}</span>
                          {el.incr !== undefined && (
                            <span className={isCrit ? "text-red-400" : "text-cyan-400"}>+{el.incr.toFixed(3)}</span>
                          )}
                        </div>
                        <div className="px-2 py-1.5 flex-1 text-[11px] text-slate-100 font-mono font-bold truncate" title={el.pin}>
                          {el.pin}
                        </div>
                        <div className="px-2 py-1 bg-slate-950/50 flex justify-between text-[9px] font-mono text-slate-400">
                          {el.path !== undefined ? <span>Arr: {el.path.toFixed(3)}</span> : <span></span>}
                          {el.transition !== undefined && <span>Trans: {el.transition.toFixed(3)}</span>}
                          {el.fanout !== undefined && <span>FO: {el.fanout}</span>}
                        </div>
                      </div>
                    </foreignObject>
                  );
                })}
              </g>
            )}
          </g>
        </svg>

        {/* Tooltip */}
        {hoveredElement && (
          <div
            className="fixed z-50 bg-slate-950 border border-slate-700 shadow-2xl rounded-lg p-4 text-xs font-mono text-slate-300 w-96 pointer-events-none"
            style={{
              left: Math.min(hoveredElement.screenX, window.innerWidth - 384),
              top: hoveredElement.screenY + 220 > window.innerHeight
                ? hoveredElement.screenY - NODE_HEIGHT - 230
                : hoveredElement.screenY + 10,
            }}
          >
            <div className="font-bold text-cyan-400 mb-3 border-b border-slate-800 pb-2 break-all">
              {hoveredElement.element.pin}
            </div>
            <div className="grid grid-cols-[120px_1fr] gap-y-2 gap-x-2">
              <div className="text-slate-500">Cell Type:</div>
              <div className="text-right text-slate-200">{hoveredElement.element.type || "Not Present In Uploaded Report"}</div>

              <div className="text-slate-500">Arrival Time:</div>
              <div className="text-right text-slate-200">{hoveredElement.element.path !== undefined ? hoveredElement.element.path : "Not Present In Uploaded Report"}</div>

              <div className="text-slate-500">Required Time:</div>
              <div className="text-right text-slate-200">{hoveredElement.pathObj.requiredTime !== undefined ? hoveredElement.pathObj.requiredTime : "Not Present In Uploaded Report"}</div>

              <div className="text-slate-500">Incr Delay:</div>
              <div className="text-right text-slate-200">{hoveredElement.element.incr !== undefined ? hoveredElement.element.incr : "Not Present In Uploaded Report"}</div>

              <div className="text-slate-500">Transition:</div>
              <div className="text-right text-slate-200">{hoveredElement.element.transition !== undefined ? hoveredElement.element.transition : "Not Present In Uploaded Report"}</div>

              <div className="text-slate-500">Load:</div>
              <div className="text-right text-slate-200">Not Present In Uploaded Report</div>

              <div className="text-slate-500">Fanout:</div>
              <div className="text-right text-slate-200">{hoveredElement.element.fanout !== undefined ? hoveredElement.element.fanout : "Not Present In Uploaded Report"}</div>

              <div className="text-slate-500">Capacitance:</div>
              <div className="text-right text-slate-200">{hoveredElement.element.capacitance !== undefined ? hoveredElement.element.capacitance : "Not Present In Uploaded Report"}</div>
            </div>
          </div>
        )}

        {/* Controls */}
        <div className="absolute bottom-4 right-4 flex gap-2 z-10">
          <button
            onClick={() => zoomRef.current && d3.select(svgRef.current).transition().duration(300).call(zoomRef.current.scaleBy, 1.5)}
            className="w-8 h-8 rounded bg-slate-900/80 border border-slate-700 flex items-center justify-center text-slate-400 hover:text-cyan-400 hover:border-cyan-500 shadow-lg backdrop-blur-sm"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <button
            onClick={() => zoomRef.current && d3.select(svgRef.current).transition().duration(300).call(zoomRef.current.scaleBy, 0.66)}
            className="w-8 h-8 rounded bg-slate-900/80 border border-slate-700 flex items-center justify-center text-slate-400 hover:text-cyan-400 hover:border-cyan-500 shadow-lg backdrop-blur-sm"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <button
            onClick={centerGraph}
            className="w-8 h-8 rounded bg-slate-900/80 border border-slate-700 flex items-center justify-center text-slate-400 hover:text-cyan-400 hover:border-cyan-500 shadow-lg backdrop-blur-sm"
          >
            <Maximize2 className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
