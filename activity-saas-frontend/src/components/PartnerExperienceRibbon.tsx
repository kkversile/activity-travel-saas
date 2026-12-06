import { useEffect, useRef, useState } from 'react';
import munnar from '../assets/partner-experiences/motion/ribbon-tea-trails.webp';
import alleppey from '../assets/partner-experiences/motion/ribbon-backwaters.webp';
import kochi from '../assets/partner-experiences/motion/ribbon-heritage.webp';
import coast from '../assets/voya-partner-hero.webp';
import kathakali from '../assets/partner-experiences/motion/kathakali-jpg.jpg';
import wildlife from '../assets/partner-experiences/motion/ribbon-wildlife.webp';
import varkala from '../assets/partner-experiences/motion/ribbon-beach.webp';
import hillTreks from '../assets/partner-experiences/motion/ribbon-treks.webp';

const experiences = [
  { title: 'Nature trails', image: munnar },
  { title: 'Backwater cruises', image: alleppey },
  { title: 'Cultural shows', image: kathakali },
  { title: 'Heritage walks', image: kochi },
  { title: 'Wildlife encounters', image: wildlife },
  { title: 'Beach escapes', image: varkala },
  { title: 'Hill treks', image: hillTreks },
  { title: 'Coastal days', image: coast },
];
const credits = [
  { title: 'View of tea plantations from Munnar', author: '© 2011 Jee & Rani Nature Photography', license: '4.0', file: 'View_of_tea_plantations_from_Munnar.jpg' },
  { title: 'House Boat, Alappuzha, Kerala', author: 'Shameer Thajudeen', license: '4.0', file: 'House_Boat,_Alappuzha,_Kerala.jpg' },
  { title: 'Jew Street Mattancherry', author: 'BgbwikiV4', license: '4.0', by: true, file: 'Jew_Street_Mattancherry.jpg' },
  { title: 'Kathakali at Nishagandhi dance festival 2024 (266)', author: 'Shagil Kannur', license: '3.0', file: 'Kathakali_of_Kerala_at_Nishagandhi_dance_festival_2024_(266).jpg' },
  { title: 'Nilgiri Tahr, Kerala', author: 'Jiths', license: '2.0', by: true, file: 'Nilgiri_Tahr,_Kerala.jpg' },
  { title: 'Papanasam beach, Varkala', author: 'Shantham11', license: '4.0', file: 'Papanasam_beach,_Varkala.jpg' },
  { title: 'Hiker', author: 'Sanmitra Kale', license: '2.0', file: 'Hiker_(51372676150).jpg' },
];

export default function PartnerExperienceRibbon() {
  const section = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(true);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined' || !section.current) return;
    const observer = new IntersectionObserver(entries => setVisible(entries.some(entry => entry.isIntersecting)), { rootMargin: '100px' });
    observer.observe(section.current);
    return () => observer.disconnect();
  }, []);

  return <section ref={section} className="partner-experience-ribbon" aria-labelledby="voya-ribbon-title" data-paused={!visible || paused}>
    <header className="partner-ribbon-heading">
      <div><h3 id="voya-ribbon-title">An experience for every kind of day.</h3><p>Walks, water, wildlife and local culture. Bring the experiences you know best.</p></div>
      <button type="button" className="partner-ribbon-playback" aria-controls="voya-experience-ribbons" onClick={() => setPaused(value => !value)}>
        {paused ? 'Play slideshow' : 'Pause slideshow'}
      </button>
    </header>
    <div id="voya-experience-ribbons" className="partner-ribbon-viewport">
      <div className="partner-ribbon-track">
        {[false, true].map(clone => <ul className="partner-ribbon-group" key={String(clone)} data-clone={clone} aria-hidden={clone ? true : undefined}>
          {experiences.map(item => <li className="partner-ribbon-tile" key={item.title}>
            <figure><img src={item.image} alt="" width={800} height={600} loading="lazy" decoding="async" /><figcaption>{item.title}</figcaption></figure>
          </li>)}
        </ul>)}
      </div>
    </div>
    <details className="partner-ribbon-credits"><summary>Photo credits</summary><ul>{credits.map(item => <li key={item.file}><a href={`https://commons.wikimedia.org/wiki/File:${item.file}`} target="_blank" rel="noreferrer">{item.title}</a> by {item.author} · <a href={`https://creativecommons.org/licenses/${item.by ? 'by' : 'by-sa'}/${item.license}/`} target="_blank" rel="noreferrer">CC {item.by ? 'BY' : 'BY-SA'} {item.license}</a></li>)}<li>Coastal scene from Voya’s partner imagery. Photographs are cropped for display.</li></ul></details>
  </section>;
}
