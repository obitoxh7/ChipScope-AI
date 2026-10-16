import React, { useState, useMemo, useEffect, useRef } from 'react';
import { cn } from '../lib/utils';
import { TimingPath } from '../types';
import { Search, Filter, AlertCircle, ArrowDown, ArrowUp, Zap, Target, BrainCircuit, CheckCircle2, ChevronRight, ChevronDown } from 'lucide-react';

interface TimingPathExplorerProps {
  paths: TimingPath[];
  selectedPathId: string | null;
  onSelectPath: (pathId: string) => void;
  onDiagnosePath?: (path: TimingPath) => void;
  filter: string;
}

type SortField = 'slack' | 'arrival' | 'depth' | 'cellCount' | 'fanout' | 'transition';
type SortOrder = 'asc' | 'desc';

export const TimingPathExplorer: React.FC<TimingPathExplorerProps> = ({
  paths,
  selectedPathId,
  onSelectPath,
  onDiagnosePath,
  filter: globalFilter
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [sortField, setSortField] = useState<SortField>('slack');
  const [sortOrder, setSortOrder] = useState<SortOrder>('asc');
  
  const selectedRowRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (selectedPathId && selectedRowRef.current) {
       selectedRowRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [selectedPathId]);

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortOrder('asc');
    }
  };

  const filteredAndSortedPaths = useMemo(() => {
    let result = paths;

    // Apply global filter
    if (globalFilter) {
      const lowerFilter = globalFilter.toLowerCase();
      result = result.filter(p => 
        (p.endpoint && p.endpoint.toLowerCase().includes(lowerFilter)) ||
        (p.startpoint && p.startpoint.toLowerCase().includes(lowerFilter)) ||
        (p.clusterId && p.clusterId.toLowerCase().includes(lowerFilter)) ||
        (p.group && p.group.toLowerCase().includes(lowerFilter))
      );
    }

    // Apply search query
    if (searchQuery) {
      const lowerQuery = searchQuery.toLowerCase();
      result = result.filter(p => {
        const matchesBase = 
          (p.endpoint && p.endpoint.toLowerCase().includes(lowerQuery)) ||
          (p.startpoint && p.startpoint.toLowerCase().includes(lowerQuery)) ||
          (p.group && p.group.toLowerCase().includes(lowerQuery)) ||
          (p.clockDomain && p.clockDomain.toLowerCase().includes(lowerQuery));
          
        const matchesElements = p.pathElements?.some(el => 
          (el.pin && el.pin.toLowerCase().includes(lowerQuery)) ||
          (el.type && el.type.toLowerCase().includes(lowerQuery))
        );
        
        return matchesBase || matchesElements;
      });
    }

    // Apply sorting
    result = [...result].sort((a, b) => {
      let valA: any = 0;
      let valB: any = 0;

      switch (sortField) {
        case 'slack':
          valA = typeof a.slack === 'string' ? parseFloat(a.slack) : a.slack;
          valB = typeof b.slack === 'string' ? parseFloat(b.slack) : b.slack;
          break;
        case 'arrival':
          valA = a.arrivalTime !== undefined && a.arrivalTime !== 'Unavailable' ? parseFloat(String(a.arrivalTime)) : 0;
          valB = b.arrivalTime !== undefined && b.arrivalTime !== 'Unavailable' ? parseFloat(String(b.arrivalTime)) : 0;
          break;
        case 'depth':
          valA = typeof a.depth === 'string' ? parseFloat(a.depth) : a.depth;
          valB = typeof b.depth === 'string' ? parseFloat(b.depth) : b.depth;
          break;
        case 'cellCount':
          valA = a.pathElements ? a.pathElements.filter(e => e.type && e.type.length > 0).length : 0;
          valB = b.pathElements ? b.pathElements.filter(e => e.type && e.type.length > 0).length : 0;
          break;
        case 'fanout':
          valA = a.fanout ?? 0;
          valB = b.fanout ?? 0;
          break;
        case 'transition':
          valA = a.transition ?? 0;
          valB = b.transition ?? 0;
          break;
      }

      if (valA === valB) return 0;
      if (valA === undefined || isNaN(valA)) return 1;
      if (valB === undefined || isNaN(valB)) return -1;
      
      return sortOrder === 'asc' ? valA - valB : valB - valA;
    });

    return result;
  }, [paths, searchQuery, sortField, sortOrder, globalFilter]);

  const getSeverityStyles = (path: TimingPath) => {
    const slack = typeof path.slack === 'string' ? parseFloat(path.slack) : path.slack;
    if (!Number.isFinite(slack)) return 'text-slate-400 bg-slate-500/10 border-slate-500/20';
    if (path.criticality === 'CRITICAL' || slack <= -0.1) return 'text-red-400 bg-red-500/10 border-red-500/20';
    if (path.criticality === 'HIGH' || (slack <= -0.05 && slack > -0.1)) return 'text-orange-400 bg-orange-500/10 border-orange-500/20';
    if (path.criticality === 'MEDIUM' || (slack < 0 && slack > -0.05)) return 'text-yellow-400 bg-yellow-500/10 border-yellow-500/20';
    return 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20';
  };

  const getSeverityLabel = (path: TimingPath) => {
    const slack = typeof path.slack === 'string' ? parseFloat(path.slack) : path.slack;
    if (!Number.isFinite(slack)) return 'UNKNOWN';
    if (path.criticality === 'CRITICAL' || slack <= -0.1) return 'CRITICAL';
    if (path.criticality === 'HIGH' || (slack <= -0.05 && slack > -0.1)) return 'HIGH';
    if (path.criticality === 'MEDIUM' || (slack < 0 && slack > -0.05)) return 'MEDIUM';
    return 'MET';
  };

  const formatVal = (val: any) => {
    if (val === undefined || val === null || val === 'Unavailable' || val === '') return 'Not Present In Report';
    return val;
  };

  const SortHeader = ({ field, label }: { field: SortField, label: string }) => (
    <button
      onClick={() => handleSort(field)}
      className="flex items-center gap-1 hover:text-cyan-400 transition-colors uppercase tracking-widest text-[9px]"
    >
      {label}
      {sortField === field && (
        sortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-cyan-500" /> : <ArrowDown className="w-3 h-3 text-cyan-500" />
      )}
    </button>
  );

  return (
    <div className="flex flex-col h-full bg-slate-950 text-slate-300 font-sans border border-slate-800 rounded-lg overflow-hidden">
      {/* Header and Controls */}
      <div className="p-3 border-b border-slate-800 bg-slate-900/50 flex items-center justify-between">
        <div className="flex items-center gap-3 w-full">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
            <input
              type="text"
              placeholder="Search startpoint, endpoint, group, cells..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-slate-950/50 border border-slate-800 rounded-lg pl-9 pr-4 py-1.5 text-xs text-slate-300 focus:outline-none focus:border-cyan-500/50 transition-colors"
            />
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-auto custom-scrollbar">
        <div className="min-w-[800px]">
          {/* Main Sorting Headers */}
          <div className="sticky top-0 bg-slate-900/90 backdrop-blur z-10 grid grid-cols-12 gap-2 px-4 py-2 border-b border-slate-800 font-bold text-slate-500">
            <div className="col-span-5"><SortHeader field="slack" label="Path / Endpoint" /></div>
            <div className="col-span-2"><SortHeader field="slack" label="Slack" /></div>
            <div className="col-span-2"><SortHeader field="arrival" label="Arrival" /></div>
            <div className="col-span-3 text-right">Severity</div>
          </div>

          <div className="flex flex-col">
            {filteredAndSortedPaths.length === 0 ? (
              <div className="p-8 text-center text-slate-500 text-sm">
                No timing paths match the current criteria.
              </div>
            ) : (
              filteredAndSortedPaths.map((path, idx) => {
                const isSelected = selectedPathId === (path.id || `path_${idx}`);
                const slackFloat = typeof path.slack === 'string' ? parseFloat(path.slack) : path.slack;
                
                return (
                  <div key={`${path.id}-${idx}`} className="border-b border-slate-800/50 last:border-0">
                    <button
                      ref={isSelected ? selectedRowRef : null}
                      onClick={() => onSelectPath(path.id || `path_${idx}`)}
                      className={cn(
                        "grid grid-cols-12 gap-2 px-4 py-2 w-full text-left items-center hover:bg-slate-800/30 transition-colors",
                        isSelected && "bg-slate-800/50 border-l-2 border-l-cyan-500"
                      )}
                    >
                      <div className="col-span-5 flex items-center gap-2 overflow-hidden">
                        {isSelected ? <ChevronDown className="w-4 h-4 text-cyan-500 shrink-0" /> : <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />}
                        <div className="truncate font-mono text-xs font-semibold text-slate-200">
                          {path.id || `Path ${idx + 1}`}
                          <span className="text-slate-500 text-[10px] ml-2 block truncate font-normal">
                            EP: {formatVal(path.endpoint)}
                          </span>
                        </div>
                      </div>

                      <div className="col-span-2 font-mono text-xs">
                        <span className={cn(
                          "px-2 py-0.5 rounded font-bold",
                          slackFloat < 0 ? "bg-red-500/10 text-red-400" : "bg-emerald-500/10 text-emerald-400"
                        )}>
                          {slackFloat.toFixed(3)}
                        </span>
                      </div>

                      <div className="col-span-2 font-mono text-xs text-slate-400">
                        {path.arrivalTime !== undefined && path.arrivalTime !== 'Unavailable' ? Number(path.arrivalTime).toFixed(3) : 'N/A'}
                      </div>

                      <div className="col-span-3 text-right">
                        <span className={cn(
                          "text-[9px] font-black uppercase tracking-widest px-2 py-1 rounded border",
                          getSeverityStyles(path)
                        )}>
                          {getSeverityLabel(path)}
                        </span>
                      </div>
                    </button>

                    {isSelected && (
                      <div className="px-4 pb-4 pt-2 bg-slate-900/30">
                        {/* Expanded Path Details */}
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4 p-4 border border-slate-800 rounded-lg bg-slate-950/50 text-[10px] font-mono">
                          <div className="flex flex-col gap-1">
                            <span className="text-slate-500 uppercase tracking-widest">Startpoint</span>
                            <span className="text-slate-300 break-all">{formatVal(path.startpoint)}</span>
                          </div>
                          <div className="flex flex-col gap-1">
                            <span className="text-slate-500 uppercase tracking-widest">Endpoint</span>
                            <span className="text-slate-300 break-all">{formatVal(path.endpoint)}</span>
                          </div>
                          <div className="flex flex-col gap-1">
                            <span className="text-slate-500 uppercase tracking-widest">Path Group</span>
                            <span className="text-indigo-400">{formatVal(path.group)}</span>
                          </div>
                          <div className="flex flex-col gap-1">
                            <span className="text-slate-500 uppercase tracking-widest">Path Type</span>
                            <span className="text-slate-300">{formatVal(path.pathType)}</span>
                          </div>
                          <div className="flex flex-col gap-1">
                            <span className="text-slate-500 uppercase tracking-widest">Slack</span>
                            <span className="text-slate-300">{slackFloat.toFixed(3)}</span>
                          </div>
                          <div className="flex flex-col gap-1">
                            <span className="text-slate-500 uppercase tracking-widest">Arrival Time</span>
                            <span className="text-slate-300">{formatVal(path.arrivalTime)}</span>
                          </div>
                          <div className="flex flex-col gap-1">
                            <span className="text-slate-500 uppercase tracking-widest">Required Time</span>
                            <span className="text-slate-300">{formatVal(path.requiredTime)}</span>
                          </div>
                          <div className="flex flex-col gap-1">
                            <span className="text-slate-500 uppercase tracking-widest">Logic Depth</span>
                            <span className="text-slate-300">{formatVal(path.depth)}</span>
                          </div>
                          <div className="flex flex-col gap-1">
                            <span className="text-slate-500 uppercase tracking-widest">Cell Count</span>
                            <span className="text-slate-300">
                              {path.pathElements ? path.pathElements.filter(e => e.type).length : 'Not Present In Report'}
                            </span>
                          </div>
                          <div className="flex flex-col gap-1">
                            <span className="text-slate-500 uppercase tracking-widest">Clock Domain</span>
                            <span className="text-slate-300">{formatVal(path.clockDomain)}</span>
                          </div>
                          <div className="flex flex-col gap-1">
                            <span className="text-slate-500 uppercase tracking-widest">Launch Clock</span>
                            <span className="text-slate-300">{formatVal(path.launchClock)}</span>
                          </div>
                          <div className="flex flex-col gap-1">
                            <span className="text-slate-500 uppercase tracking-widest">Capture Clock</span>
                            <span className="text-slate-300">{formatVal(path.captureClock)}</span>
                          </div>
                          <div className="flex flex-col gap-1">
                            <span className="text-slate-500 uppercase tracking-widest">Fanout</span>
                            <span className="text-slate-300">{formatVal(path.fanout)}</span>
                          </div>
                          <div className="flex flex-col gap-1">
                            <span className="text-slate-500 uppercase tracking-widest">Transition</span>
                            <span className="text-slate-300">{formatVal(path.transition)}</span>
                          </div>
                          <div className="flex flex-col gap-1">
                            <span className="text-slate-500 uppercase tracking-widest">Capacitance</span>
                            <span className="text-slate-300">{formatVal(path.capacitance)}</span>
                          </div>
                        </div>

                        {/* Node-by-Node Rendering */}
                        {path.pathElements && path.pathElements.length > 0 && (
                          <div className="border border-slate-800 rounded-lg overflow-hidden bg-slate-950/80">
                            <div className="px-3 py-2 bg-slate-900 border-b border-slate-800 text-[10px] font-bold text-slate-400 uppercase tracking-widest">
                              Path Elements
                            </div>
                            <div className="overflow-x-auto">
                              <table className="w-full text-left text-[10px] font-mono">
                                <thead className="text-slate-500 bg-slate-900/50">
                                  <tr>
                                    <th className="px-3 py-2 font-semibold">Instance Name</th>
                                    <th className="px-3 py-2 font-semibold">Cell Type</th>
                                    <th className="px-3 py-2 font-semibold">Incr Delay</th>
                                    <th className="px-3 py-2 font-semibold">Arrival Time</th>
                                    <th className="px-3 py-2 font-semibold">Transition</th>
                                    <th className="px-3 py-2 font-semibold">Load</th>
                                    <th className="px-3 py-2 font-semibold">Coordinates</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {path.pathElements.map((el, elIdx) => (
                                    <tr key={elIdx} className="border-b border-slate-800/30 hover:bg-slate-800/50 transition-colors">
                                      <td className="px-3 py-2 text-cyan-300/90 whitespace-nowrap">{el.pin}</td>
                                      <td className="px-3 py-2 text-slate-400 whitespace-nowrap">{el.type || 'N/A'}</td>
                                      <td className="px-3 py-2 text-slate-300 whitespace-nowrap">{el.incr !== undefined ? el.incr.toFixed(4) : 'N/A'}</td>
                                      <td className="px-3 py-2 text-slate-300 whitespace-nowrap">{el.path !== undefined ? el.path.toFixed(4) : 'N/A'}</td>
                                      <td className="px-3 py-2 text-slate-400 whitespace-nowrap">{el.transition !== undefined ? el.transition.toFixed(4) : 'N/A'}</td>
                                      <td className="px-3 py-2 text-slate-400 whitespace-nowrap">{el.capacitance !== undefined ? el.capacitance.toFixed(4) : 'N/A'}</td>
                                      <td className="px-3 py-2 text-slate-500 whitespace-nowrap">
                                        {el.coords ? `${el.coords.x.toFixed(2)}, ${el.coords.y.toFixed(2)}` : 'N/A'}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        )}

                        {onDiagnosePath && (
                          <div className="mt-4 flex justify-end">
                            <button
                              onClick={() => onDiagnosePath(path)}
                              className="flex items-center gap-2 px-4 py-2 bg-indigo-500/10 hover:bg-indigo-500/20 border border-indigo-500/30 text-indigo-300 rounded-lg text-[10px] uppercase font-bold tracking-widest transition-colors"
                            >
                              <BrainCircuit className="w-3 h-3" />
                              Diagnose Root Cause
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
