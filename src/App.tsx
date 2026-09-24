/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import { 
  Activity, 
  Box, 
  Mic, 
  Play, 
  Settings, 
  Terminal, 
  Plus,
  Layers,
  Search,
  AlertCircle,
  CheckCircle2,
  Clock,
  Cpu,
  RefreshCw,
  GripVertical,
  Eye,
  X,
  ExternalLink,
  FileJson
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { 
  collection, 
  query, 
  onSnapshot, 
  addDoc, 
  serverTimestamp, 
  orderBy, 
  limit,
  where,
  setDoc,
  doc,
  writeBatch
} from 'firebase/firestore';
import { db, auth, OperationType, handleFirestoreError } from './firebase';
import { onAuthStateChanged, signInWithPopup, GoogleAuthProvider, User } from 'firebase/auth';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// --- Types ---
interface Project {
  id: string;
  name: string;
  status: 'idle' | 'processing' | 'completed' | 'error';
  pipelineStage?: 'asset-generation' | 'rendering' | 'final-mix';
  ownerId: string;
}

interface Asset {
  id: string;
  projectId: string;
  type: 'frame' | 'animation' | 'background';
  status: 'queued' | 'generating' | 'ready' | 'failed';
  url?: string;
  order?: number;
}

interface SortableItemProps {
  asset: Asset;
  onPreview: (asset: Asset) => void;
}

function SortableAssetItem({ asset, onPreview }: SortableItemProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: asset.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 50 : 'auto',
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        "p-3 bg-neutral-950 border border-neutral-800 rounded-xl flex items-center gap-3 group hover:border-neutral-700 transition-colors relative",
        isDragging && "opacity-50 border-cyan-500/50 shadow-lg shadow-cyan-500/10"
      )}
    >
      <div 
        {...attributes} 
        {...listeners}
        className="cursor-grab active:cursor-grabbing p-1 -ml-1 text-neutral-600 hover:text-neutral-400"
      >
        <GripVertical className="w-4 h-4" />
      </div>
      
      <div className={cn(
        "w-10 h-10 rounded-lg flex items-center justify-center shrink-0",
        asset.status === 'ready' ? "bg-green-500/10" : "bg-neutral-800"
      )}>
        {asset.type === 'frame' ? <Layers className="w-5 h-5 text-neutral-400" /> : <Mic className="w-5 h-5 text-neutral-400" />}
      </div>
      
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium truncate">{asset.id}</p>
        <div className="flex items-center gap-2">
          <span className="text-[10px] text-neutral-500 uppercase">{asset.type}</span>
          <span className="w-1 h-1 rounded-full bg-neutral-700" />
          <span className={cn(
            "text-[10px] font-bold uppercase",
            asset.status === 'ready' ? "text-green-500" : "text-yellow-500"
          )}>
            {asset.status}
          </span>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <button 
          onClick={() => onPreview(asset)}
          className="p-1.5 bg-neutral-900 hover:bg-neutral-800 rounded-lg text-neutral-500 hover:text-cyan-400 transition-colors opacity-0 group-hover:opacity-100"
        >
          <Eye className="w-3.5 h-3.5" />
        </button>
        {asset.status === 'ready' && <CheckCircle2 className="w-4 h-4 text-green-500" />}
      </div>
    </div>
  );
}

interface PipelineLog {
  id: string;
  level: 'info' | 'warn' | 'error' | 'debug';
  message: string;
  source: string;
  timestamp: any;
}

interface BankAsset {
  id: string;
  fileName: string;
  filePath: string;
  fileSize: number;
  mimeType: string;
  scrapedAt: any;
  ownerId: string;
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'orchestrator' | 'bank'>('orchestrator');
  const [assets, setAssets] = useState<Asset[]>([]);
  const [bankAssets, setBankAssets] = useState<BankAsset[]>([]);
  const [logs, setLogs] = useState<PipelineLog[]>([]);
  const [isArchitecting, setIsArchitecting] = useState(false);
  const [architectPrompt, setArchitectPrompt] = useState('');
  const [manifest, setManifest] = useState<any>(null);
  const [assetSearchTerm, setAssetSearchTerm] = useState('');
  const [bankSearchTerm, setBankSearchTerm] = useState('');
  const [previewAsset, setPreviewAsset] = useState<Asset | null>(null);

  const filteredAssets = assets.filter(asset => 
    asset.id.toLowerCase().includes(assetSearchTerm.toLowerCase()) ||
    asset.type.toLowerCase().includes(assetSearchTerm.toLowerCase())
  );

  useEffect(() => {
    return onAuthStateChanged(auth, (u) => setUser(u));
  }, []);

  useEffect(() => {
    if (!user) return;

    const q = query(collection(db, 'projects'), where('ownerId', '==', user.uid));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      setProjects(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Project)));
    }, (err) => handleFirestoreError(err, OperationType.LIST, 'projects'));

    return unsubscribe;
  }, [user]);

  useEffect(() => {
    if (!selectedProjectId) return;

    // Sort by order first, then by createdAt desc for items without an order
    const q = query(
      collection(db, `projects/${selectedProjectId}/assets`), 
      orderBy('order', 'asc'),
      orderBy('createdAt', 'desc')
    );
    const unsubscribe = onSnapshot(q, (snapshot) => {
      setAssets(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Asset)));
    }, (err) => handleFirestoreError(err, OperationType.LIST, `projects/${selectedProjectId}/assets`));

    return unsubscribe;
  }, [selectedProjectId]);

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event;

    if (over && active.id !== over.id) {
      const oldIndex = filteredAssets.findIndex((item) => item.id === active.id);
      const newIndex = filteredAssets.findIndex((item) => item.id === over.id);

      const newOrder = arrayMove(filteredAssets, oldIndex, newIndex);
      
      // Update local state immediately for snappy UI
      setAssets(prev => {
        const otherAssets = prev.filter(a => !filteredAssets.find(fa => fa.id === a.id));
        return [...newOrder, ...otherAssets];
      });

      // Update Firestore
      if (!selectedProjectId) return;
      
      try {
        const batch = writeBatch(db);
        newOrder.forEach((asset, index) => {
          const assetRef = doc(db, `projects/${selectedProjectId}/assets`, asset.id);
          batch.update(assetRef, { order: index });
        });
        await batch.commit();
        
        await addDoc(collection(db, 'logs'), {
          level: 'debug',
          message: `Reordered asset queue in project: ${selectedProjectId}`,
          source: 'Asset Pipeline',
          projectId: selectedProjectId,
          timestamp: serverTimestamp()
        });
      } catch (err) {
        console.error('Failed to update asset order:', err);
        handleFirestoreError(err, OperationType.WRITE, `projects/${selectedProjectId}/assets`);
      }
    }
  };

  useEffect(() => {
    if (!user) return;

    const q = query(collection(db, 'logs'), orderBy('timestamp', 'desc'), limit(50));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      setLogs(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as PipelineLog)));
    }, (err) => {
      // Only handle error if user is still logged in to avoid race conditions during logout
      if (auth.currentUser) {
        handleFirestoreError(err, OperationType.LIST, 'logs');
      }
    });

    return unsubscribe;
  }, [user]);

  useEffect(() => {
    if (!user || activeTab !== 'bank') return;

    const q = query(collection(db, 'bank_assets'), where('ownerId', '==', user.uid), orderBy('scrapedAt', 'desc'));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      setBankAssets(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as BankAsset)));
    }, (err) => handleFirestoreError(err, OperationType.LIST, 'bank_assets'));

    return unsubscribe;
  }, [user, activeTab]);

  const handleLogin = () => {
    const provider = new GoogleAuthProvider();
    signInWithPopup(auth, provider);
  };

  const createProject = async () => {
    if (!user) return;
    const name = prompt('Project Name (e.g. Super Puff)');
    if (!name) return;

    const id = name.toLowerCase().replace(/\s+/g, '-');
    try {
      await setDoc(doc(db, 'projects', id), {
        id,
        name,
        status: 'idle',
        ownerId: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      setSelectedProjectId(id);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'projects');
    }
  };

  const runArchitect = async () => {
    if (!selectedProjectId) return;
    setIsArchitecting(true);
    try {
      // Auto-set stage to asset generation if not set
      const currentProject = projects.find(p => p.id === selectedProjectId);
      if (currentProject && !currentProject.pipelineStage) {
        await setDoc(doc(db, 'projects', selectedProjectId), { 
          pipelineStage: 'asset-generation' 
        }, { merge: true });
      }

      const res = await fetch('/api/gemini/orchestrate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: architectPrompt,
          context: { project: projects.find(p => p.id === selectedProjectId) }
        })
      });
      const data = await res.json();
      setManifest(JSON.parse(data.result));
      
      // Log the orchestration
      await addDoc(collection(db, 'logs'), {
        level: 'info',
        message: `Architected new sequence: ${architectPrompt.substring(0, 50)}...`,
        source: 'Gemini Orchestrator',
        projectId: selectedProjectId,
        timestamp: serverTimestamp()
      });
    } catch (err) {
      console.error(err);
    } finally {
      setIsArchitecting(false);
    }
  };

  if (!user) {
    return (
      <div className="min-h-screen bg-neutral-950 flex flex-col items-center justify-center p-6 text-white text-center">
        <motion.div 
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          className="max-w-md space-y-8"
        >
          <div className="relative inline-block">
            <div className="absolute -inset-1 bg-gradient-to-r from-cyan-500 to-blue-600 rounded-full blur opacity-50 animate-pulse"></div>
            <div className="relative bg-neutral-900 rounded-full p-6">
              <Activity className="w-16 h-16 text-cyan-400" />
            </div>
          </div>
          <div className="space-y-4">
            <h1 className="text-4xl font-bold tracking-tight">FluidmotionTV</h1>
            <p className="text-neutral-400 text-lg">The fluid motion of the future. Multi-modal pipeline control center.</p>
          </div>
          <button 
            onClick={handleLogin}
            className="w-full bg-white text-black font-semibold py-4 rounded-2xl hover:bg-neutral-200 transition-colors flex items-center justify-center gap-3 text-lg"
          >
            Connect Motherboard
          </button>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 flex overflow-hidden">
      {/* Sidebar */}
      <aside className="w-72 bg-neutral-900/50 border-r border-neutral-800 flex flex-col">
        <div className="p-6 border-b border-neutral-800 flex items-center gap-3">
          <Activity className="text-cyan-400 w-6 h-6" />
          <span className="font-bold text-lg tracking-tight">FluidmotionTV</span>
        </div>
        
        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          <div className="px-2 mb-4">
            <h2 className="text-xs font-semibold text-neutral-500 uppercase tracking-wider">System</h2>
          </div>

          <button
            onClick={() => { setActiveTab('orchestrator'); setSelectedProjectId(projects[0]?.id || null); }}
            className={cn(
              "w-full text-left px-3 py-2.5 rounded-xl transition-all flex items-center gap-3 group",
              activeTab === 'orchestrator' 
                ? "bg-cyan-500/10 text-cyan-400 border border-cyan-500/20" 
                : "hover:bg-neutral-800 text-neutral-400"
            )}
          >
            <Cpu className={cn("w-4 h-4", activeTab === 'orchestrator' ? "text-cyan-400" : "group-hover:text-neutral-200")} />
            <span className="font-medium">Orchestrator</span>
          </button>

          <button
            onClick={() => setActiveTab('bank')}
            className={cn(
              "w-full text-left px-3 py-2.5 rounded-xl transition-all flex items-center gap-3 group",
              activeTab === 'bank' 
                ? "bg-cyan-500/10 text-cyan-400 border border-cyan-500/20" 
                : "hover:bg-neutral-800 text-neutral-400"
            )}
          >
            <Layers className={cn("w-4 h-4", activeTab === 'bank' ? "text-cyan-400" : "group-hover:text-neutral-200")} />
            <span className="font-medium">Sovereign Bank</span>
          </button>

          <div className="pt-6 flex items-center justify-between px-2 mb-4">
            <h2 className="text-xs font-semibold text-neutral-500 uppercase tracking-wider">Projects</h2>
            <button onClick={createProject} className="p-1 hover:bg-neutral-800 rounded text-neutral-400">
              <Plus className="w-4 h-4" />
            </button>
          </div>
          
          {projects.map(project => (
            <button
              key={project.id}
              onClick={() => { setSelectedProjectId(project.id); setActiveTab('orchestrator'); }}
              className={cn(
                "w-full text-left px-3 py-2.5 rounded-xl transition-all flex items-center gap-3 group",
                selectedProjectId === project.id && activeTab === 'orchestrator'
                  ? "bg-cyan-500/10 text-cyan-400 border border-cyan-500/20" 
                  : "hover:bg-neutral-800 text-neutral-400"
              )}
            >
              <Box className={cn("w-4 h-4", selectedProjectId === project.id && activeTab === 'orchestrator' ? "text-cyan-400" : "group-hover:text-neutral-200")} />
              <span className="font-medium truncate">{project.name}</span>
            </button>
          ))}
        </div>

        <div className="p-4 border-t border-neutral-800 space-y-4">
          <div className="flex items-center gap-3 px-2">
            <div className="w-8 h-8 rounded-full bg-neutral-800 flex items-center justify-center border border-neutral-700 overflow-hidden">
              {user.photoURL ? <img src={user.photoURL} alt="" /> : <Cpu className="w-4 h-4 text-neutral-500" />}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium truncate">{user.displayName}</p>
              <p className="text-xs text-neutral-500 truncate">System Admin</p>
            </div>
            <button onClick={() => auth.signOut()} className="text-neutral-500 hover:text-white">
              <Settings className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 flex flex-col overflow-hidden relative">
        {activeTab === 'bank' ? (
          <div className="flex-1 flex flex-col overflow-hidden">
            <header className="p-6 border-b border-neutral-800 flex items-center justify-between bg-neutral-900/20 backdrop-blur-sm">
              <div className="flex items-center gap-4">
                <h1 className="text-2xl font-bold text-white">Sovereign Bank Manager</h1>
                <div className="flex items-center gap-2 px-2 py-1 bg-cyan-500/10 text-cyan-500 text-[10px] font-bold uppercase tracking-widest rounded-md border border-cyan-500/20">
                  <span className="w-1.5 h-1.5 rounded-full bg-cyan-500 animate-pulse" />
                  Local Asset Vault
                </div>
              </div>
              <div className="flex items-center gap-3">
                <button 
                  onClick={() => {
                    const script = `#!/bin/bash
# Bank Scraper v1.0
API_URL="${window.location.origin}/api/bank/ingest"
UID="${user.uid}"
DIR=\${1:-"."}

echo "Scraping PNGs from $DIR..."
find "$DIR" -maxdepth 2 -name "*.png" -o -name "*.jpg" | while read file; do
  NAME=$(basename "$file")
  SIZE=$(stat -c%s "$file" 2>/dev/null || stat -f%z "$file" 2>/dev/null)
  echo "Ingesting $NAME ($SIZE bytes)..."
  curl -X POST -H "Content-Type: application/json" \\
    -d "{\\"fileName\\":\\"$NAME\\", \\"filePath\\":\\"$file\\", \\"fileSize\\":$SIZE, \\"ownerId\\":\\"$UID\\"}" \\
    "$API_URL"
done`;
                    const blob = new Blob([script], { type: 'text/x-shellscript' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = 'bank-scraper.sh';
                    a.click();
                  }}
                  className="px-4 py-2 bg-neutral-800 hover:bg-neutral-700 rounded-xl text-sm font-medium transition-colors flex items-center gap-2"
                >
                  <Terminal className="w-4 h-4" />
                  Get Scraper Script
                </button>
              </div>
            </header>

            <div className="flex-1 overflow-y-auto p-6">
              <div className="max-w-6xl mx-auto space-y-6">
                <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
                  <div className="col-span-1 space-y-6">
                    <div className="bg-neutral-900 border border-neutral-800 rounded-2xl p-6 space-y-4">
                      <h3 className="text-sm font-semibold text-neutral-400 uppercase tracking-wider">Vault Stats</h3>
                      <div className="space-y-2">
                        <div className="flex justify-between text-sm">
                          <span className="text-neutral-500">Total Assets</span>
                          <span className="text-white font-mono">{bankAssets.length}</span>
                        </div>
                        <div className="flex justify-between text-sm">
                          <span className="text-neutral-500">Disk Footprint</span>
                          <span className="text-white font-mono">
                            {(bankAssets.reduce((acc, a) => acc + (a.fileSize || 0), 0) / (1024 * 1024)).toFixed(2)} MB
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="bg-neutral-900 border border-neutral-800 rounded-2xl p-6 space-y-4">
                      <h3 className="text-sm font-semibold text-neutral-400 uppercase tracking-wider">Uplink Instructions</h3>
                      <p className="text-xs text-neutral-500 leading-relaxed">
                        1. Download the scraper script.<br/>
                        2. Move it to your phone (e.g. via Termux).<br/>
                        3. Run: <code className="bg-black px-1 py-0.5 rounded text-cyan-500">bash bank-scraper.sh /path/to/imgs</code><br/>
                        4. Assets will appear here in real-time.
                      </p>
                    </div>
                  </div>

                  <div className="col-span-3 space-y-6">
                    <div className="bg-neutral-900 border border-neutral-800 rounded-2xl overflow-hidden flex flex-col h-[600px]">
                      <div className="p-4 border-b border-neutral-800 bg-neutral-900/50 flex items-center justify-between">
                        <div className="relative flex-1 max-w-md">
                          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-neutral-500" />
                          <input 
                            type="text"
                            placeholder="Search vault metadata..."
                            value={bankSearchTerm}
                            onChange={(e) => setBankSearchTerm(e.target.value)}
                            className="w-full bg-neutral-950 border border-neutral-800 rounded-lg py-2 pl-9 pr-3 text-sm focus:ring-1 focus:ring-cyan-500/50 outline-none transition-all"
                          />
                        </div>
                      </div>
                      <div className="flex-1 overflow-y-auto">
                        <table className="w-full text-left text-sm">
                          <thead className="sticky top-0 bg-neutral-900 border-b border-neutral-800 text-neutral-500 text-xs uppercase font-semibold">
                            <tr>
                              <th className="px-6 py-4">File Name</th>
                              <th className="px-6 py-4">Path</th>
                              <th className="px-6 py-4">Size</th>
                              <th className="px-6 py-4">Scraped At</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-neutral-800">
                            {bankAssets
                              .filter(a => a.fileName.toLowerCase().includes(bankSearchTerm.toLowerCase()) || a.filePath.toLowerCase().includes(bankSearchTerm.toLowerCase()))
                              .map(asset => (
                                <tr key={asset.id} className="hover:bg-neutral-800/50 transition-colors group">
                                  <td className="px-6 py-4">
                                    <div className="flex items-center gap-3">
                                      <div className="p-2 bg-neutral-800 rounded-lg">
                                        <Layers className="w-4 h-4 text-cyan-500" />
                                      </div>
                                      <span className="font-medium text-neutral-200">{asset.fileName}</span>
                                    </div>
                                  </td>
                                  <td className="px-6 py-4 text-neutral-500 font-mono text-xs max-w-[200px] truncate">{asset.filePath}</td>
                                  <td className="px-6 py-4 text-neutral-400 font-mono">{(asset.fileSize / 1024).toFixed(1)} KB</td>
                                  <td className="px-6 py-4 text-neutral-500 text-xs">
                                    {asset.scrapedAt?.toDate?.() ? asset.scrapedAt.toDate().toLocaleString() : 'Just now'}
                                  </td>
                                </tr>
                              ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : !selectedProjectId ? (
          <div className="flex-1 flex flex-col items-center justify-center text-neutral-500 space-y-4">
            <Layers className="w-12 h-12 opacity-20" />
            <p>Select a project to initiate orchestration</p>
          </div>
        ) : (
          <div className="flex-1 flex flex-col overflow-hidden">
            {/* Pipeline Stage Header */}
            <div className="bg-neutral-900/40 border-b border-neutral-800 px-6 py-4">
              <div className="max-w-4xl mx-auto flex items-center justify-between relative">
                {[
                  { id: 'asset-generation', label: 'Asset Generation', icon: Layers },
                  { id: 'rendering', label: 'Rendering', icon: Cpu },
                  { id: 'final-mix', label: 'Final Mix', icon: Mic }
                ].map((stage, idx, arr) => {
                  const currentProject = projects.find(p => p.id === selectedProjectId);
                  const isActive = currentProject?.pipelineStage === stage.id;
                  const isPast = arr.findIndex(s => s.id === currentProject?.pipelineStage) > idx;
                  const StageIcon = stage.icon;

                  return (
                    <React.Fragment key={stage.id}>
                      <div 
                        onClick={async () => {
                          if (selectedProjectId) {
                            await setDoc(doc(db, 'projects', selectedProjectId), { 
                              pipelineStage: stage.id,
                              updatedAt: serverTimestamp()
                            }, { merge: true });
                          }
                        }}
                        className={cn(
                          "flex flex-col items-center gap-2 cursor-pointer group relative z-10",
                          isActive ? "text-cyan-400" : isPast ? "text-green-500" : "text-neutral-600"
                        )}
                      >
                        <div className={cn(
                          "w-10 h-10 rounded-full flex items-center justify-center border-2 transition-all duration-500",
                          isActive ? "bg-cyan-500/10 border-cyan-400 shadow-[0_0_15px_rgba(34,211,238,0.2)]" : 
                          isPast ? "bg-green-500/10 border-green-500" : 
                          "bg-neutral-900 border-neutral-800 group-hover:border-neutral-600"
                        )}>
                          <StageIcon className="w-5 h-5" />
                        </div>
                        <span className="text-[10px] font-bold uppercase tracking-widest">{stage.label}</span>
                        
                        {isActive && (
                          <motion.div 
                            layoutId="active-glow"
                            className="absolute -inset-2 bg-cyan-500/5 blur-xl rounded-full -z-10"
                          />
                        )}
                      </div>
                      
                      {idx < arr.length - 1 && (
                        <div className="flex-1 mx-4 h-[2px] bg-neutral-800 relative overflow-hidden">
                          <div className={cn(
                            "absolute inset-0 transition-all duration-1000",
                            isPast ? "bg-green-500" : "bg-neutral-800"
                          )} />
                          {isActive && (
                            <motion.div 
                              initial={{ left: '-100%' }}
                              animate={{ left: '100%' }}
                              transition={{ repeat: Infinity, duration: 2, ease: "linear" }}
                              className="absolute inset-0 w-1/2 bg-gradient-to-r from-transparent via-cyan-400/30 to-transparent"
                            />
                          )}
                        </div>
                      )}
                    </React.Fragment>
                  );
                })}
              </div>
            </div>

            {/* Header */}
            <header className="p-6 border-b border-neutral-800 flex items-center justify-between bg-neutral-900/20 backdrop-blur-sm">
              <div className="flex items-center gap-4">
                <h1 className="text-2xl font-bold">{projects.find(p => p.id === selectedProjectId)?.name}</h1>
                <div className="flex items-center gap-2 px-2 py-1 bg-green-500/10 text-green-500 text-[10px] font-bold uppercase tracking-widest rounded-md border border-green-500/20">
                  <span className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse" />
                  Live Sync
                </div>
              </div>
              <div className="flex items-center gap-3">
                <button className="px-4 py-2 bg-neutral-800 hover:bg-neutral-700 rounded-xl text-sm font-medium transition-colors flex items-center gap-2">
                  <Play className="w-4 h-4" />
                  Render All
                </button>
                <button className="px-4 py-2 bg-cyan-600 hover:bg-cyan-500 rounded-xl text-sm font-medium transition-colors">
                  Push to Mobile
                </button>
              </div>
            </header>

            {/* Grid */}
            <div className="flex-1 overflow-y-auto p-6 grid grid-cols-12 gap-6">
              {/* Asset Architect (Gemini) */}
              <div className="col-span-8 space-y-6">
                <section className="bg-neutral-900 border border-neutral-800 rounded-2xl overflow-hidden shadow-xl">
                  <div className="p-4 border-b border-neutral-800 bg-neutral-900/50 flex items-center justify-between">
                    <div className="flex items-center gap-2 text-sm font-semibold text-cyan-400">
                      <Cpu className="w-4 h-4" />
                      Gemini Asset Architect
                    </div>
                  </div>
                  <div className="p-6 space-y-4">
                    <textarea 
                      placeholder="Describe the sequence or asset you want to generate... (e.g. 'Generate a walking cycle for Super Puff with 432Hz harmonic timing')"
                      value={architectPrompt}
                      onChange={(e) => setArchitectPrompt(e.target.value)}
                      className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-4 min-h-[120px] focus:ring-2 focus:ring-cyan-500/50 outline-none transition-all resize-none text-sm placeholder:text-neutral-600"
                    />
                    <button 
                      onClick={runArchitect}
                      disabled={isArchitecting || !architectPrompt}
                      className="w-full bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 disabled:hover:bg-cyan-600 text-white font-semibold py-3 rounded-xl transition-all flex items-center justify-center gap-2 shadow-lg shadow-cyan-500/10"
                    >
                      {isArchitecting ? <RefreshCw className="w-5 h-5 animate-spin" /> : <Layers className="w-5 h-5" />}
                      Architect Sequence
                    </button>
                  </div>
                </section>

                {/* Manifest View */}
                <AnimatePresence>
                  {manifest && (
                    <motion.section 
                      initial={{ opacity: 0, y: 20 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="bg-neutral-900 border border-neutral-800 rounded-2xl overflow-hidden"
                    >
                      <div className="p-4 border-b border-neutral-800 flex items-center justify-between">
                        <span className="text-sm font-semibold">Generated Manifest</span>
                        <button onClick={() => setManifest(null)} className="text-xs text-neutral-500 hover:text-white">Clear</button>
                      </div>
                      <pre className="p-6 text-xs text-cyan-300 overflow-x-auto bg-neutral-950 font-mono leading-relaxed">
                        {JSON.stringify(manifest, null, 2)}
                      </pre>
                    </motion.section>
                  )}
                </AnimatePresence>
              </div>

              {/* Asset Queue */}
              <div className="col-span-4 space-y-6">
                <section className="bg-neutral-900 border border-neutral-800 rounded-2xl overflow-hidden h-full flex flex-col">
                  <div className="p-4 border-b border-neutral-800 bg-neutral-900/50 flex flex-col gap-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2 text-sm font-semibold">
                        <Clock className="w-4 h-4 text-neutral-400" />
                        Asset Pipeline
                      </div>
                      <span className="px-2 py-0.5 bg-neutral-800 text-neutral-400 text-[10px] rounded uppercase">{filteredAssets.length} items</span>
                    </div>
                    
                    <div className="relative">
                      <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-neutral-500" />
                      <input 
                        type="text"
                        placeholder="Search assets..."
                        value={assetSearchTerm}
                        onChange={(e) => setAssetSearchTerm(e.target.value)}
                        className="w-full bg-neutral-950 border border-neutral-800 rounded-lg py-1.5 pl-9 pr-3 text-xs focus:ring-1 focus:ring-cyan-500/50 outline-none transition-all placeholder:text-neutral-600"
                      />
                    </div>
                  </div>
                  <div className="flex-1 overflow-y-auto p-4">
                    {filteredAssets.length === 0 ? (
                      <div className="h-32 flex items-center justify-center text-neutral-600 text-xs text-center px-4">
                        {assetSearchTerm ? "No assets match your search." : "No assets in queue. Use Architect to generate."}
                      </div>
                    ) : (
                      <DndContext
                        sensors={sensors}
                        collisionDetection={closestCenter}
                        onDragEnd={handleDragEnd}
                      >
                        <SortableContext
                          items={filteredAssets.map(a => a.id)}
                          strategy={verticalListSortingStrategy}
                        >
                          <div className="space-y-3">
                            {filteredAssets.map(asset => (
                              <SortableAssetItem 
                                key={asset.id} 
                                asset={asset} 
                                onPreview={(a) => setPreviewAsset(a)}
                              />
                            ))}
                          </div>
                        </SortableContext>
                      </DndContext>
                    )}
                  </div>
                </section>
              </div>
            </div>
          </div>
        )}

        {/* Telemetry Footer */}
        <footer className="h-48 bg-neutral-900 border-t border-neutral-800 flex flex-col">
          <div className="px-6 py-3 border-b border-neutral-800 flex items-center justify-between bg-neutral-900/50">
            <div className="flex items-center gap-3 text-xs font-semibold text-neutral-400">
              <Terminal className="w-3.5 h-3.5" />
              SYSTEM TELEMETRY
            </div>
            <div className="flex items-center gap-4 text-[10px] font-mono text-neutral-600">
              <span>LOCAL_NODE: ONLINE</span>
              <span>BUFFER_SYNC: 99.8%</span>
            </div>
          </div>
          <div className="flex-1 overflow-y-auto font-mono text-[11px] p-4 space-y-1">
            {logs.map(log => (
              <div key={log.id} className="flex gap-4 group">
                <span className="text-neutral-600 whitespace-nowrap">
                  {new Date(log.timestamp?.toDate()).toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                </span>
                <span className={cn(
                  "w-12 text-center rounded px-1",
                  log.level === 'error' ? "bg-red-500/10 text-red-500" : 
                  log.level === 'warn' ? "bg-yellow-500/10 text-yellow-500" :
                  "text-cyan-500"
                )}>
                  {log.level.toUpperCase()}
                </span>
                <span className="text-neutral-500">[{log.source}]</span>
                <span className="text-neutral-300 group-hover:text-white transition-colors">{log.message}</span>
              </div>
            ))}
          </div>
        </footer>

        {/* Asset Preview Modal */}
        <AnimatePresence>
          {previewAsset && (
            <div className="fixed inset-0 z-[100] flex items-center justify-center p-6">
              <motion.div 
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setPreviewAsset(null)}
                className="absolute inset-0 bg-black/80 backdrop-blur-md"
              />
              <motion.div 
                initial={{ opacity: 0, scale: 0.95, y: 20 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95, y: 20 }}
                className="relative w-full max-w-2xl bg-neutral-900 border border-neutral-800 rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[80vh]"
              >
                <div className="p-6 border-b border-neutral-800 flex items-center justify-between bg-neutral-900/50">
                  <div className="flex items-center gap-4">
                    <div className={cn(
                      "w-12 h-12 rounded-2xl flex items-center justify-center shadow-lg",
                      previewAsset.status === 'ready' ? "bg-green-500/10 text-green-500" : "bg-neutral-800 text-neutral-400"
                    )}>
                      {previewAsset.type === 'frame' ? <Layers className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
                    </div>
                    <div>
                      <h2 className="text-xl font-bold text-white">{previewAsset.id}</h2>
                      <div className="flex items-center gap-2 text-xs">
                        <span className="text-neutral-500 uppercase font-bold tracking-wider">{previewAsset.type}</span>
                        <span className="text-neutral-700">•</span>
                        <span className={cn(
                          "font-bold uppercase tracking-widest",
                          previewAsset.status === 'ready' ? "text-green-500" : "text-yellow-500"
                        )}>
                          {previewAsset.status}
                        </span>
                      </div>
                    </div>
                  </div>
                  <button 
                    onClick={() => setPreviewAsset(null)}
                    className="p-2 hover:bg-neutral-800 rounded-xl text-neutral-500 hover:text-white transition-all"
                  >
                    <X className="w-6 h-6" />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto p-8 space-y-8">
                  {/* Visual Preview */}
                  <div className="aspect-video bg-neutral-950 rounded-2xl border border-neutral-800 overflow-hidden relative group">
                    {previewAsset.url ? (
                      <img 
                        src={previewAsset.url} 
                        alt={previewAsset.id} 
                        className="w-full h-full object-contain"
                        onError={(e) => {
                          (e.target as HTMLImageElement).src = 'https://placehold.co/600x400/0a0a0a/00f3ff?text=Asset+Processing';
                        }}
                      />
                    ) : (
                      <div className="absolute inset-0 flex flex-col items-center justify-center text-neutral-700 gap-4">
                        <div className="relative">
                          <Layers className="w-20 h-20 opacity-20" />
                          <div className="absolute inset-0 animate-pulse bg-cyan-500/5 blur-3xl rounded-full" />
                        </div>
                        <p className="text-sm font-medium tracking-wide">NO RENDER BUFFER AVAILABLE</p>
                      </div>
                    )}
                    
                    {previewAsset.url && (
                      <div className="absolute bottom-4 right-4 opacity-0 group-hover:opacity-100 transition-opacity">
                        <a 
                          href={previewAsset.url} 
                          target="_blank" 
                          rel="noreferrer"
                          className="px-4 py-2 bg-black/60 backdrop-blur-md border border-white/10 rounded-lg text-xs font-bold text-white flex items-center gap-2 hover:bg-black/80"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          Open Original
                        </a>
                      </div>
                    )}
                  </div>

                  {/* Metadata Section */}
                  <div className="space-y-4">
                    <div className="flex items-center gap-2 text-xs font-bold text-neutral-500 uppercase tracking-widest">
                      <FileJson className="w-3.5 h-3.5" />
                      Asset Metadata
                    </div>
                    <div className="bg-neutral-950 border border-neutral-800 rounded-2xl p-6 font-mono text-[11px] leading-relaxed text-cyan-500/80">
                      <pre className="whitespace-pre-wrap">
                        {JSON.stringify({
                          id: previewAsset.id,
                          projectId: previewAsset.projectId,
                          type: previewAsset.type,
                          status: previewAsset.status,
                          order: previewAsset.order || 0,
                          render_params: {
                            resolution: "1920x1080",
                            bit_depth: "10-bit",
                            color_space: "Rec.709"
                          }
                        }, null, 2)}
                      </pre>
                    </div>
                  </div>
                </div>

                <div className="p-6 border-t border-neutral-800 bg-neutral-900/50 flex justify-end gap-3">
                  <button 
                    onClick={() => setPreviewAsset(null)}
                    className="px-6 py-2.5 bg-neutral-800 hover:bg-neutral-700 rounded-xl text-sm font-bold text-white transition-all"
                  >
                    Close
                  </button>
                  <button 
                    className="px-6 py-2.5 bg-cyan-600 hover:bg-cyan-500 rounded-xl text-sm font-bold text-white transition-all shadow-lg shadow-cyan-500/20"
                  >
                    Force Re-render
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>
      </main>
    </div>
  );
}
