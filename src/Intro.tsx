import { useEffect, useState } from 'react';
import { Check, Play, Search } from '@getpapillon/papicons';

/**
 * Petite démo jouée au premier lancement : une souris copie le lien d'une
 * vidéo dans un navigateur, le colle dans GMD, lance l'analyse, et le
 * morceau se télécharge. Tout est en CSS (positions en % de la scène),
 * piloté par une phase qui avance sur une minuterie et boucle.
 */

const URL_TEXT = 'youtube.com/watch?v=Gx7Lm2QpZk';

// [phase, durée avant la phase suivante en ms]
const TIMELINE: number[] = [
  700, //  0 : repos
  900, //  1 : la souris va sur la barre d'adresse
  500, //  2 : clic, le lien est sélectionné
  900, //  3 : « Ctrl + C »
  1000, // 4 : la souris va sur le champ de GMD
  450, //  5 : clic dans le champ
  900, //  6 : « Ctrl + V », le lien apparaît
  650, //  7 : la souris va sur le bouton
  350, //  8 : clic sur le bouton
  1900, // 9 : le morceau se télécharge
  2200, // 10 : terminé
];
const LAST = TIMELINE.length - 1;

const CURSOR: Record<string, [number, number]> = {
  rest: [38, 78],
  address: [27, 17],
  field: [71, 40],
  button: [90, 40],
  done: [80, 80],
};

function cursorAt(phase: number): [number, number] {
  if (phase === 0) return CURSOR.rest;
  if (phase <= 3) return CURSOR.address;
  if (phase <= 6) return CURSOR.field;
  if (phase <= 8) return CURSOR.button;
  return CURSOR.done;
}

export default function Intro() {
  const reduce =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const [phase, setPhase] = useState(reduce ? LAST : 0);

  useEffect(() => {
    if (reduce) return;
    const t = window.setTimeout(() => setPhase((p) => (p >= LAST ? 0 : p + 1)), TIMELINE[phase]);
    return () => window.clearTimeout(t);
  }, [phase, reduce]);

  const [cx, cy] = cursorAt(phase);
  const clicking = phase === 2 || phase === 5 || phase === 8;
  const selected = phase >= 2 && phase <= 4;
  const pasted = phase >= 6;
  const focused = phase >= 5 && phase <= 8;
  const pressed = phase === 8;
  const downloading = phase >= 9;
  const done = phase >= 10;

  return (
    <div className="intro-stage" aria-hidden="true">
      {/* Navigateur */}
      <div className="intro-win intro-browser">
        <div className="intro-win-bar">
          <span />
          <span />
          <span />
        </div>
      </div>
      <div className={`intro-address ${selected ? 'selected' : ''}`}>
        <span className="intro-address-text">{URL_TEXT}</span>
      </div>
      <div className="intro-video">
        <div className="intro-video-play">
          <Play size={18} />
        </div>
        <div className="intro-video-line" />
        <div className="intro-video-line short" />
      </div>

      {/* Gastinel Music Downloader */}
      <div className="intro-win intro-gmd">
        <div className="intro-gmd-title">Gastinel Music Downloader</div>
      </div>
      <div className={`intro-field ${focused ? 'focused' : ''}`}>
        <span className={`intro-field-text ${pasted ? 'show' : ''}`}>{URL_TEXT}</span>
        {focused && !pasted && <span className="intro-caret" />}
      </div>
      <div className={`intro-btn ${pressed ? 'pressed' : ''}`}>
        <Search size={12} />
      </div>
      <div className={`intro-track ${downloading ? 'show' : ''}`}>
        <div className="intro-track-thumb" />
        <div className="intro-track-body">
          <div className="intro-track-line" />
          <div className="intro-track-bar">
            <div className={`intro-track-fill ${downloading ? 'run' : ''} ${done ? 'done' : ''}`} />
          </div>
        </div>
        <div className={`intro-track-check ${done ? 'show' : ''}`}>
          <Check size={12} />
        </div>
      </div>

      {/* Raccourcis clavier */}
      <div className={`intro-key key-c ${phase === 3 ? 'show' : ''}`}>Ctrl + C</div>
      <div className={`intro-key key-v ${phase === 6 ? 'show' : ''}`}>Ctrl + V</div>

      {/* Souris */}
      <div className="intro-cursor" style={{ left: `${cx}%`, top: `${cy}%` }}>
        <span className={`intro-click ${clicking ? 'on' : ''}`} />
        <svg width="18" height="22" viewBox="0 0 18 22">
          <path
            d="M1.5 1.5 L1.5 18 L6 13.8 L9.2 20.5 L12 19.2 L8.9 12.6 L15 12.6 Z"
            className="intro-cursor-shape"
          />
        </svg>
      </div>
    </div>
  );
}
