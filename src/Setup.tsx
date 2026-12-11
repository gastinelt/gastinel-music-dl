import { useEffect, useState } from 'react';
import { ArrowRight, Check, Folder, Globe, Volume } from '@getpapillon/papicons';
import Intro from './Intro';

export interface SetupConfig {
  local_music_dir: string;
  navidrome_music_dir: string;
  navidrome_url: string;
  user_playlists_dir: string;
  audio_quality: string;
  configured: boolean;
}

const FORMATS = [
  { value: 'mp3_320', title: 'MP3 320', sub: 'Lu partout · ~8 Mo / morceau' },
  { value: 'flac', title: 'FLAC', sub: 'Sans perte · ~25 Mo / morceau' },
  { value: 'opus', title: 'Opus', sub: 'Léger · ~4 Mo / morceau' },
  { value: 'mp3_192', title: 'MP3 192', sub: 'Équilibré · ~5 Mo / morceau' },
];

async function invoke<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  const fn = window.__TAURI__?.core?.invoke;
  if (!fn) throw new Error('Interface Tauri non disponible.');
  return fn<T>(cmd, args);
}

type NavTest = 'idle' | 'testing' | 'ok' | 'ko';

export default function Setup({
  initial,
  onDone,
}: {
  initial: SetupConfig;
  onDone: (cfg: SetupConfig) => void;
}) {
  // -1 = intro animée, puis 0 Musique, 1 Navidrome, 2 Récap
  const [step, setStep] = useState(-1);
  const [dir, setDir] = useState<'fwd' | 'back'>('fwd');
  const go = (next: number) => {
    setDir(next > step ? 'fwd' : 'back');
    setStep(next);
  };
  const [cfg, setCfg] = useState<SetupConfig>({ ...initial, audio_quality: initial.audio_quality || 'mp3_320' });
  const [useNavidrome, setUseNavidrome] = useState<boolean | null>(
    initial.navidrome_url || initial.navidrome_music_dir ? true : null
  );
  const [musicExists, setMusicExists] = useState<boolean | null>(null);
  const [navTest, setNavTest] = useState<NavTest>('idle');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const path = cfg.local_music_dir;
    const t = window.setTimeout(() => {
      invoke<boolean>('folder_exists', { path })
        .then(setMusicExists)
        .catch(() => setMusicExists(null));
    }, 250);
    return () => window.clearTimeout(t);
  }, [cfg.local_music_dir]);

  const testNavidrome = async () => {
    if (!cfg.navidrome_url.trim()) return;
    setNavTest('testing');
    try {
      const ok = await invoke<boolean>('test_navidrome', { url: cfg.navidrome_url });
      setNavTest(ok ? 'ok' : 'ko');
    } catch {
      setNavTest('ko');
    }
  };

  const finish = async () => {
    setSaving(true);
    setError(null);
    const final: SetupConfig = {
      ...cfg,
      navidrome_url: useNavidrome ? cfg.navidrome_url.trim() : '',
      navidrome_music_dir: useNavidrome ? cfg.navidrome_music_dir.trim() : '',
      local_music_dir: cfg.local_music_dir.trim(),
      configured: true,
    };
    try {
      await invoke('save_app_config', { cfg: final });
      onDone(final);
    } catch (e) {
      setError(String(e));
      setSaving(false);
    }
  };

  const canNext =
    step < 0
      ? true
      : step === 0
      ? cfg.local_music_dir.trim().length > 0
      : step === 1
        ? useNavidrome === false || (useNavidrome === true && cfg.navidrome_url.trim().length > 0)
        : true;

  const formatLabel = FORMATS.find((f) => f.value === cfg.audio_quality)?.title ?? cfg.audio_quality;

  return (
    <div className="setup-shell">
      <div className="setup-card">
        <div className="setup-head">
          <div className="brand-icon">
            <Volume size={18} />
          </div>
          <div>
            <div className="setup-title">Bienvenue dans Gastinel Music Downloader</div>
            <div className="setup-sub">
              {step < 0 ? 'Copie un lien, colle-le ici, c’est téléchargé.' : 'Trois réglages et c’est parti.'}
            </div>
          </div>
        </div>

        {step < 0 && (
          <div className="setup-anim anim-fwd" key="intro">
            <Intro />
            <div className="platforms-title">Plateformes prises en charge</div>
            <ul className="platforms">
              {['YouTube', 'Deezer', 'Spotify', 'Apple Music', 'SoundCloud'].map((name, i) => (
                <li key={name} style={{ animationDelay: `${0.15 + i * 0.15}s` }}>
                  <span className="platform-check" style={{ animationDelay: `${0.25 + i * 0.15}s` }}>
                    <Check size={11} />
                  </span>
                  <span>{name}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {step >= 0 && (
        <ol className="setup-steps">
          {['Musique', 'Navidrome', 'Récap'].map((label, i) => (
            <li key={label} className={i === step ? 'current' : i < step ? 'done' : ''}>
              <span className="setup-step-num">{i < step ? <Check size={12} /> : i + 1}</span>
              <span>{label}</span>
            </li>
          ))}
        </ol>
        )}

        {step === 0 && (
          <div className={`setup-body setup-anim anim-${dir}`} key="s0">
            <div className="field-group">
              <label className="field-label">Où ranger ta musique ?</label>
              <div className="input-wrap">
                <span className="input-icon">
                  <Folder size={16} />
                </span>
                <input
                  className="text-input"
                  type="text"
                  value={cfg.local_music_dir}
                  onChange={(e) => setCfg({ ...cfg, local_music_dir: e.target.value })}
                  autoFocus
                />
              </div>
              <span className="field-help">
                {musicExists === false
                  ? 'Ce dossier n’existe pas encore : il sera créé au premier téléchargement.'
                  : 'Chaque playlist aura son propre sous-dossier.'}
              </span>
            </div>

            <div className="field-group">
              <label className="field-label">Format par défaut</label>
              <div className="choice-grid">
                {FORMATS.map((f) => (
                  <button
                    key={f.value}
                    type="button"
                    className={`choice ${cfg.audio_quality === f.value ? 'active' : ''}`}
                    onClick={() => setCfg({ ...cfg, audio_quality: f.value })}
                  >
                    <span className="choice-title">{f.title}</span>
                    <span className="choice-sub">{f.sub}</span>
                  </button>
                ))}
              </div>
              <span className="field-help">Modifiable avant chaque téléchargement.</span>
            </div>
          </div>
        )}

        {step === 1 && (
          <div className={`setup-body setup-anim anim-${dir}`} key="s1">
            <div className="field-group">
              <label className="field-label">As-tu un serveur Navidrome ?</label>
              <div className="choice-grid two">
                <button
                  type="button"
                  className={`choice ${useNavidrome === true ? 'active' : ''}`}
                  onClick={() => setUseNavidrome(true)}
                >
                  <span className="choice-title">Oui</span>
                  <span className="choice-sub">Envoyer les playlists dessus</span>
                </button>
                <button
                  type="button"
                  className={`choice ${useNavidrome === false ? 'active' : ''}`}
                  onClick={() => setUseNavidrome(false)}
                >
                  <span className="choice-title">Non</span>
                  <span className="choice-sub">Garder la musique sur ce PC</span>
                </button>
              </div>
            </div>

            {useNavidrome && (
              <>
                <div className="field-group">
                  <label className="field-label">Adresse du serveur</label>
                  <div className="url-bar">
                    <div className="input-wrap">
                      <span className="input-icon">
                        <Globe size={16} />
                      </span>
                      <input
                        className="text-input"
                        type="text"
                        placeholder="http://192.168.1.26:45"
                        value={cfg.navidrome_url}
                        onChange={(e) => {
                          setCfg({ ...cfg, navidrome_url: e.target.value });
                          setNavTest('idle');
                        }}
                        autoFocus
                      />
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={testNavidrome}
                      disabled={!cfg.navidrome_url.trim() || navTest === 'testing'}
                    >
                      {navTest === 'testing' ? 'Test…' : 'Tester'}
                    </button>
                  </div>
                  {navTest === 'ok' && <span className="field-help ok-text">Serveur joignable.</span>}
                  {navTest === 'ko' && (
                    <span className="field-help err-text">
                      Pas de réponse. Vérifie l&apos;adresse (tu pourras corriger plus tard).
                    </span>
                  )}
                </div>

                <div className="field-group">
                  <label className="field-label">Dossier de la bibliothèque Navidrome</label>
                  <div className="input-wrap">
                    <span className="input-icon">
                      <Folder size={16} />
                    </span>
                    <input
                      className="text-input"
                      type="text"
                      placeholder="Y:\musique"
                      value={cfg.navidrome_music_dir}
                      onChange={(e) => setCfg({ ...cfg, navidrome_music_dir: e.target.value })}
                    />
                  </div>
                  <span className="field-help">
                    Le partage réseau que Navidrome lit. Facultatif : sans lui, l&apos;app vérifie
                    juste que le serveur est en ligne.
                  </span>
                </div>
              </>
            )}
          </div>
        )}

        {step === 2 && (
          <div className={`setup-body setup-anim anim-${dir}`} key="s2">
            <dl className="recap">
              <dt>Musique</dt>
              <dd>{cfg.local_music_dir}</dd>
              <dt>Format</dt>
              <dd>{formatLabel}</dd>
              <dt>Navidrome</dt>
              <dd>
                {useNavidrome
                  ? `${cfg.navidrome_url}${cfg.navidrome_music_dir ? ` · ${cfg.navidrome_music_dir}` : ''}`
                  : 'Non utilisé'}
              </dd>
            </dl>
            <span className="field-help">Tout reste modifiable dans Réglages.</span>
            {error && <div className="alert alert-err">{error}</div>}
          </div>
        )}

        <div className="setup-foot">
          {step >= 0 ? (
            <button type="button" className="btn btn-secondary" onClick={() => go(step - 1)} disabled={saving}>
              Retour
            </button>
          ) : (
            <span />
          )}
          {step < 2 ? (
            <button type="button" className="btn btn-primary" onClick={() => go(step + 1)} disabled={!canNext}>
              <span>{step < 0 ? 'Commencer' : 'Continuer'}</span>
              <ArrowRight size={16} />
            </button>
          ) : (
            <button type="button" className="btn btn-primary" onClick={finish} disabled={saving}>
              <Check size={16} />
              <span>{saving ? 'Enregistrement…' : 'Terminer'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
