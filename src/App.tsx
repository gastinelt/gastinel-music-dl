import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  ArrowDownBox,
  Check,
  Clock,
  Cross,
  ExternalLink,
  Folder,
  Gears,
  Globe,
  Info,
  Link as LinkIcon,
  List as ListIcon,
  Play,
  Plus,
  Search,
  Volume,
} from '@getpapillon/papicons';
import Setup from './Setup';

declare global {
  interface Window {
    __TAURI__?: {
      core?: {
        invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
      };
    };
  }
}

interface AppConfig {
  local_music_dir: string;
  navidrome_music_dir: string;
  navidrome_url: string;
  user_playlists_dir: string;
  audio_quality: string;
  configured: boolean;
}

const QUALITY_OPTIONS = [
  { value: 'mp3_320', label: 'MP3 320 kbps' },
  { value: 'mp3_192', label: 'MP3 192 kbps' },
  { value: 'opus', label: 'Opus (léger)' },
  { value: 'flac', label: 'FLAC (sans perte)' },
] as const;

interface TrackItem {
  index: number;
  source?: string;
  title: string;
  artist: string;
  album?: string;
  duration: number;
  cover_url?: string;
  filename: string;
  estimated_bytes: number;
  downloaded_bytes?: number;
  size_bytes?: number;
  percent?: number;
  status?: string;
  already_exists?: boolean;
  existing_bytes?: number;
  error?: string;
}

interface AnalysisData {
  source: string;
  kind: string;
  title: string;
  suggested_folder: string;
  cover_url: string;
  resolved_url: string;
  track_count: number;
  existing_count: number;
  total_duration_sec: number;
  estimated_total_bytes: number;
  q_free_bytes: number;
  y_free_bytes: number;
  navidrome_online: boolean;
  tracks: TrackItem[];
}

interface ProgressData {
  type?: string;
  phase: string;
  message?: string;
  folder_name?: string;
  percent: number;
  downloaded_bytes: number;
  total_estimated_bytes: number;
  speed_bps: number;
  elapsed_sec: number;
  eta_sec: number;
  completed_tracks: number;
  total_tracks: number;
  failed_tracks: number;
  navidrome_online?: boolean;
  navidrome_m3u?: string;
  tracks: TrackItem[];
}

interface DuplicateMatch {
  candidate_file: string;
  existing_file: string;
  size_bytes: number;
}

interface DedupReport {
  target_playlist: string;
  scanned_files: number;
  existing_files: number;
  added_files: number;
  duplicates_skipped: number;
  bytes_verified_ram: number;
  duration_ms: number;
  speed_mbps: number;
  duplicates: DuplicateMatch[];
  added_list: string[];
  m3u8_updated: boolean;
}

interface JobSnapshot {
  running: boolean;
  mode: string;
  child_pid?: number | null;
  progress?: ProgressData;
  dedup_report?: DedupReport | null;
  error?: string | null;
}

interface LocalPlaylist {
  name: string;
  local_path: string;
  nas_path: string;
  is_phonk_sub: boolean;
  track_count: number;
  total_bytes: number;
  has_local_m3u: boolean;
  nas_track_count: number;
  nas_has_m3u: boolean;
  synced: boolean;
}

interface PlaylistsResponse {
  playlists: LocalPlaylist[];
  q_free_bytes: number;
  y_free_bytes: number;
  navidrome_online: boolean;
  navidrome_url: string;
}

async function invokeTauri<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  const fn = window.__TAURI__?.core?.invoke;
  if (!fn) {
    throw new Error('Interface Tauri non disponible.');
  }
  return fn<T>(cmd, args);
}

function formatBytesShort(bytes: number): string {
  if (!bytes || bytes < 0) return '—';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) {
    return `${(mb / 1024).toFixed(2)} Go`;
  }
  return `${mb.toFixed(1)} Mo`;
}

function formatSpeed(bps: number): string {
  if (!bps || bps <= 0) return '0,0 Mo/s';
  const mbs = bps / (1024 * 1024);
  if (mbs >= 1) return `${mbs.toFixed(1)} Mo/s`;
  return `${(bps / 1024).toFixed(0)} Ko/s`;
}

function formatDuration(sec: number): string {
  if (!sec || sec < 0) return '00:00';
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) {
    return `${h}h ${String(m).padStart(2, '0')}m ${String(r).padStart(2, '0')}s`;
  }
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function statusLabel(st?: string): { text: string; cls: string } {
  switch (st) {
    case 'done':
      return { text: 'Terminé', cls: 'badge-ok' };
    case 'skipped':
      return { text: 'Déjà présent', cls: 'badge-ok' };
    case 'downloading':
      return { text: 'En cours', cls: 'badge-accent' };
    case 'tagging':
      return { text: 'Conversion', cls: 'badge-accent' };
    case 'error':
      return { text: 'Erreur', cls: 'badge-err' };
    default:
      return { text: 'En attente', cls: '' };
  }
}

function safeNum(val: unknown, fallback = 0): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

function normalizeProgress(
  raw: Partial<ProgressData> | undefined,
  prev: ProgressData | null
): ProgressData {
  const r = raw ?? {};
  const rawTracks = Array.isArray(r.tracks) ? r.tracks : [];
  const prevTracks = prev?.tracks ?? [];
  const rawTotalEst = safeNum(r.total_estimated_bytes, 0);
  const prevTotalEst = safeNum(prev?.total_estimated_bytes, 0);

  return {
    type: r.type ?? prev?.type,
    phase: typeof r.phase === 'string' && r.phase ? r.phase : prev?.phase || 'download',
    message: typeof r.message === 'string' ? r.message : prev?.message,
    folder_name:
      typeof r.folder_name === 'string' && r.folder_name
        ? r.folder_name
        : prev?.folder_name,
    percent: safeNum(r.percent, safeNum(prev?.percent, 0)),
    downloaded_bytes: safeNum(r.downloaded_bytes, safeNum(prev?.downloaded_bytes, 0)),
    total_estimated_bytes: rawTotalEst > 0 ? rawTotalEst : prevTotalEst,
    speed_bps: safeNum(r.speed_bps, 0),
    elapsed_sec: safeNum(r.elapsed_sec, safeNum(prev?.elapsed_sec, 0)),
    eta_sec: safeNum(r.eta_sec, safeNum(prev?.eta_sec, 0)),
    completed_tracks: safeNum(r.completed_tracks, safeNum(prev?.completed_tracks, 0)),
    total_tracks: safeNum(r.total_tracks, safeNum(prev?.total_tracks, 0)) || prevTracks.length,
    failed_tracks: safeNum(r.failed_tracks, safeNum(prev?.failed_tracks, 0)),
    navidrome_online: r.navidrome_online ?? prev?.navidrome_online,
    navidrome_m3u: r.navidrome_m3u ?? prev?.navidrome_m3u,
    tracks: rawTracks.length > 0 ? rawTracks : prevTracks,
  };
}

export default function App() {
  const [tab, setTab] = useState<'download' | 'navidrome' | 'settings'>('download');
  const [config, setConfig] = useState<AppConfig>({
    local_music_dir: '',
    navidrome_music_dir: '',
    navidrome_url: '',
    user_playlists_dir: '',
    audio_quality: 'mp3_320',
    configured: false,
  });
  const [quality, setQuality] = useState<string>('mp3_320');
  const [savingConfig, setSavingConfig] = useState(false);
  const [configLoaded, setConfigLoaded] = useState(false);

  const [urlInput, setUrlInput] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [analysis, setAnalysis] = useState<AnalysisData | null>(null);

  const [destMode, setDestMode] = useState<'new' | 'existing'>('new');
  const [folderName, setFolderName] = useState('');
  const [targetExistingPlaylist, setTargetExistingPlaylist] = useState('');
  const [autoNavidrome, setAutoNavidrome] = useState(true);

  const [jobRunning, setJobRunning] = useState(false);
  const [jobMode, setJobMode] = useState<string>('');
  const [progress, setProgress] = useState<ProgressData | null>(null);
  const [dedupReport, setDedupReport] = useState<DedupReport | null>(null);
  const [scanningRam, setScanningRam] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const [playlistsData, setPlaylistsData] = useState<PlaylistsResponse | null>(null);
  const [loadingPlaylists, setLoadingPlaylists] = useState(false);

  const pollRef = useRef<number | null>(null);

  const refreshPlaylists = async () => {
    setLoadingPlaylists(true);
    try {
      const res = await invokeTauri<PlaylistsResponse>('list_playlists');
      setPlaylistsData(res);
      if (res.playlists.length > 0 && !targetExistingPlaylist) {
        setTargetExistingPlaylist(res.playlists[0].name);
      }
    } catch (e) {
      setErrorMsg(String(e));
    } finally {
      setLoadingPlaylists(false);
    }
  };

  useEffect(() => {
    invokeTauri<AppConfig>('get_config')
      .then((cfg) => {
        setConfig({ ...cfg, audio_quality: cfg.audio_quality || 'mp3_320' });
        setQuality(cfg.audio_quality || 'mp3_320');
        if (!cfg.navidrome_music_dir) {
          setAutoNavidrome(false);
        }
        setConfigLoaded(true);
      })
      .catch(() => setConfigLoaded(true));

    refreshPlaylists();

    invokeTauri<JobSnapshot>('get_job_status')
      .then((snap) => {
        if (snap.progress && snap.progress.phase) {
          setProgress((prev) => normalizeProgress(snap.progress, prev));
        }
        if (snap.dedup_report) {
          setDedupReport(snap.dedup_report);
        }
        if (snap.running) {
          setJobMode(snap.mode || 'download');
          setJobRunning(true);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!jobRunning) {
      if (pollRef.current) {
        window.clearInterval(pollRef.current);
        pollRef.current = null;
      }
      return;
    }

    const tick = async () => {
      try {
        const snap = await invokeTauri<JobSnapshot>('get_job_status');
        if (snap.progress && snap.progress.phase) {
          setProgress((prev) => normalizeProgress(snap.progress, prev));
        }
        if (snap.dedup_report) {
          setDedupReport(snap.dedup_report);
        }
        if (snap.error) {
          setErrorMsg(snap.error);
        }
        if (!snap.running) {
          setJobRunning(false);
          if (!snap.error && snap.progress?.phase === 'done') {
            if (jobMode === 'sync_navidrome') {
              setInfoMsg('Synchronisation Navidrome terminée.');
            } else if (jobMode === 'merge_download') {
              setInfoMsg(
                'Fusion terminée, aucun doublon ajouté.'
              );
            } else {
              setInfoMsg('Téléchargement terminé.');
            }
          }
          refreshPlaylists();
        }
      } catch {
        // Ignore transient poll errors
      }
    };

    tick();
    pollRef.current = window.setInterval(tick, 250);
    return () => {
      if (pollRef.current) {
        window.clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
  }, [jobRunning, jobMode, config.local_music_dir]);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);
    setSavingConfig(true);
    try {
      await invokeTauri('save_app_config', { cfg: config });
      setConfig((c) => ({ ...c, configured: true }));
      setInfoMsg('Configuration enregistrée.');
      await refreshPlaylists();
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setSavingConfig(false);
    }
  };

  const handleAnalyze = async (e?: React.FormEvent, overrideQuality?: string) => {
    if (e) e.preventDefault();
    const cleaned = urlInput.trim();
    if (!cleaned) return;
    setErrorMsg(null);
    setInfoMsg(null);
    setDedupReport(null);
    setAnalyzing(true);
    try {
      const q = overrideQuality ?? quality;
      const data = await invokeTauri<AnalysisData>('analyze_url', { url: cleaned, quality: q });
      setAnalysis(data);
      setFolderName(data.suggested_folder || 'Nouvelle Playlist');
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setAnalyzing(false);
    }
  };

  const handleStartDownload = async () => {
    if (!analysis) return;
    setErrorMsg(null);
    setInfoMsg(null);
    setDedupReport(null);

    const isMerge = destMode === 'existing' && targetExistingPlaylist.trim().length > 0;
    const chosenName = isMerge
      ? targetExistingPlaylist.trim()
      : folderName.trim() || analysis.suggested_folder;

    try {
      setJobMode(isMerge ? 'merge_download' : 'download');
      setProgress({
        phase: 'download',
        folder_name: chosenName,
        percent: 0,
        downloaded_bytes: 0,
        total_estimated_bytes: analysis.estimated_total_bytes,
        speed_bps: 0,
        elapsed_sec: 0,
        eta_sec: 0,
        completed_tracks: 0,
        total_tracks: analysis.track_count,
        failed_tracks: 0,
        tracks: analysis.tracks.map((t) => ({
          ...t,
          status: !isMerge && t.already_exists ? 'skipped' : 'waiting',
          percent: !isMerge && t.already_exists ? 100 : 0,
        })),
      });

      if (isMerge) {
        await invokeTauri('start_merge_download', {
          url: urlInput.trim(),
          targetPlaylist: chosenName,
          autoNavidrome: autoNavidrome && Boolean(config.navidrome_music_dir.trim()),
          quality,
        });
      } else {
        await invokeTauri('start_download', {
          url: urlInput.trim(),
          folderName: chosenName,
          autoNavidrome: autoNavidrome && Boolean(config.navidrome_music_dir.trim()),
          quality,
        });
      }
      setJobRunning(true);
    } catch (err) {
      setErrorMsg(String(err));
      setJobRunning(false);
    }
  };

  const handleSyncNavidrome = async (targetName: string) => {
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      setJobMode('sync_navidrome');
      setTab('download');
      setProgress({
        phase: 'navidrome_sync',
        folder_name: targetName,
        percent: 0,
        downloaded_bytes: 0,
        total_estimated_bytes: 0,
        speed_bps: 0,
        elapsed_sec: 0,
        eta_sec: 0,
        completed_tracks: 0,
        total_tracks: 0,
        failed_tracks: 0,
        tracks: [],
      });
      await invokeTauri('sync_to_navidrome', { folderName: targetName });
      setJobRunning(true);
    } catch (err) {
      setErrorMsg(String(err));
      setJobRunning(false);
    }
  };

  const handleScanRam = async (playlistName: string) => {
    setErrorMsg(null);
    setInfoMsg(null);
    setScanningRam(playlistName);
    try {
      const rep = await invokeTauri<DedupReport>('scan_playlist_duplicates', { playlistName });
      setDedupReport(rep);
      setInfoMsg(
        `${rep.duplicates_skipped} doublon(s) trouvé(s) dans "${playlistName}".`
      );
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setScanningRam(null);
    }
  };

  const handleCancel = async () => {
    try {
      await invokeTauri('cancel_job');
      setJobRunning(false);
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const openTarget = async (target: string) => {
    if (!target) return;
    try {
      await invokeTauri('open_target', { target });
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const displayedTracks = useMemo(() => {
    if (progress && progress.tracks && progress.tracks.length > 0) {
      return progress.tracks;
    }
    return analysis?.tracks || [];
  }, [progress, analysis]);

  const navOnline = playlistsData?.navidrome_online ?? analysis?.navidrome_online ?? false;
  const hasNavUrl = Boolean(config.navidrome_url.trim());
  const hasNavDir = Boolean(config.navidrome_music_dir.trim());
  const qualityLabel = QUALITY_OPTIONS.find((o) => o.value === quality)?.label ?? quality;
  const canMerge = Boolean(playlistsData && playlistsData.playlists.length > 0);
  const failedCount = progress?.failed_tracks ?? 0;
  const showRetry =
    Boolean(analysis) && !jobRunning && progress?.phase === 'done' && failedCount > 0 && destMode === 'new';

  const phaseInfo = (() => {
    switch (progress?.phase) {
      case 'analyzing':
        return { icon: <Clock size={16} />, text: progress.message || 'Préparation…' };
      case 'ram_dedup':
        return { icon: <Archive size={16} />, text: 'Vérification anti-doublon' };
      case 'navidrome_sync':
        return { icon: <Globe size={16} />, text: 'Synchronisation Navidrome' };
      case 'done':
        return { icon: <Check size={16} />, text: 'Terminé' };
      default:
        return { icon: <ArrowDownBox size={16} />, text: 'Téléchargement' };
    }
  })();

  const renderDedup = (rep: DedupReport) => (
    <section className="card">
      <div className="section-head">
        <div className="section-title">
          <Archive size={16} />
          <span className="ellipsis">Doublons — {rep.target_playlist}</span>
        </div>
        <button type="button" className="icon-btn" onClick={() => setDedupReport(null)} title="Fermer">
          <Cross size={14} />
        </button>
      </div>
      <div className="stats">
        <Stat value={rep.scanned_files} label="fichiers analysés" />
        <Stat value={rep.duplicates_skipped} label="doublons exacts" />
        <Stat value={rep.added_files} label="ajoutés" />
        <Stat value={formatBytesShort(rep.bytes_verified_ram)} label={`comparés en ${rep.duration_ms} ms`} />
      </div>
      {rep.duplicates.length > 0 && (
        <div className="table-wrap scroll-sm">
          <table>
            <thead>
              <tr>
                <th>Doublon</th>
                <th className="hide-sm">Identique à</th>
                <th className="col-num">Taille</th>
              </tr>
            </thead>
            <tbody>
              {rep.duplicates.map((d, i) => (
                <tr key={`${d.candidate_file}-${i}`}>
                  <td className="ellipsis-cell">{d.candidate_file}</td>
                  <td className="ellipsis-cell muted hide-sm">{d.existing_file}</td>
                  <td className="col-num tabular">{formatBytesShort(d.size_bytes)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );

  if (configLoaded && !config.configured) {
    return (
      <Setup
        initial={config}
        onDone={(cfg) => {
          setConfig(cfg);
          setQuality(cfg.audio_quality);
          setAutoNavidrome(Boolean(cfg.navidrome_music_dir));
          setTab('download');
          refreshPlaylists();
        }}
      />
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-icon">
            <Volume size={18} />
          </div>
          <span className="brand-title">Gastinel Music Downloader</span>
        </div>

        <nav className="nav-tabs">
          <button
            type="button"
            className={`nav-tab ${tab === 'download' ? 'active' : ''}`}
            onClick={() => setTab('download')}
            title="Télécharger"
          >
            <ArrowDownBox size={16} />
            <span className="nav-label">Télécharger</span>
          </button>
          <button
            type="button"
            className={`nav-tab ${tab === 'navidrome' ? 'active' : ''}`}
            onClick={() => {
              setTab('navidrome');
              refreshPlaylists();
            }}
            title="Playlists"
          >
            <ListIcon size={16} />
            <span className="nav-label">Playlists</span>
          </button>
          <button
            type="button"
            className={`nav-tab ${tab === 'settings' ? 'active' : ''}`}
            onClick={() => setTab('settings')}
            title="Réglages"
          >
            <Gears size={16} />
            <span className="nav-label">Réglages</span>
          </button>
        </nav>

        <div className="status-pills">
          {hasNavUrl && (
            <button
              type="button"
              className={`pill ${navOnline ? 'online' : 'offline'}`}
              onClick={() => openTarget(config.navidrome_url)}
              title={`Navidrome ${navOnline ? 'en ligne' : 'hors ligne'} — ouvrir`}
            >
              <span className="dot" />
              <span className="pill-label">Navidrome</span>
            </button>
          )}
          {config.local_music_dir && (
            <button
              type="button"
              className="pill"
              onClick={() => openTarget(config.local_music_dir)}
              title={`Ouvrir ${config.local_music_dir}`}
            >
              <Folder size={14} />
            </button>
          )}
        </div>
      </header>

      <main className="content">
        {!config.configured && tab !== 'settings' && (
          <div className="alert alert-info">
            <Info size={16} />
            <span>
              Première utilisation : choisis ton dossier de musique dans <strong>Réglages</strong>.
            </span>
          </div>
        )}

        {errorMsg && (
          <div className="alert alert-err">
            <AlertCircle size={16} />
            <span className="grow">{errorMsg}</span>
            <button type="button" className="icon-btn" onClick={() => setErrorMsg(null)} title="Fermer">
              <Cross size={13} />
            </button>
          </div>
        )}
        {infoMsg && (
          <div className="alert alert-ok">
            <Check size={16} />
            <span className="grow">{infoMsg}</span>
            <button type="button" className="icon-btn" onClick={() => setInfoMsg(null)} title="Fermer">
              <Cross size={13} />
            </button>
          </div>
        )}

        {tab === 'download' && (
          <>
            <form className="url-bar" onSubmit={handleAnalyze}>
              <div className="input-wrap">
                <span className="input-icon">
                  <LinkIcon size={16} />
                </span>
                <input
                  className="text-input"
                  type="text"
                  placeholder="Lien Deezer, Spotify, Apple Music, YouTube ou SoundCloud"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  disabled={analyzing || jobRunning}
                />
              </div>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={!urlInput.trim() || analyzing || jobRunning}
              >
                <Search size={16} />
                <span>{analyzing ? 'Analyse…' : 'Analyser'}</span>
              </button>
            </form>

            {analysis && (
              <section className="card">
                <div className="analysis-head">
                  {analysis.cover_url ? (
                    <img className="cover-lg" src={analysis.cover_url} alt="" />
                  ) : (
                    <div className="cover-lg cover-placeholder">
                      <Volume size={22} />
                    </div>
                  )}
                  <div className="analysis-meta">
                    <div className="meta-title">{analysis.title}</div>
                    <div className="meta-line">
                      <span className="badge badge-accent">{analysis.source.toUpperCase()}</span>
                      <span>{analysis.track_count} morceaux</span>
                      <span className="sep">·</span>
                      <span>{formatDuration(analysis.total_duration_sec)}</span>
                      <span className="sep">·</span>
                      <span>≈ {formatBytesShort(analysis.estimated_total_bytes)}</span>
                      {analysis.existing_count > 0 && destMode === 'new' && (
                        <>
                          <span className="sep">·</span>
                          <span className="ok-text">{analysis.existing_count} déjà présents</span>
                        </>
                      )}
                    </div>
                    <div className="meta-line muted small">
                      Libre : {formatBytesShort(analysis.q_free_bytes)} en local
                      {hasNavDir && <> · {formatBytesShort(analysis.y_free_bytes)} sur Navidrome</>}
                    </div>
                  </div>
                </div>

                <div className="form-row">
                  <div className="mode-switch">
                    <button
                      type="button"
                      className={`mode-btn ${destMode === 'new' ? 'active' : ''}`}
                      onClick={() => setDestMode('new')}
                      disabled={jobRunning}
                    >
                      Nouvelle playlist
                    </button>
                    <button
                      type="button"
                      className={`mode-btn ${destMode === 'existing' ? 'active' : ''}`}
                      onClick={() => setDestMode('existing')}
                      disabled={jobRunning || !canMerge}
                    >
                      Ajouter à une existante
                    </button>
                  </div>

                  {destMode === 'new' ? (
                    <input
                      className="text-input plain grow"
                      type="text"
                      value={folderName}
                      onChange={(e) => setFolderName(e.target.value)}
                      disabled={jobRunning}
                      title={`${config.local_music_dir}\\${folderName}`}
                      aria-label="Nom du dossier"
                    />
                  ) : (
                    <select
                      className="select-input grow"
                      value={targetExistingPlaylist}
                      onChange={(e) => setTargetExistingPlaylist(e.target.value)}
                      disabled={jobRunning}
                      aria-label="Playlist cible"
                    >
                      {(playlistsData?.playlists || []).map((pl) => (
                        <option key={pl.local_path} value={pl.name}>
                          {pl.name} ({pl.track_count})
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <div className="form-row">
                  <select
                    className="select-input"
                    value={quality}
                    onChange={(e) => {
                      const nextQ = e.target.value;
                      setQuality(nextQ);
                      if (analysis && urlInput.trim()) {
                        void handleAnalyze(undefined, nextQ);
                      }
                    }}
                    disabled={jobRunning || analyzing}
                    aria-label="Qualité"
                  >
                    {QUALITY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>

                  {hasNavDir && (
                    <label className="checkbox-label">
                      <input
                        type="checkbox"
                        checked={autoNavidrome}
                        onChange={(e) => setAutoNavidrome(e.target.checked)}
                        disabled={jobRunning}
                      />
                      <span>Envoyer sur Navidrome</span>
                    </label>
                  )}

                  <div className="grow" />

                  {!jobRunning ? (
                    <button type="button" className="btn btn-primary" onClick={handleStartDownload}>
                      <ArrowDownBox size={16} />
                      <span>{destMode === 'existing' ? 'Télécharger et fusionner' : 'Télécharger'}</span>
                    </button>
                  ) : (
                    <button type="button" className="btn btn-danger" onClick={handleCancel}>
                      <Cross size={16} />
                      <span>Arrêter</span>
                    </button>
                  )}
                </div>
              </section>
            )}

            {progress && (
              <section className="card">
                <div className="progress-header">
                  <div className="progress-title">
                    {phaseInfo.icon}
                    <span className="ellipsis">
                      {phaseInfo.text}
                      {progress.folder_name ? ` — ${progress.folder_name}` : ''}
                    </span>
                  </div>
                  <div className="progress-pct tabular">
                    {safeNum(progress.percent, 0).toFixed(1)} %
                  </div>
                </div>

                <div className="progress-track">
                  <div
                    className={`progress-fill ${progress.phase === 'done' ? 'done' : ''}`}
                    style={{ width: `${Math.min(100, Math.max(0, safeNum(progress.percent, 0)))}%` }}
                  />
                </div>

                <div className="stats">
                  <Stat value={`${progress.completed_tracks} / ${progress.total_tracks}`} label="morceaux" />
                  {failedCount > 0 && <Stat value={failedCount} label="en erreur" tone="err" />}
                  <Stat
                    value={formatBytesShort(progress.downloaded_bytes)}
                    label={`sur ${formatBytesShort(progress.total_estimated_bytes)}`}
                  />
                  {progress.phase !== 'done' && <Stat value={formatSpeed(progress.speed_bps)} label="débit" />}
                  {progress.phase !== 'done' && <Stat value={formatDuration(progress.eta_sec)} label="restant" />}
                  <Stat value={formatDuration(progress.elapsed_sec)} label="écoulé" />
                </div>

                {progress.phase === 'done' && !jobRunning && progress.folder_name && (
                  <div className="form-row end">
                    {progress.navidrome_m3u && <span className="muted small grow">Playlist envoyée sur Navidrome.</span>}
                    {showRetry && (
                      <button type="button" className="btn btn-secondary" onClick={handleStartDownload}>
                        <ArrowDownBox size={16} />
                        <span>Réessayer les {failedCount} erreurs</span>
                      </button>
                    )}
                    {hasNavDir && !progress.navidrome_m3u && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => handleSyncNavidrome(progress.folder_name!)}
                      >
                        <Plus size={16} />
                        <span>Envoyer sur Navidrome</span>
                      </button>
                    )}
                    {hasNavUrl && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => openTarget(config.navidrome_url)}
                      >
                        <ExternalLink size={16} />
                        <span>Ouvrir Navidrome</span>
                      </button>
                    )}
                  </div>
                )}
              </section>
            )}

            {dedupReport && renderDedup(dedupReport)}

            {displayedTracks.length > 0 && (
              <section className="card card-flush">
                <div className="table-wrap">
                  <table className="tracks">
                    <thead>
                      <tr>
                        <th className="col-idx">#</th>
                        <th>Titre</th>
                        <th className="col-num hide-sm">Durée</th>
                        <th className="col-num hide-md">Taille</th>
                        <th className="col-status">Statut</th>
                      </tr>
                    </thead>
                    <tbody>
                      {displayedTracks.map((tr) => {
                        const st = statusLabel(tr.status || (tr.already_exists ? 'skipped' : 'waiting'));
                        const bytesVal =
                          tr.status === 'done' || tr.status === 'skipped'
                            ? tr.size_bytes || tr.existing_bytes || tr.estimated_bytes
                            : tr.estimated_bytes;
                        return (
                          <tr key={`${tr.index}-${tr.filename}`}>
                            <td className="col-idx tabular muted">{tr.index}</td>
                            <td>
                              <div className="track-cell">
                                {tr.cover_url ? (
                                  <img className="thumb-sm" src={tr.cover_url} alt="" loading="lazy" />
                                ) : (
                                  <div className="thumb-sm" />
                                )}
                                <div className="track-text">
                                  <div className="track-name">{tr.title}</div>
                                  <div className="track-sub">{tr.artist}</div>
                                </div>
                              </div>
                            </td>
                            <td className="col-num tabular muted hide-sm">
                              {tr.duration > 0 ? formatDuration(tr.duration) : '—'}
                            </td>
                            <td className="col-num tabular muted hide-md">{formatBytesShort(bytesVal)}</td>
                            <td className="col-status">
                              <span className={`badge ${st.cls}`} title={tr.error || undefined}>
                                {st.text}
                                {tr.status === 'downloading' && typeof tr.percent === 'number' && tr.percent > 1
                                  ? ` ${tr.percent.toFixed(0)} %`
                                  : ''}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {!analysis && !progress && (
              <div className="empty-state">
                <Play size={26} />
                <p>Colle un lien de playlist, d&apos;album ou de morceau, puis Analyser.</p>
              </div>
            )}
          </>
        )}

        {tab === 'navidrome' && (
          <>
            <section className="card card-flush">
              <div className="section-head padded">
                <div className="section-title">
                  <ListIcon size={16} />
                  <span>Playlists</span>
                  {playlistsData && (
                    <span className="muted small">
                      {playlistsData.playlists.length} · {formatBytesShort(playlistsData.q_free_bytes)} libres
                      {hasNavDir && ` · Navidrome ${formatBytesShort(playlistsData.y_free_bytes)} libres`}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={refreshPlaylists}
                  disabled={loadingPlaylists}
                >
                  <Clock size={14} />
                  <span>{loadingPlaylists ? 'Actualisation…' : 'Actualiser'}</span>
                </button>
              </div>

              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Playlist</th>
                      <th className="col-num hide-sm">Titres</th>
                      <th className="col-num hide-md">Taille</th>
                      {hasNavDir && <th className="hide-sm">Navidrome</th>}
                      <th className="col-actions" />
                    </tr>
                  </thead>
                  <tbody>
                    {(playlistsData?.playlists || []).map((pl) => (
                      <tr key={pl.local_path}>
                        <td className="name-cell">
                          <div className="track-name">{pl.name}</div>
                          <div className="track-sub show-sm-only">{pl.track_count} titres</div>
                        </td>
                        <td className="col-num tabular muted hide-sm">{pl.track_count}</td>
                        <td className="col-num tabular muted hide-md">{formatBytesShort(pl.total_bytes)}</td>
                        {hasNavDir && (
                          <td className="hide-sm">
                            {pl.synced ? (
                              <span className="badge badge-ok">À jour</span>
                            ) : (
                              <span className="badge badge-warn">
                                {pl.nas_track_count}/{pl.track_count}
                              </span>
                            )}
                          </td>
                        )}
                        <td className="col-actions">
                          <div className="row-actions">
                            <button
                              type="button"
                              className="icon-btn bordered"
                              onClick={() => openTarget(pl.local_path)}
                              title="Ouvrir le dossier"
                            >
                              <Folder size={14} />
                            </button>
                            <button
                              type="button"
                              className="icon-btn bordered"
                              disabled={scanningRam !== null}
                              onClick={() => handleScanRam(pl.name)}
                              title="Chercher les doublons"
                            >
                              <Archive size={14} />
                            </button>
                            {hasNavDir && (
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                disabled={jobRunning}
                                onClick={() => handleSyncNavidrome(pl.name)}
                                title="Envoyer sur Navidrome"
                              >
                                <Plus size={14} />
                                <span className="hide-sm">{pl.synced ? 'Renvoyer' : 'Navidrome'}</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                    {(!playlistsData || playlistsData.playlists.length === 0) && (
                      <tr>
                        <td colSpan={5} className="empty-cell">
                          Aucune playlist dans {config.local_music_dir || 'le dossier local'}.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            {dedupReport && renderDedup(dedupReport)}
          </>
        )}

        {tab === 'settings' && (
          <section className="card">
            <form className="form-grid" onSubmit={handleSaveConfig}>
              <div className="field-group">
                <label className="field-label">Dossier de musique</label>
                <input
                  className="text-input plain"
                  type="text"
                  required
                  placeholder="Q:\Musiques"
                  value={config.local_music_dir}
                  onChange={(e) => setConfig({ ...config, local_music_dir: e.target.value })}
                />
                <span className="field-help">Chaque playlist y est enregistrée dans son propre dossier.</span>
              </div>

              <div className="field-group">
                <label className="field-label">Format par défaut</label>
                <select
                  className="select-input"
                  value={config.audio_quality || 'mp3_320'}
                  onChange={(e) => {
                    const q = e.target.value;
                    setConfig({ ...config, audio_quality: q });
                    setQuality(q);
                  }}
                >
                  {QUALITY_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field-sep">Navidrome (facultatif)</div>

              <div className="field-group">
                <label className="field-label">Dossier de la bibliothèque</label>
                <input
                  className="text-input plain"
                  type="text"
                  placeholder="Y:\musique"
                  value={config.navidrome_music_dir}
                  onChange={(e) => setConfig({ ...config, navidrome_music_dir: e.target.value })}
                />
              </div>

              <div className="field-group">
                <label className="field-label">Adresse du serveur</label>
                <input
                  className="text-input plain"
                  type="text"
                  placeholder="http://192.168.1.26:45"
                  value={config.navidrome_url}
                  onChange={(e) => setConfig({ ...config, navidrome_url: e.target.value })}
                />
              </div>

              <div className="field-group">
                <label className="field-label">Copie des playlists .m3u8</label>
                <input
                  className="text-input plain"
                  type="text"
                  placeholder="C:\Users\Nom\Music\Playlists"
                  value={config.user_playlists_dir}
                  onChange={(e) => setConfig({ ...config, user_playlists_dir: e.target.value })}
                />
              </div>

              <div className="form-row end">
                <span className="field-help grow">
                  Nécessite Python 3.11+, ffmpeg et deno.
                </span>
                <button type="submit" className="btn btn-primary" disabled={savingConfig}>
                  <Check size={16} />
                  <span>{savingConfig ? 'Enregistrement…' : 'Enregistrer'}</span>
                </button>
              </div>
            </form>
          </section>
        )}
      </main>
    </div>
  );
}

function Stat({ value, label, tone }: { value: React.ReactNode; label: string; tone?: 'err' }) {
  return (
    <div className={`stat ${tone === 'err' ? 'stat-err' : ''}`}>
      <span className="stat-val tabular">{value}</span>
      <span className="stat-label">{label}</span>
    </div>
  );
}
