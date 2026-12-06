import { useEffect, useRef, useState } from 'react';
import rafting from '../assets/partner-experiences/ribbon-rafting.webp';
import ziplining from '../assets/partner-experiences/ribbon-ziplining.webp';
import paragliding from '../assets/partner-experiences/ribbon-paragliding.webp';
import safaris from '../assets/partner-experiences/ribbon-safaris.webp';

const slides = [
  { name: 'Whitewater rafting', target: 'activity-rafting', image: rafting, file: 'Whitewater_Rafting_Surfing.jpg', author: 'Saraivee', license: '4.0' },
  { name: 'Ziplining', target: 'activity-ziplining', image: ziplining, file: 'Zip_Line_Canopy_Tour_Costa_Rica.jpg', author: 'Costaricapro', license: '3.0' },
  { name: 'Paragliding', target: 'activity-paragliding', image: paragliding, file: 'Paragliding_at_Bir,_HP.jpg', author: 'PanWoyteczek and UnpetitproleX (retouching)', license: '4.0' },
  { name: 'Wildlife safaris', target: 'activity-safaris', image: safaris, file: 'Indian_Rhino_Strolling_at_Kaziranga.jpg', author: 'Rohit Sharma', license: '4.0' },
];

function advanceSlide(list: HTMLUListElement, direction: -1 | 1) {
  const step = list.children[1].getBoundingClientRect().left - list.children[0].getBoundingClientRect().left;
  const end = list.scrollWidth - list.clientWidth;
  if (step <= 0 || end <= 1) return;

  let left = list.scrollLeft + direction * step;
  if (direction === 1 && list.scrollLeft >= end - 1) left = 0;
  if (direction === -1 && list.scrollLeft <= 1) left = end;
  list.scrollTo({ left });
}

export default function PartnerExperienceRibbon() {
  const section = useRef<HTMLElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [visible, setVisible] = useState(true);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined' || !section.current) return;
    const observer = new IntersectionObserver(entries => setVisible(entries.some(entry => entry.isIntersecting)));
    observer.observe(section.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const viewport = list.current;
    if (!visible || paused || !viewport) return;
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const timer = window.setInterval(() => {
      if (motion?.matches || document.hidden || viewport.matches(':hover, :focus-within')) return;
      advanceSlide(viewport, 1);
    }, 4800);
    return () => window.clearInterval(timer);
  }, [paused, visible]);

  function move(direction: -1 | 1) {
    setPaused(true);
    if (list.current) advanceSlide(list.current, direction);
  }

  return <section ref={section} className="partner-experience-ribbon" aria-labelledby="voya-ribbon-title">
    <header className="partner-ribbon-heading">
      <h3 id="voya-ribbon-title">Find your next adventure</h3>
      <div className="partner-ribbon-controls">
        <button type="button" className="partner-ribbon-playback" aria-controls="voya-experience-ribbons" onClick={() => setPaused(value => !value)}>
          {paused ? 'Play slideshow' : 'Pause slideshow'}
        </button>
        <button type="button" aria-label="Previous activity" aria-controls="voya-experience-ribbons" onClick={() => move(-1)}>←</button>
        <button type="button" aria-label="Next activity" aria-controls="voya-experience-ribbons" onClick={() => move(1)}>→</button>
      </div>
    </header>
    <ul ref={list} id="voya-experience-ribbons" className="partner-ribbon-viewport" aria-label="Activity photos" onTouchStart={() => setPaused(true)}>
      {slides.map(({ name, target, image }) => <li className="partner-ribbon-tile" key={target}>
        <a href={`${import.meta.env.BASE_URL}#${target}`}>
          <img src={image} alt="" width={960} height={672} loading="lazy" decoding="async" />
          <span>{name}<span aria-hidden="true">→</span></span>
        </a>
      </li>)}
    </ul>
    <details className="partner-ribbon-credits">
      <summary>Photo credits</summary>
      <ul>{slides.map(({ file, author, license }) => <li key={file}>
        <a href={`https://commons.wikimedia.org/wiki/File:${file}`} target="_blank" rel="noreferrer">{file.replace(/_/g, ' ').replace(/\.jpg$/, '')}</a> by {author} · <a href={`https://creativecommons.org/licenses/by-sa/${license}/`} target="_blank" rel="noreferrer">CC BY-SA {license}</a>
      </li>)}</ul>
      <p>Photos are cropped and colour-adjusted.</p>
    </details>
  </section>;
}
