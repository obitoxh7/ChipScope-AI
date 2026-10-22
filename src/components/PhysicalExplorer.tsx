import React, { useState, useMemo, useRef, useEffect, useCallback } from "react";
import { HotspotCoordinate } from "../types";
import { cn } from "../lib/utils";
import {
  Search,
  AlertTriangle,
  Zap,
  Layers,
  Navigation,
  Thermometer,
  Map,
  Component,
  LayoutGrid,
  Box,
  MousePointer2,
  Maximize,
  Minus,
  Plus,
  Crosshair,
} from "lucide-react";
import { TclExecutionConsole } from "./TclExecutionConsole";
import type { PlacementSequence } from '../lib/capturePresentation';
import type { DefDieGeometry } from '../lib/defPhysicalSnapshot';
import type { DefCellMasterEvidence } from '../lib/defCellMasters';
import { MinimapBackground } from '../lib/minimapBackground';
import type { FootprintProjection } from '../lib/physicalFootprints';

export interface PhysicalExplorerProps {
  readOnly?: boolean;
  pathSequence?: PlacementSequence;
  dieGeometry?:DefDieGeometry;
  originCloud?:boolean;
  cellMasters?:DefCellMasterEvidence;
  footprints?:FootprintProjection;
  coordinates: HotspotCoordinate[];
  onAction: (prompt: string) => void;
  selectedHotspotIds?: string[];
  selectedPathId?: string | null;
  onSelectHotspot?: (hotspotId: string) => void;
  tclOutput?: string;
}

const LAYER_MAPPING: Record<string, string> = {
  MACRO: "macros",
  PLACEMENT: "placement",
  CELL: "placement",
  STDCELL: "placement",
  BLOCKAGE: "placement",
  KEEPOUT: "placement",
  ROUTING: "routing",
  NET: "routing",
  WIRE: "routing",
  CONGESTION: "congestion",
  POWER: "power",
  PG: "power",
  STRIPE: "power",
  DRC: "drc",
  IR_DROP: "irDrop",
  TIMING: "timing",
  CLOCK: "clock",
  ANNOTATION: "annotations",
};

export function PhysicalExplorer({
  coordinates,
  onAction,
  selectedHotspotIds,
  selectedPathId,
  onSelectHotspot,
  tclOutput,
  readOnly = false,
  pathSequence,
  dieGeometry,
  originCloud=false,
  cellMasters,
  footprints,
}: PhysicalExplorerProps) {
  const [geometryMode,setGeometryMode]=useState('origins');
  const footprintById=useMemo(()=>new globalThis.Map(footprints?.footprints.map(f=>[f.instanceId,f])||[]),[footprints]);
  const footprintMode=geometryMode==='footprints'&&footprintById.size>0;
  useEffect(()=>setGeometryMode('origins'),[footprints?.binding.captureId,footprints?.binding.manifestSha256,footprints?.binding.placementArtifactSha256]);
  const [searchTerm, setSearchTerm] = useState("");
  const [localSelectedCoords, setLocalSelectedCoords] = useState<HotspotCoordinate[]>([]);
  const [hoveredCoordId, setHoveredCoordId] = useState<string | null>(null);

  const realCoordinates = useMemo(() => {
    return coordinates.filter((c) => c.source !== "INFERRED_FALLBACK");
  }, [coordinates]);

  const hasCoords = realCoordinates.length > 0;

  const availableLayers = useMemo(() => {
    const types = new Set(realCoordinates.map((c) => LAYER_MAPPING[c.type] || "annotations"));
    return {
      grid: true,
      die: dieGeometry?.state==='AVAILABLE' && !!dieGeometry.die,
      core: false,
      macros: types.has("macros"),
      placement: types.has("placement"),
      routing: types.has("routing"),
      congestion: types.has("congestion"),
      power: types.has("power"),
      drc: types.has("drc"),
      irDrop: types.has("irDrop"),
      timing: types.has("timing"),
      clock: types.has("clock"),
      annotations: types.has("annotations"),
    };
  }, [realCoordinates,dieGeometry]);

  const [activeLayers, setActiveLayers] = useState({
    grid: true,
    die: true,
    core: true,
    macros: true,
    placement: true,
    routing: true,
    congestion: true,
    power: true,
    drc: true,
    irDrop: true,
    timing: true,
    clock: true,
    annotations: true,
  });

  const toggleLayer = (layer: keyof typeof activeLayers) => {
    setActiveLayers((prev) => ({ ...prev, [layer]: !prev[layer] }));
  };

  const [transform, setTransform] = useState({ x: 0, y: 0, scale: 1 });
  const [mousePos, setMousePos] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [isSelecting, setIsSelecting] = useState(false);
  const [selectionBox, setSelectionBox] = useState<{ startX: number; startY: number; endX: number; endY: number } | null>(null);

  const dragStart = useRef({ x: 0, y: 0 });
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const minimapCanvasRef = useRef<HTMLCanvasElement>(null);
  const minimapBackground=useRef<MinimapBackground|null>(null);
  if(!minimapBackground.current)minimapBackground.current=new MinimapBackground();
  const [viewportVersion,setViewportVersion]=useState(0);
  useEffect(()=>{
    const element=containerRef.current;if(!element)return;let previous='',query:MediaQueryList|null=null;
    const resize=()=>{const rect=element.getBoundingClientRect(),key=`${rect.width}:${rect.height}:${window.devicePixelRatio||1}`;if(key===previous)return;previous=key;setViewportVersion(v=>v+1);query?.removeEventListener('change',resize);query=window.matchMedia?.(`(resolution: ${window.devicePixelRatio||1}dppx)`)||null;query?.addEventListener('change',resize);};
    const observer=typeof ResizeObserver==='function'?new ResizeObserver(resize):null;observer?.observe(element);window.addEventListener('resize',resize);resize();
    return()=>{observer?.disconnect();window.removeEventListener('resize',resize);query?.removeEventListener('change',resize);};
  },[]);

  const selectedCoords = useMemo(() => {
    if (selectedHotspotIds !== undefined) {
      if (selectedHotspotIds.length === 0) return [];
      return realCoordinates.filter((c) => selectedHotspotIds.includes(c.id!));
    }
    return localSelectedCoords;
  }, [selectedHotspotIds, localSelectedCoords, realCoordinates]);

  const setSelectedCoordsWrapper = (coords: HotspotCoordinate[]) => {
    if (onSelectHotspot) {
      if (coords.length > 0) {
        onSelectHotspot(coords[0].id!);
      }
    }
    setLocalSelectedCoords(coords);
  };

  const selectedIds=useMemo(()=>new Set(selectedCoords.map(c=>c.id)),[selectedCoords]);
  const mastersByInstance=useMemo(()=>new globalThis.Map(cellMasters?.instances.map(c=>[c.instanceName,c])||[]),[cellMasters]);
  const relatedIds=useMemo(()=>new Set(pathSequence?.segments.flatMap(s=>s.map(p=>p.id))||[]),[pathSequence]);
  const filtered = useMemo(() => {
    if (!hasCoords) return [];
    const lowerSearch = searchTerm.toLowerCase();
    return realCoordinates.filter(
      (c) =>
        c.description?.toLowerCase().includes(lowerSearch) ||
        c.type.toLowerCase().includes(lowerSearch) ||
        c.id?.toLowerCase().includes(lowerSearch) ||
        c.violationCategory?.toLowerCase().includes(lowerSearch) ||
        c.rootCause?.toLowerCase().includes(lowerSearch) ||
        c.relatedNodes?.some((node) => node.toLowerCase().includes(lowerSearch)) ||
        c.relatedClusters?.some((cluster) => cluster.toLowerCase().includes(lowerSearch))
    );
  }, [realCoordinates, searchTerm, hasCoords]);

  const bounds = useMemo(() => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

    if (!hasCoords) {
      return { minX: 0, maxX: 1000, minY: 0, maxY: 1000, width: 1000, height: 1000 };
    }

    realCoordinates.forEach((c) => {
      if (c.point && !c.point.some(isNaN)) {
        if (c.point[0] < minX) minX = c.point[0];
        if (c.point[0] > maxX) maxX = c.point[0];
        if (c.point[1] < minY) minY = c.point[1];
        if (c.point[1] > maxY) maxY = c.point[1];
      } else if (c.bbox && !c.bbox.some(isNaN)) {
        if (c.bbox[0] < minX) minX = c.bbox[0];
        if (c.bbox[2] > maxX) maxX = c.bbox[2];
        if (c.bbox[1] < minY) minY = c.bbox[1];
        if (c.bbox[3] > maxY) maxY = c.bbox[3];
      }
    });

    if(dieGeometry?.state==='AVAILABLE'&&dieGeometry.die){const b=dieGeometry.die.bboxMicrons;minX=Math.min(minX,b[0]);minY=Math.min(minY,b[1]);maxX=Math.max(maxX,b[2]);maxY=Math.max(maxY,b[3]);}
    if (minX === Infinity) {
      return { minX: 0, maxX: 1000, minY: 0, maxY: 1000, width: 1000, height: 1000 };
    }

    const padX = Math.max((maxX - minX) * 0.15, 50) || 50;
    const padY = Math.max((maxY - minY) * 0.15, 50) || 50;

    return {
      minX: minX - padX,
      maxX: maxX + padX,
      minY: minY - padY,
      maxY: maxY + padY,
      width: Math.max(maxX - minX + padX * 2, 100),
      height: Math.max(maxY - minY + padY * 2, 100),
    };
  }, [realCoordinates, hasCoords,dieGeometry]);

  const fitToBounds = useCallback(() => {
    if (!containerRef.current || !hasCoords) return;
    const rect = containerRef.current.getBoundingClientRect();
    const scaleX = (rect.width || 800) / bounds.width;
    const scaleY = (rect.height || 600) / bounds.height;
    const s = Math.max(Math.min(scaleX, scaleY) * 0.9, 0.01) || 1;
    const cx = ((rect.width || 800) - bounds.width * s) / 2;
    const cy = ((rect.height || 600) - bounds.height * s) / 2;
    setTransform({
      x: cx - bounds.minX * s || 0,
      y: cy - bounds.minY * s || 0,
      scale: s,
    });
  }, [bounds, hasCoords]);

  useEffect(() => {
    fitToBounds();
  }, [fitToBounds]);

  const getHotspotColor = (c: HotspotCoordinate) => {
    if (c.severity === "CRITICAL") return "#ef4444";
    if (c.severity === "HIGH") return "#f97316";
    if (c.severity === "MEDIUM") return "#eab308";
    
    const category = LAYER_MAPPING[c.type] || "annotations";
    switch (category) {
      case "timing": return "#eab308";
      case "congestion": return "#d946ef";
      case "irDrop": return "#f97316";
      case "drc": return "#ef4444";
      case "macros": return "#6366f1";
      case "placement": return "#3b82f6";
      case "routing": return "#14b8a6";
      case "power": return "#ec4899";
      case "clock": return "#8b5cf6";
      default: return "#10b981";
    }
  };

  const isHotspotRelatedToPath = (c: HotspotCoordinate) => {
    if (!selectedPathId) return false;
    return (
      relatedIds.has(c.id) ||
      c.relatedNodes?.some(
        (rn) => rn === selectedPathId,
      ) || false
    );
  };

  // Rendering Loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !containerRef.current) return;
    
    const dpr = window.devicePixelRatio || 1;
    const rect = containerRef.current.getBoundingClientRect();
    
    if (canvas.width !== rect.width * dpr || canvas.height !== rect.height * dpr) {
      canvas.width = rect.width * dpr;
      canvas.height = rect.height * dpr;
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, rect.width, rect.height);
    
    if (!hasCoords) {
      ctx.restore();
      return;
    }

    ctx.translate(transform.x, transform.y);
    ctx.scale(transform.scale, transform.scale);

    const viewportMinX = -transform.x / transform.scale;
    const viewportMinY = -transform.y / transform.scale;
    const viewportMaxX = (rect.width - transform.x) / transform.scale;
    const viewportMaxY = (rect.height - transform.y) / transform.scale;

    // Draw Grid
    if (activeLayers.grid) {
      ctx.strokeStyle = "rgba(255, 255, 255, 0.05)";
      ctx.lineWidth = 1 / transform.scale;
      ctx.beginPath();
      const step = Math.max(bounds.width / 20, 10 / transform.scale);
      for (let x = bounds.minX; x <= bounds.maxX; x += step) {
        if (x < viewportMinX || x > viewportMaxX) continue;
        ctx.moveTo(x, bounds.minY);
        ctx.lineTo(x, bounds.maxY);
      }
      for (let y = bounds.minY; y <= bounds.maxY; y += step) {
        if (y < viewportMinY || y > viewportMaxY) continue;
        ctx.moveTo(bounds.minX, y);
        ctx.lineTo(bounds.maxX, y);
      }
      ctx.stroke();
    }

    // bounds are padded view extents, never source-backed die/core geometry.
    if(activeLayers.die && dieGeometry?.state==='AVAILABLE' && dieGeometry.die){
      const b=dieGeometry.die.bboxMicrons;ctx.strokeStyle='#facc15';ctx.lineWidth=2/transform.scale;ctx.strokeRect(b[0],b[1],b[2]-b[0],b[3]-b[1]);
    }

    // Virtualized Object Rendering
    if(footprintMode&&activeLayers.placement){ctx.fillStyle='#818cf8';ctx.globalAlpha=0.55;ctx.beginPath();for(const c of realCoordinates){const f=footprintById.get(c.id||'');if(!f)continue;const b=f.bboxMicrons;if(b[2]<viewportMinX||b[0]>viewportMaxX||b[3]<viewportMinY||b[1]>viewportMaxY)continue;ctx.rect(b[0],b[1],b[2]-b[0],b[3]-b[1]);}ctx.fill();ctx.globalAlpha=1;}
    if(originCloud&&activeLayers.placement){
      ctx.fillStyle='#3b82f6';ctx.globalAlpha=0.65;ctx.beginPath();const size=2/transform.scale;
      for(const c of realCoordinates)if(c.type==='PLACEMENT'&&c.point&&c.point[0]>=viewportMinX&&c.point[0]<=viewportMaxX&&c.point[1]>=viewportMinY&&c.point[1]<=viewportMaxY)
        ctx.rect(c.point[0]-size/2,c.point[1]-size/2,size,size);
      ctx.fill();ctx.globalAlpha=1;
    }
    for (const c of realCoordinates) {
      const category = LAYER_MAPPING[c.type] || "annotations";
      if (!activeLayers[category as keyof typeof activeLayers]) continue;
      if(originCloud&&c.type==='PLACEMENT'&&c.point&&!selectedIds.has(c.id)&&hoveredCoordId!==c.id&&!isHotspotRelatedToPath(c))continue;

      let bMinX, bMinY, bMaxX, bMaxY;

      if (c.bbox && c.bbox.length === 4) {
        bMinX = c.bbox[0];
        bMinY = c.bbox[1];
        bMaxX = c.bbox[2];
        bMaxY = c.bbox[3];
      } else if (c.point && c.point.length === 2) {
        bMinX = c.point[0] - 5;
        bMinY = c.point[1] - 5;
        bMaxX = c.point[0] + 5;
        bMaxY = c.point[1] + 5;
      } else {
        continue;
      }

      // Viewport culling
      if (bMaxX < viewportMinX || bMinX > viewportMaxX || bMaxY < viewportMinY || bMinY > viewportMaxY) {
        continue;
      }

      const isSel = selectedIds.has(c.id);
      const isHov = hoveredCoordId === c.id;
      const isRel = isHotspotRelatedToPath(c);
      const color = getHotspotColor(c);

      ctx.globalAlpha = selectedCoords.length === 0 && !selectedPathId ? 0.8 : (isSel || isRel || isHov ? 1.0 : 0.2);
      ctx.fillStyle = color;
      
      if (c.bbox) {
        const w = Math.max(c.bbox[2] - c.bbox[0], 2 / transform.scale);
        const h = Math.max(c.bbox[3] - c.bbox[1], 2 / transform.scale);
        ctx.globalAlpha = isSel || isRel || isHov ? 0.6 : 0.3;
        ctx.fillRect(c.bbox[0], c.bbox[1], w, h);
        
        ctx.globalAlpha = isSel || isRel || isHov ? 1.0 : 0.6;
        ctx.strokeStyle = color;
        ctx.lineWidth = (isSel || isRel || isHov ? 2 : 1) / transform.scale;
        ctx.strokeRect(c.bbox[0], c.bbox[1], w, h);

        if (category === "macros" && transform.scale > 0.5) {
          ctx.fillStyle = "rgba(255,255,255,0.8)";
          ctx.font = `${10 / transform.scale}px monospace`;
          ctx.fillText(c.id || "", c.bbox[0] + 5 / transform.scale, c.bbox[1] + 15 / transform.scale);
        }

      } else if (c.point) {
        ctx.beginPath();
        ctx.arc(c.point[0], c.point[1], (isSel || isRel || isHov ? 6 : 4) / transform.scale, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#000";
        ctx.lineWidth = 1 / transform.scale;
        ctx.stroke();
      }
    }

    ctx.globalAlpha = 1.0;
    if (selectedPathId && pathSequence) {
      ctx.strokeStyle = '#22d3ee';
      ctx.lineWidth = 2 / transform.scale;
      ctx.setLineDash([6 / transform.scale, 4 / transform.scale]);
      for (const segment of pathSequence.segments) {
        if (segment.length < 2) continue;
        ctx.beginPath();
        segment.forEach((c, i) => i ? ctx.lineTo(...c.point) : ctx.moveTo(...c.point));
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }
    
    // Draw Selection Box
    if (isSelecting && selectionBox) {
      const { startX, startY, endX, endY } = selectionBox;
      const w = endX - startX;
      const h = endY - startY;
      ctx.fillStyle = "rgba(6, 182, 212, 0.1)";
      ctx.fillRect(startX, startY, w, h);
      ctx.strokeStyle = "#06b6d4";
      ctx.lineWidth = 1 / transform.scale;
      ctx.setLineDash([5 / transform.scale, 5 / transform.scale]);
      ctx.strokeRect(startX, startY, w, h);
      ctx.setLineDash([]);
    }

    ctx.restore();
    
    // Ruler Overlay Rendering (X and Y axis)
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(0, 0, rect.width, 20); // Top ruler
    ctx.fillRect(0, 0, 20, rect.height); // Left ruler
    
    ctx.fillStyle = "#64748b";
    ctx.font = "9px monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    
    // X Ruler
    const stepX = 100 * transform.scale;
    const startXPx = transform.x % stepX;
    for (let xPx = startXPx + 20; xPx < rect.width; xPx += stepX) {
      const realX = (xPx - transform.x) / transform.scale;
      ctx.fillRect(xPx, 15, 1, 5);
      ctx.fillText(Math.round(realX).toString(), xPx, 2);
    }
    
    // Y Ruler
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const stepY = 100 * transform.scale;
    const startYPx = transform.y % stepY;
    for (let yPx = startYPx + 20; yPx < rect.height; yPx += stepY) {
      const realY = (yPx - transform.y) / transform.scale;
      ctx.fillRect(15, yPx, 5, 1);
      ctx.save();
      ctx.translate(2, yPx);
      ctx.rotate(-Math.PI / 2);
      ctx.fillText(Math.round(realY).toString(), 0, 0);
      ctx.restore();
    }
    
    // Corner block
    ctx.fillStyle = "#1e293b";
    ctx.fillRect(0, 0, 20, 20);
    ctx.restore();

  }, [transform, activeLayers, realCoordinates, selectedCoords, hoveredCoordId, selectedPathId, pathSequence, isSelecting, selectionBox, bounds,dieGeometry,originCloud,selectedIds,relatedIds,viewportVersion,footprintMode,footprintById]);

  // Minimap Rendering
  useEffect(() => {
    const canvas = minimapCanvasRef.current;
    if (!canvas || !hasCoords) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    
    const mapScaleX = canvas.width / (bounds.width + 100);
    const mapScaleY = canvas.height / (bounds.height + 100);
    const mapScale = Math.min(mapScaleX, mapScaleY);
    
    const cx = (canvas.width - (bounds.width + 100) * mapScale) / 2;
    const cy = (canvas.height - (bounds.height + 100) * mapScale) / 2;
    const drawBackground=(background:CanvasRenderingContext2D)=>{
      background.save();background.translate(cx,cy);background.scale(mapScale,mapScale);background.translate(-(bounds.minX-50),-(bounds.minY-50));
      // Padded view extent/density markers, never core or cell footprints.
      background.fillStyle='rgba(15, 23, 42, 0.8)';background.strokeStyle='#475569';background.lineWidth=2/mapScale;
      background.fillRect(bounds.minX,bounds.minY,bounds.width,bounds.height);background.strokeRect(bounds.minX,bounds.minY,bounds.width,bounds.height);
      background.fillStyle='rgba(6, 182, 212, 0.4)';
      for(const c of realCoordinates){if(c.point)background.fillRect(c.point[0]-10,c.point[1]-10,20,20);else if(c.bbox)background.fillRect(c.bbox[0],c.bbox[1],c.bbox[2]-c.bbox[0],c.bbox[3]-c.bbox[1]);}
      background.restore();
    };
    if(!minimapBackground.current!.paint(ctx,{coordinates:realCoordinates,bounds,width:canvas.width,height:canvas.height,dpr:window.devicePixelRatio||1},drawBackground))drawBackground(ctx);
    ctx.save();ctx.translate(cx,cy);ctx.scale(mapScale,mapScale);ctx.translate(-(bounds.minX-50),-(bounds.minY-50));

    // Draw Viewport Rect
    if (containerRef.current) {
      const rect = containerRef.current.getBoundingClientRect();
      const vw = rect.width / transform.scale;
      const vh = rect.height / transform.scale;
      const vx = -transform.x / transform.scale;
      const vy = -transform.y / transform.scale;
      
      ctx.strokeStyle = "#f8fafc";
      ctx.lineWidth = 2 / mapScale;
      ctx.strokeRect(vx, vy, vw, vh);
      ctx.fillStyle = "rgba(255, 255, 255, 0.1)";
      ctx.fillRect(vx, vy, vw, vh);
    }
    
    ctx.restore();
  }, [transform, bounds, realCoordinates, hasCoords,viewportVersion]);


  const getCanvasPoint = (e: React.PointerEvent | React.MouseEvent | WheelEvent) => {
    if (!containerRef.current) return { cx: 0, cy: 0, rx: 0, ry: 0 };
    const rect = containerRef.current.getBoundingClientRect();
    const cx = e.clientX - rect.left;
    const cy = e.clientY - rect.top;
    const rx = (cx - transform.x) / transform.scale;
    const ry = (cy - transform.y) / transform.scale;
    return { cx, cy, rx, ry };
  };

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !hasCoords) return;
    const handleNativeWheel = (e: WheelEvent) => {
      e.preventDefault();
      const { cx, cy } = getCanvasPoint(e);
      const zoomFactor = 1.1;
      setTransform((t) => {
        let newScale = t.scale;
        if (e.deltaY < 0) newScale *= zoomFactor;
        else newScale /= zoomFactor;
        newScale = Math.max(0.01, Math.min(newScale, 100));
        const scaleChange = newScale - t.scale;
        const newX = t.x - (cx - t.x) * (scaleChange / t.scale);
        const newY = t.y - (cy - t.y) * (scaleChange / t.scale);
        return { x: newX, y: newY, scale: newScale };
      });
    };
    el.addEventListener("wheel", handleNativeWheel, { passive: false });
    return () => el.removeEventListener("wheel", handleNativeWheel);
  }, [hasCoords]);

  const handlePointerDown = (e: React.PointerEvent) => {
    if (!hasCoords) return;
    const { cx, cy, rx, ry } = getCanvasPoint(e);
    
    if (e.shiftKey) {
      setIsSelecting(true);
      setSelectionBox({ startX: rx, startY: ry, endX: rx, endY: ry });
    } else {
      setIsDragging(true);
      dragStart.current = { x: cx - transform.x, y: cy - transform.y };
    }
    containerRef.current?.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!hasCoords) return;
    const { cx, cy, rx, ry } = getCanvasPoint(e);
    setMousePos({ x: rx, y: ry });

    if (isDragging) {
      setTransform((t) => ({
        ...t,
        x: cx - dragStart.current.x,
        y: cy - dragStart.current.y,
      }));
    } else if (isSelecting && selectionBox) {
      setSelectionBox((prev) => prev ? { ...prev, endX: rx, endY: ry } : null);
    } else {
      // Hover detection
      let foundHover: string | null = null;
      for (let i = realCoordinates.length - 1; i >= 0; i--) {
        const c = realCoordinates[i];
        const category = LAYER_MAPPING[c.type] || "annotations";
        if (!activeLayers[category as keyof typeof activeLayers]) continue;

        if (c.bbox && rx >= c.bbox[0] && rx <= c.bbox[2] && ry >= c.bbox[1] && ry <= c.bbox[3]) {
          foundHover = c.id || null;
          break;
        } else if (c.point) {
          const dx = rx - c.point[0];
          const dy = ry - c.point[1];
          if (dx * dx + dy * dy <= (6 / transform.scale) * (6 / transform.scale)) {
            foundHover = c.id || null;
            break;
          }
        }
      }
      setHoveredCoordId(foundHover);
    }
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (!hasCoords) return;
    setIsDragging(false);
    containerRef.current?.releasePointerCapture(e.pointerId);
    
    if (isSelecting && selectionBox) {
      setIsSelecting(false);
      const minX = Math.min(selectionBox.startX, selectionBox.endX);
      const maxX = Math.max(selectionBox.startX, selectionBox.endX);
      const minY = Math.min(selectionBox.startY, selectionBox.endY);
      const maxY = Math.max(selectionBox.startY, selectionBox.endY);
      
      const selected = realCoordinates.filter(c => {
        const category = LAYER_MAPPING[c.type] || "annotations";
        if (!activeLayers[category as keyof typeof activeLayers]) return false;
        if (c.bbox) {
          return c.bbox[0] <= maxX && c.bbox[2] >= minX && c.bbox[1] <= maxY && c.bbox[3] >= minY;
        } else if (c.point) {
          return c.point[0] >= minX && c.point[0] <= maxX && c.point[1] >= minY && c.point[1] <= maxY;
        }
        return false;
      });
      setSelectedCoordsWrapper(selected);
      setSelectionBox(null);
    } else if (!isDragging && hoveredCoordId && !e.shiftKey) {
      const clicked = realCoordinates.find(c => c.id === hoveredCoordId);
      if (clicked) {
        setSelectedCoordsWrapper([clicked]);
      }
    } else if (!isDragging && !hoveredCoordId && !e.shiftKey) {
      setSelectedCoordsWrapper([]);
    }
  };

  return (
    <div className="space-y-4">
      <label className="block text-sm">Placement representation <select data-testid="geometry-mode" value={footprintMode?'footprints':'origins'} onChange={e=>setGeometryMode(e.target.value)} className="bg-slate-900 p-2"><option value="origins">Reported origins</option><option value="footprints" disabled={!footprintById.size}>Verified LEF placement boxes + origins</option></select></label>
      <p data-testid="footprint-mode" className="text-xs">{footprintMode?'Source-backed LEF SIZE placement boxes in purple; blue markers retain DEF origins.':'Origin-only representation. Verified boxes are optional.'} Cyan flylines illustrate reported stage order; pin locations, routed wires and obstruction shapes are unavailable. Hit testing selects reported origins and marker boxes.</p>
      {/* Visual Canvas Engine */}
      <div className="w-full relative h-[500px] bg-[#030711] rounded-xl border border-slate-800 overflow-hidden select-none flex flex-col font-mono">
        
        {!hasCoords && (
          <div className="absolute inset-0 z-50 flex items-center justify-center bg-slate-950/90 backdrop-blur-sm">
            <div className="bg-slate-900 border border-slate-800 p-8 rounded-lg max-w-md text-center shadow-2xl">
              <Map className="w-12 h-12 text-slate-500 mx-auto mb-4" />
              <h3 className="text-slate-200 font-bold mb-4 text-lg uppercase tracking-wider">
                No physical layout information was found in the uploaded reports.
              </h3>
              <p className="text-slate-400 text-sm leading-relaxed whitespace-pre-wrap">
                The current reports contain timing information but no DEF, routing coordinates, placement coordinates, congestion map, or DRC geometry required for physical visualization.
              </p>
            </div>
          </div>
        )}

        {/* Toolbar & Layer Controls */}
        <div className="absolute top-6 left-3 sm:left-6 z-10 flex flex-col gap-2 max-h-[calc(100%-80px)] overflow-y-auto custom-scrollbar pr-2 pb-4 pointer-events-auto">
           <div className="bg-slate-900/90 p-3 rounded-lg border border-slate-700 backdrop-blur-md shadow-2xl space-y-3 w-40 sm:w-48">
            <div className="text-[10px] font-bold text-slate-400 uppercase tracking-widest border-b border-slate-800 pb-2">
              Visibility Layers
            </div>
            <div className="space-y-1">
              {Object.keys(availableLayers).map((key) => {
                const k = key as keyof typeof activeLayers;
                if (!availableLayers[k]) return null;
                return (
                  <button
                    key={k}
                    onClick={() => toggleLayer(k)}
                    className={cn(
                      "w-full text-left text-[11px] px-2 py-1.5 rounded flex items-center justify-between transition-colors",
                      activeLayers[k]
                        ? "bg-slate-800 text-slate-200"
                        : "text-slate-500 hover:bg-slate-800/50"
                    )}
                  >
                    <span className="capitalize">{k.replace(/([A-Z])/g, ' $1').trim()}</span>
                    <div className={cn("w-2 h-2 rounded-full", activeLayers[k] ? "bg-cyan-400" : "bg-slate-700")} />
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Top-Right Tools */}
        <div className="absolute top-6 right-3 sm:right-6 z-10 flex flex-col gap-3 pointer-events-auto">
          <div className="flex gap-1 bg-slate-900/90 p-1 rounded border border-slate-700 backdrop-blur-md shadow-lg">
            <button
              onClick={() => setTransform((t) => ({ ...t, scale: t.scale * 1.2 }))}
              className="p-1.5 text-slate-400 hover:text-cyan-400 hover:bg-slate-800 rounded transition-colors cursor-pointer"
              title="Zoom In"
            >
              <Plus className="w-4 h-4" />
            </button>
            <button
              onClick={() => setTransform((t) => ({ ...t, scale: t.scale / 1.2 }))}
              className="p-1.5 text-slate-400 hover:text-cyan-400 hover:bg-slate-800 rounded transition-colors cursor-pointer"
              title="Zoom Out"
            >
              <Minus className="w-4 h-4" />
            </button>
            <button
              onClick={fitToBounds}
              className="p-1.5 text-slate-400 hover:text-cyan-400 hover:bg-slate-800 rounded transition-colors cursor-pointer"
              title="Fit to Screen"
            >
              <Maximize className="w-4 h-4" />
            </button>
          </div>

          <div className="bg-slate-900/90 p-1 rounded border border-slate-700 backdrop-blur-md shadow-lg">
             <canvas ref={minimapCanvasRef} width={150} height={150} className="w-[112px] h-[112px] sm:w-[150px] sm:h-[150px] bg-slate-950 rounded cursor-crosshair opacity-80" />
          </div>
        </div>

        {/* Hover Tooltip Overlay */}
        {hoveredCoordId && !isDragging && (
           <div 
             className="absolute pointer-events-none z-20 bg-slate-900/95 border border-slate-700 p-2 rounded shadow-xl backdrop-blur-sm"
             style={{
               left: `min(calc(100% - 200px), ${mousePos.x * transform.scale + transform.x + 15}px)`,
               top: `min(calc(100% - 100px), ${mousePos.y * transform.scale + transform.y + 15}px)`,
             }}
           >
             {(() => {
               const c = realCoordinates.find(x => x.id === hoveredCoordId);
               if (!c) return null;
               return (
                 <div className="text-[10px] space-y-1">
                   <div className="font-bold text-cyan-400">{c.id}</div>
                   <div className="text-slate-400 uppercase">{c.type}</div>
                   {c.severity && (
                     <div className={cn("font-bold", c.severity === 'CRITICAL' ? 'text-red-400' : 'text-orange-400')}>
                       {c.severity}
                     </div>
                   )}
                 </div>
               );
             })()}
           </div>
        )}

        {/* Main Canvas Area */}
        <div className="flex-1 relative overflow-hidden" ref={containerRef}>
          <canvas
            ref={canvasRef}
            data-object-count={realCoordinates.length}
            data-render-mode={originCloud?'all-origins':'timing-related'}
            className={cn(
              "absolute inset-0 touch-none",
              isDragging ? "cursor-grabbing" : isSelecting ? "cursor-crosshair" : "cursor-default"
            )}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={handlePointerUp}
            onContextMenu={(e) => e.preventDefault()}
          />
        </div>

        {/* Status Bar */}
        <div className="min-h-7 bg-slate-900 border-t border-slate-800 flex flex-wrap items-center justify-between gap-1 px-4 text-[10px] text-slate-500 z-10 pointer-events-auto">
          <div className="flex flex-wrap items-center gap-4">
            <span className="flex items-center gap-1.5">
              <Crosshair className="w-3 h-3" />
              X: {Math.round(mousePos.x)} Y: {Math.round(mousePos.y)}
            </span>
            <span>Zoom: {Math.round(transform.scale * 100)}%</span>
            <span>{realCoordinates.length} Objects</span>
          </div>
          <div className="flex items-center gap-2">
            <span>Shift+Drag to multi-select</span>
          </div>
        </div>
      </div>

      {/* Panels: Search and Inspector */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl flex flex-col md:flex-row min-w-0">
        <div className="md:w-1/3 min-w-0 flex flex-col border-b md:border-b-0 md:border-r border-slate-800">
          <div className="p-3 border-b border-slate-800 bg-slate-900/90 sticky top-0 z-10">
            <div className="relative w-full">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                placeholder="Search physical coordinate..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                disabled={!hasCoords}
                className="w-full bg-slate-950 border border-slate-800 rounded px-8 py-1.5 text-xs text-slate-300 placeholder:text-slate-600 focus:outline-none focus:border-cyan-500/50 flex-1 disabled:opacity-50 disabled:cursor-not-allowed font-mono"
              />
            </div>
          </div>
          <div className="overflow-y-auto custom-scrollbar flex-1 bg-slate-950/20 max-h-[300px]">
            {originCloud&&<p className="p-2 text-xs">Showing {Math.min(filtered.length,100)} of {filtered.length} matching objects. Search covers all placement origins.</p>}
            {(originCloud?filtered.slice(0,100):filtered).map((c, cIdx) => {
              const isSel = selectedIds.has(c.id);
              const isRel = isHotspotRelatedToPath(c);
              return (
                <button
                  type="button"
                  key={`${c.id}-${cIdx}`}
                  onClick={() => setSelectedCoordsWrapper([c])}
                  className={cn(
                    "w-full text-left p-3 border-b border-slate-800/50 cursor-pointer hover:bg-slate-800 transition-colors border-l-2",
                    isSel
                      ? "bg-slate-800 border-l-cyan-400"
                      : isRel
                        ? "bg-slate-800/50 border-l-indigo-400"
                        : "border-l-transparent",
                  )}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800 text-slate-300 text-[9px] font-mono">
                      {LAYER_MAPPING[c.type] === "irDrop" ? (
                        <Thermometer className="w-2.5 h-2.5 text-orange-400" />
                      ) : LAYER_MAPPING[c.type] === "timing" ? (
                        <Zap className="w-2.5 h-2.5 text-yellow-400" />
                      ) : LAYER_MAPPING[c.type] === "congestion" ? (
                        <Layers className="w-2.5 h-2.5 text-purple-400" />
                      ) : LAYER_MAPPING[c.type] === "drc" ? (
                        <AlertTriangle className="w-2.5 h-2.5 text-red-400" />
                      ) : (
                        <Navigation className="w-2.5 h-2.5 text-cyan-400" />
                      )}
                      {c.type}
                    </span>
                    <span
                      className={cn(
                        "text-[9px] font-bold px-1.5 py-0.5 rounded uppercase tracking-wider",
                        !c.severity
                          ? "bg-slate-800 text-slate-400 border border-slate-700"
                          : c.severity === "CRITICAL"
                          ? "bg-red-500/10 text-red-500 border border-red-500/20"
                          : c.severity === "HIGH"
                            ? "bg-orange-500/10 text-orange-500 border border-orange-500/20"
                            : "bg-amber-500/10 text-amber-500 border border-amber-500/20",
                      )}
                    >
                      {c.severity || "UNASSESSED"}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400 line-clamp-2 mt-1.5 font-mono">
                    {c.description || c.id}
                  </div>
                </button>
              );
            })}
            {(!hasCoords || filtered.length === 0) && (
              <div className="p-4 text-center text-slate-500 text-[10px] italic">
                {hasCoords ? "No matching constraints found." : "No physical coordinate data available."}
              </div>
            )}
          </div>
        </div>
        <div className="md:w-2/3 min-w-0 max-h-[400px] flex flex-col relative overflow-hidden bg-slate-950 p-4 [overflow-wrap:anywhere]">
          {selectedCoords.length > 0 ? (
            <div className="flex flex-col min-h-0 overflow-y-auto custom-scrollbar pr-2 pb-4">
              <div className="flex items-center justify-between border-b border-slate-800 pb-2 mb-3 sticky top-0 bg-slate-950 z-10">
                <div className="flex items-center gap-2">
                  <Component className="w-3.5 h-3.5 text-cyan-500" />
                  <h3 className="text-slate-200 font-bold tracking-wider uppercase text-[10px]">
                    Object Inspector {selectedCoords.length > 1 ? `(${selectedCoords.length} selected)` : ""}
                  </h3>
                </div>
                {selectedPathId && (
                  <span className="px-1.5 py-0.5 bg-indigo-500/10 border border-indigo-500/30 text-indigo-400 text-[9px] uppercase tracking-wider rounded font-mono truncate max-w-[200px]">
                    Sync: {selectedPathId}
                  </span>
                )}
              </div>
              
              {selectedCoords.slice(0, 10).map((sc, scIdx) => (
                <div
                  key={`${sc.id}-${scIdx}`}
                  data-testid="physical-object-card" data-object-id={sc.id}
                  className="space-y-3 text-sm font-mono text-slate-300 mb-6 pb-4 border-b border-slate-800/50 last:border-0"
                >
                  <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                    <div className="bg-slate-900 border border-slate-800 rounded p-2.5 shadow-sm">
                      <div className="text-[9px] text-slate-500 uppercase tracking-widest mb-1 block">
                        Identifier & Context
                      </div>
                      <div className="font-bold text-cyan-400 text-xs mb-1">{sc.id}</div>
                      <div className="text-slate-300 text-[11px] leading-relaxed">
                        {sc.rootCause || sc.description || "Unspecified cause."}
                      </div>
                    </div>
                    <div className="bg-slate-900 border border-slate-800 rounded p-2.5 shadow-sm">
                      <div className="text-[9px] text-slate-500 uppercase tracking-widest mb-1 block">
                        Geometry DB Attributes
                      </div>
                      <div className="space-y-1 mt-1.5">
                        <div className="flex flex-wrap gap-1 justify-between items-center bg-slate-950/80 p-1 rounded">
                          <span className="text-[9px] text-slate-500 uppercase">
                            Coordinates:
                          </span>
                          <span className="text-cyan-400 text-[9px]">
                            {sc.point
                              ? `[${sc.point.join(", ")}]`
                              : sc.bbox
                                ? `[${sc.bbox.join(", ")}]`
                                : "N/A"}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1 justify-between items-center bg-slate-950/80 p-1 rounded">
                          <span className="text-[9px] text-slate-500 uppercase">
                            Source:
                          </span>
                          <span className="text-emerald-400 text-[9px]">
                            {sc.source || "UNKNOWN"}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1 justify-between items-center bg-slate-950/80 p-1 rounded">
                          <span className="text-[9px] text-slate-500 uppercase">
                            Localization:
                          </span>
                          <span
                            className="text-slate-300 text-[9px] max-w-full"
                            title={sc.relatedNodes?.[0] || sc.id || "None"}
                          >
                            {sc.relatedNodes?.[0] || sc.id || "None"}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1 justify-between items-center bg-slate-950/80 p-1 rounded">
                          <span className="text-[9px] text-slate-500 uppercase">
                            Layer (Z):
                          </span>
                          <span className="text-indigo-400 text-[9px]">
                            {sc.layer || "Unavailable"}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                  {mastersByInstance.has(sc.id!)&&<section data-testid="cell-master-inspector" className="space-y-1 rounded border border-cyan-500/20 p-2 text-xs [overflow-wrap:anywhere]">
                    <p>Exact instance: {mastersByInstance.get(sc.id!)!.instanceName}</p><p>Exact DEF cell master: {mastersByInstance.get(sc.id!)!.masterName}</p>
                    <p>Reported orientation: {mastersByInstance.get(sc.id!)!.orientationToken} ({mastersByInstance.get(sc.id!)!.orientationState}); placement status: {mastersByInstance.get(sc.id!)!.placementStatus}.</p>
                    <p>Family token: {mastersByInstance.get(sc.id!)!.naming.family??'Unknown'}; naming-variant token: {mastersByInstance.get(sc.id!)!.naming.variant??'Unknown'} ({mastersByInstance.get(sc.id!)!.naming.state}).</p>
                    <p>DEF source line {mastersByInstance.get(sc.id!)!.sourceLine}; original DBU {mastersByInstance.get(sc.id!)!.locationDbu.join(', ')}. Electrical drive and characterized delay: unavailable.</p>
                    {footprintById.has(sc.id!)?<p data-testid="footprint-inspector">Verified placement bbox (µm): {footprintById.get(sc.id!)!.bboxMicrons.join(', ')}; LEF macro line {footprintById.get(sc.id!)!.lefLine}, SIZE line {footprintById.get(sc.id!)!.lefSizeLine}. Placement box excludes pin and obstruction geometry.</p>:<p>Physical cell dimensions unsupported or unavailable.</p>}
                  </section>}
                  {sc.recommendedEco && (
                    <div className="bg-slate-900 border border-slate-800 rounded p-2.5 shadow-sm">
                      <div className="text-[9px] text-slate-500 uppercase tracking-widest mb-1 block">
                        Recommended ECO Action
                      </div>
                      <div className="text-orange-400 text-[11px] flex gap-1.5">
                        <Zap className="w-3.5 h-3.5 shrink-0" />
                        <span>{sc.recommendedEco}</span>
                      </div>
                    </div>
                  )}
                  {!readOnly && <div className="flex justify-end pt-1">
                    <button
                      onClick={() =>
                        onAction(
                          `Analyze geometry at ${sc.id} and produce layout eco constraint.`
                        )
                      }
                      className="px-3 py-1.5 bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-400 border border-cyan-500/30 rounded text-[10px] font-bold transition-colors uppercase tracking-wider cursor-pointer"
                    >
                      Generate Fix Script
                    </button>
                  </div>}
                </div>
              ))}
              {selectedCoords.length > 10 && (
                <div className="text-center text-slate-500 text-[10px] italic pt-2">
                  And {selectedCoords.length - 10} more objects selected...
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center h-full text-slate-500 text-sm font-mono italic opacity-50 gap-3 min-h-[150px]">
              <Map className="w-8 h-8 stroke-1" />
              <span className="text-[11px]">Select a hotspot or layout region to inspect.</span>
            </div>
          )}
        </div>
      </div>

      {/* TCL Execution Console Integration */}
      {!readOnly && <TclExecutionConsole scriptSource={tclOutput || ""} />}
    </div>
  );
}

